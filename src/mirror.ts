/**
 * Sizing and risk guards for mirrored orders.
 *
 * All functions here are pure so they can be covered by unit tests.
 */
import type { FillLeg } from './fills.js';
import { checkSlippageGuard } from './risk.js';

export const MIN_ORDER_USD = 10;

export type SizingMode = 'equity' | 'multiplier' | 'fixed';

export interface MirrorConfig {
  sizing: SizingMode;
  /** Scales the proportional size (equity and multiplier modes). */
  multiplier: number;
  /** Fixed USD notional per opening order (fixed mode). */
  fixedUsd?: number;
  /** Follower account equity in USD, used by equity sizing and the leverage guard. */
  followerEquity: number;
  /** Leader account equity in USD, used by equity sizing. */
  leaderEquity: number;
  /** Caps the notional of a single opening order. */
  maxNotionalUsd?: number;
  /** Caps the follower position notional per coin after an opening order. */
  maxPositionUsd?: number;
  /** Caps total follower exposure divided by follower equity. */
  maxLeverage?: number;
  allow?: string[];
  deny?: string[];
  /** Price offset for IOC limit orders, in basis points. */
  slippageBps: number;
  /** Maximum adverse move between leader fill price and live mid price, in basis points. */
  maxSlippageBps?: number;
}

export interface FollowerState {
  /** Signed follower position per coin, in coins. */
  positions: Map<string, number>;
  /** Latest mid price per coin. */
  mids: Map<string, number>;
  /** Optional average entry price per open follower position, used for realised PnL tracking. */
  entryPrices?: Map<string, number>;
}

export interface MirrorOrder {
  coin: string;
  isBuy: boolean;
  size: number;
  price: number;
  reduceOnly: boolean;
  notionalUsd: number;
  notes: string[];
}

export type MirrorDecision = { kind: 'order'; order: MirrorOrder } | { kind: 'skip'; reason: string };

export function equityRatio(config: Pick<MirrorConfig, 'followerEquity' | 'leaderEquity'>): number {
  if (!(config.leaderEquity > 0)) {
    return 0;
  }
  return config.followerEquity / config.leaderEquity;
}

/** Returns true when the coin filter allows mirroring this coin. */
export function coinAllowed(coin: string, config: Pick<MirrorConfig, 'allow' | 'deny'>): boolean {
  const upper = coin.toUpperCase();
  if (config.deny?.some((entry) => entry.toUpperCase() === upper)) {
    return false;
  }
  if (config.allow && config.allow.length > 0) {
    return config.allow.some((entry) => entry.toUpperCase() === upper);
  }
  return true;
}

/** Sum of absolute position notionals, using mid prices where available. */
export function grossExposureUsd(state: FollowerState, fallbackPrice: (coin: string) => number): number {
  let total = 0;
  for (const [coin, size] of state.positions) {
    const price = state.mids.get(coin) ?? fallbackPrice(coin);
    total += Math.abs(size) * price;
  }
  return total;
}

function skip(reason: string): MirrorDecision {
  return { kind: 'skip', reason };
}

/**
 * Plans the follower order for one leader fill leg.
 *
 * Opening legs are checked against the coin filters and optional live slippage
 * guard, sized by equity ratio, multiplier or fixed USD notional, then capped
 * by the per-trade notional, per-coin position and account leverage guards.
 * Closing legs close the same share of the follower position that the leader
 * closed, as reduce-only orders.
 */
