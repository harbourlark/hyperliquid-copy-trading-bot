/**
 * Classifies leader fills and splits position flips into a closing leg and an
 * opening leg.
 */
import type { UserFill } from '@siebly/hyperliquid-api';

export type FillKind = 'open' | 'close' | 'flip';

export interface FillLeg {
  coin: string;
  /** True for buys, false for sells. */
  isBuy: boolean;
  /** 'open' increases exposure, 'close' reduces it. */
  action: 'open' | 'close';
  /** Size of this leg in coins, as a positive number. */
  size: number;
  /** Leader position before the whole fill, signed. */
  leaderStart: number;
  /** Leader position after the whole fill, signed. */
  leaderEnd: number;
  price: number;
  /** Share of the leader position closed by this leg, from 0 to 1. Only set for closing legs. */
  closeFraction?: number;
  time: number;
  tid: number;
  oid: number;
  dir: string;
}

/** Spot fills use coin names such as "@107" or "PURR/USDC". */
export function isSpotCoin(coin: string): boolean {
  return coin.startsWith('@') || coin.includes('/');
}

export function signedSize(fill: Pick<UserFill, 'side' | 'sz'>): number {
  const size = Number(fill.sz);
  return fill.side === 'B' ? size : -size;
}

export function classifyFill(fill: Pick<UserFill, 'side' | 'sz' | 'startPosition'>): FillKind {
  const start = Number(fill.startPosition);
  const delta = signedSize(fill);
  const end = start + delta;
  if (start === 0 || Math.sign(start) === Math.sign(delta)) {
    return 'open';
  }
  if (end !== 0 && Math.sign(end) !== Math.sign(start)) {
    return 'flip';
  }
  return 'close';
}

/** Splits a perpetual fill into one leg, or two legs when it flips the leader position. */
export function splitFill(fill: UserFill): FillLeg[] {
  const start = Number(fill.startPosition);
  const delta = signedSize(fill);
  const end = start + delta;
  const common = {
    coin: fill.coin,
    isBuy: fill.side === 'B',
    leaderStart: start,
    leaderEnd: end,
    price: Number(fill.px),
    time: fill.time,
    tid: fill.tid,
    oid: fill.oid,
    dir: fill.dir,
  };
  const kind = classifyFill(fill);
  if (kind === 'open') {
    return [{ ...common, action: 'open', size: Math.abs(delta) }];
  }
  if (kind === 'close') {
    const closed = Math.min(Math.abs(delta), Math.abs(start));
    return [
      { ...common, action: 'close', size: closed, closeFraction: Math.abs(start) > 0 ? closed / Math.abs(start) : 1 },
    ];
  }
  return [
    { ...common, action: 'close', size: Math.abs(start), closeFraction: 1 },
    { ...common, action: 'open', size: Math.abs(end) },
  ];
}

/**
 * Merges partial fills of the same leader order (same oid, coin, side and
 * direction) into one fill, so one leader order becomes one mirror order.
 * The merged fill keeps the start position of its earliest partial fill and a
 * size weighted average price. Groups are returned in the order of their first appearance.
 */
export function mergePartialFills(fills: UserFill[]): UserFill[] {
  const groups = new Map<string, UserFill[]>();
  for (const fill of fills) {
    const key = [fill.oid, fill.coin, fill.side, fill.dir].join('|');
    const group = groups.get(key);
    if (group) {
      group.push(fill);
    } else {
      groups.set(key, [fill]);
    }
  }
  const merged: UserFill[] = [];
  for (const group of groups.values()) {
    // Trade ids are not sequential within one order, so the first partial fill
    // is found from startPosition: buys start from the lowest position, sells
    // from the highest.
    const first = group.reduce((best, fill) => {
      const a = Number(fill.startPosition);
      const b = Number(best.startPosition);
      if (fill.side === 'B' ? a < b : a > b) {
        return fill;
      }
      return best;
    }, group[0]!);
    const ordered = group;
    if (ordered.length === 1) {
      merged.push(first);
      continue;
    }
    let size = 0;
    let notional = 0;
    let closedPnl = 0;
    for (const fill of ordered) {
      size += Number(fill.sz);
      notional += Number(fill.sz) * Number(fill.px);
      closedPnl += Number(fill.closedPnl);
    }
    merged.push({
      ...first,
      sz: trimNumber(size),
      px: trimNumber(notional / size),
      closedPnl: trimNumber(closedPnl),
    });
  }
  return merged;
}

function trimNumber(value: number): string {
  // Round to 8 significant digits so averaged prices stay readable.
  return Number(value.toPrecision(8)).toString();
}