export function planMirrorOrder(leg: FillLeg, config: MirrorConfig, state: FollowerState): MirrorDecision {
  if (!coinAllowed(leg.coin, config)) {
    return skip(leg.coin + ' is filtered out by the coin allowlist or denylist');
  }
  const price = leg.price > 0 ? leg.price : (state.mids.get(leg.coin) ?? 0);
  if (!(price > 0)) {
    return skip('no price available for ' + leg.coin);
  }
  const current = state.positions.get(leg.coin) ?? 0;
  const notes: string[] = [];

  if (leg.action === 'close') {
    const fraction = Math.max(0, Math.min(1, leg.closeFraction ?? 1));
    const leaderWasLong = leg.leaderStart > 0;
    if (current === 0) {
      return skip('follower holds no ' + leg.coin + ' position to reduce');
    }
    if (current > 0 !== leaderWasLong) {
      return skip('follower ' + leg.coin + ' position is on the opposite side of the leader position being closed');
    }
    const fullClose = fraction >= 1 - 1e-12;
    const size = fullClose ? Math.abs(current) : Math.abs(current) * fraction;
    const notional = size * price;
    if (!fullClose && notional < MIN_ORDER_USD) {
      return skip(
        'partial close of ' + notional.toFixed(2) + ' USD is below the ' + MIN_ORDER_USD + ' USD minimum order value',
      );
    }
    if (fullClose && notional < MIN_ORDER_USD) {
      notes.push('full close below 10 USD, sent as reduce-only');
    }
    notes.push('closes ' + (fraction * 100).toFixed(1) + '% of the follower position');
    return {
      kind: 'order',
      order: {
        coin: leg.coin,
        isBuy: !leaderWasLong,
        size,
        price: limitPrice(price, !leaderWasLong, config.slippageBps),
        reduceOnly: true,
        notionalUsd: notional,
        notes,
      },
    };
  }

  if (config.maxSlippageBps !== undefined && leg.price > 0) {
    const liveMid = state.mids.get(leg.coin);
    if (liveMid !== undefined && liveMid > 0) {
      const check = checkSlippageGuard(leg.price, liveMid, leg.isBuy, config.maxSlippageBps);
      if (!check.allowed) {
        return skip(check.reason);
      }
    }
  }

  let size: number;
  switch (config.sizing) {
    case 'equity': {
      const ratio = equityRatio(config);
      if (!(ratio > 0)) {
        return skip('equity ratio is zero, check the leader and follower equity');
      }
      size = leg.size * ratio * config.multiplier;
      notes.push('equity ratio ' + ratio.toFixed(4) + ' x multiplier ' + config.multiplier);
      break;
    }
    case 'multiplier':
      size = leg.size * config.multiplier;
      notes.push('multiplier ' + config.multiplier);
      break;
    case 'fixed':
      if (!(config.fixedUsd !== undefined && config.fixedUsd > 0)) {
        return skip('fixed sizing needs a positive --fixed-usd value');
      }
      size = config.fixedUsd / price;
      notes.push('fixed ' + config.fixedUsd + ' USD');
      break;
  }

  if (config.maxNotionalUsd !== undefined && size * price > config.maxNotionalUsd) {
    size = config.maxNotionalUsd / price;
    notes.push('capped at ' + config.maxNotionalUsd + ' USD per trade');
  }

  if (config.maxPositionUsd !== undefined) {
    const sameSide = current === 0 || current > 0 === leg.isBuy;
    const existingNotional = sameSide ? Math.abs(current) * price : 0;
    const room = config.maxPositionUsd - existingNotional;
    if (room <= 0) {
      return skip(leg.coin + ' position is already at the ' + config.maxPositionUsd + ' USD position cap');
    }
    if (size * price > room) {
      size = room / price;
      notes.push('trimmed to the ' + config.maxPositionUsd + ' USD position cap');
    }
  }

  if (config.maxLeverage !== undefined) {
    if (!(config.followerEquity > 0)) {
      return skip('the leverage guard needs a follower equity above zero');
    }
    const gross = grossExposureUsd(state, () => price);
    // An order that first reduces an opposite position lowers exposure.
    const opposite = current !== 0 && current > 0 !== leg.isBuy ? Math.min(Math.abs(current), size) * price : 0;
    const room = config.followerEquity * config.maxLeverage - (gross - opposite);
    if (room <= 0) {
      return skip('follower exposure is already at the ' + config.maxLeverage + 'x leverage cap');
    }
    if (size * price > room) {
      size = room / price;
      notes.push('trimmed to the ' + config.maxLeverage + 'x leverage cap');
    }
  }

  const notional = size * price;
  if (!(size > 0)) {
    return skip('computed size is zero');
  }
  if (notional < MIN_ORDER_USD) {
    return skip('order of ' + notional.toFixed(2) + ' USD is below the ' + MIN_ORDER_USD + ' USD minimum order value');
  }

  return {
    kind: 'order',
    order: {
      coin: leg.coin,
      isBuy: leg.isBuy,
      size,
      price: limitPrice(price, leg.isBuy, config.slippageBps),
      reduceOnly: false,
      notionalUsd: notional,
      notes,
    },
  };
}

/** IOC limit price offset from the leader fill price by the slippage allowance. */
export function limitPrice(price: number, isBuy: boolean, slippageBps: number): number {
  const factor = slippageBps / 10_000;
  return isBuy ? price * (1 + factor) : price * (1 - factor);
}

/** Applies a filled mirror order to the simulated follower positions. */
export function applyFill(
  state: FollowerState,
  order: Pick<MirrorOrder, 'coin' | 'isBuy' | 'size' | 'reduceOnly'>,
  filledSize = order.size,
): number {
  const current = state.positions.get(order.coin) ?? 0;
  let next = current + (order.isBuy ? filledSize : -filledSize);
  if (order.reduceOnly && current !== 0 && Math.sign(next) !== Math.sign(current)) {
    next = 0;
  }
  if (Math.abs(next) < 1e-12) {
    state.positions.delete(order.coin);
    state.entryPrices?.delete(order.coin);
    return 0;
  }
  state.positions.set(order.coin, next);
  return next;
}

/**
 * Applies a filled mirror order to the follower state, updates average entry
 * prices and returns the realised PnL in USD for any closed size.
 */
export function applyFillWithPnl(
  state: FollowerState,
  order: Pick<MirrorOrder, 'coin' | 'isBuy' | 'size' | 'reduceOnly'>,
  fillPrice: number,
  filledSize = order.size,
): { nextPosition: number; realisedPnlUsd: number } {
  const current = state.positions.get(order.coin) ?? 0;
  const entryPrices = state.entryPrices;
  const existingEntry = entryPrices?.get(order.coin);
  let realisedPnlUsd = 0;

  const isReducing = current !== 0 && current > 0 !== order.isBuy;
  if (isReducing && fillPrice > 0) {
    const closedSize = Math.min(Math.abs(current), filledSize);
    const entry = existingEntry !== undefined && existingEntry > 0 ? existingEntry : fillPrice;
    realisedPnlUsd = current > 0 ? closedSize * (fillPrice - entry) : closedSize * (entry - fillPrice);
  }

  const nextPosition = applyFill(state, order, filledSize);

  if (entryPrices && fillPrice > 0) {
    if (nextPosition === 0) {
      entryPrices.delete(order.coin);
    } else if (current === 0 || Math.sign(current) !== Math.sign(nextPosition)) {
      entryPrices.set(order.coin, fillPrice);
    } else if (!isReducing) {
      const prevAbs = Math.abs(current);
      const nextAbs = Math.abs(nextPosition);
      const prevEntry = existingEntry !== undefined && existingEntry > 0 ? existingEntry : fillPrice;
      entryPrices.set(order.coin, (prevAbs * prevEntry + filledSize * fillPrice) / nextAbs);
    }
  }

  return { nextPosition, realisedPnlUsd };
}
