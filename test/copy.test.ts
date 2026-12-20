import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { UserFill } from '@siebly/hyperliquid-api';
import { parseCliArgs } from '../src/args.js';
import { classifyFill, isSpotCoin, mergePartialFills, splitFill } from '../src/fills.js';
import {
  applyFill,
  coinAllowed,
  equityRatio,
  limitPrice,
  planMirrorOrder,
  type FollowerState,
  type MirrorConfig,
} from '../src/mirror.js';

function fill(overrides: Partial<UserFill>): UserFill {
  return {
    coin: 'ETH',
    px: '2000',
    sz: '1',
    side: 'B',
    time: 1,
    startPosition: '0',
    dir: 'Open Long',
    closedPnl: '0',
    hash: '0x0',
    oid: 1,
    crossed: true,
    fee: '0',
    tid: 1,
    feeToken: 'USDC',
    ...overrides,
  };
}

function config(overrides: Partial<MirrorConfig> = {}): MirrorConfig {
  return {
    sizing: 'equity',
    multiplier: 1,
    followerEquity: 1000,
    leaderEquity: 10000,
    slippageBps: 50,
    ...overrides,
  };
}

function state(positions: Record<string, number> = {}, mids: Record<string, number> = {}): FollowerState {
  return { positions: new Map(Object.entries(positions)), mids: new Map(Object.entries(mids)) };
}

describe('fill classification', () => {
  it('detects opens, closes and flips from startPosition', () => {
    expect(classifyFill({ side: 'B', sz: '1', startPosition: '0' })).toBe('open');
    expect(classifyFill({ side: 'B', sz: '1', startPosition: '2' })).toBe('open');
    expect(classifyFill({ side: 'A', sz: '1', startPosition: '-2' })).toBe('open');
    expect(classifyFill({ side: 'A', sz: '1', startPosition: '2' })).toBe('close');
    expect(classifyFill({ side: 'B', sz: '2', startPosition: '-2' })).toBe('close');
    expect(classifyFill({ side: 'A', sz: '3', startPosition: '2' })).toBe('flip');
    expect(classifyFill({ side: 'B', sz: '3', startPosition: '-2' })).toBe('flip');
  });

  it('computes the close fraction of a partial close', () => {
    const [leg] = splitFill(fill({ side: 'A', sz: '0.5', startPosition: '2', dir: 'Close Long' }));
    expect(leg?.action).toBe('close');
    expect(leg?.closeFraction).toBe(0.25);
    expect(leg?.isBuy).toBe(false);
  });

  it('splits a flip into a full close and an opening leg', () => {
    const legs = splitFill(fill({ side: 'A', sz: '3', startPosition: '2', dir: 'Long > Short' }));
    expect(legs.length).toBe(2);
    expect(legs[0]?.action).toBe('close');
    expect(legs[0]?.size).toBe(2);
    expect(legs[0]?.closeFraction).toBe(1);
    expect(legs[1]?.action).toBe('open');
    expect(legs[1]?.size).toBe(1);
  });

  it('recognises spot coins', () => {
    expect(isSpotCoin('@107')).toBe(true);
    expect(isSpotCoin('PURR/USDC')).toBe(true);
    expect(isSpotCoin('BTC')).toBe(false);
  });
});

describe('partial fill merging', () => {
  it('merges partial fills of one order using startPosition to find the first fill', () => {
    const merged = mergePartialFills([
      fill({ oid: 7, side: 'A', dir: 'Close Long', sz: '1', px: '100', startPosition: '1', tid: 9 }),
      fill({ oid: 7, side: 'A', dir: 'Close Long', sz: '2', px: '103', startPosition: '3', tid: 3 }),
      fill({ oid: 8, sz: '1', startPosition: '0', tid: 4 }),
    ]);
    expect(merged.length).toBe(2);
    expect(merged[0]?.startPosition).toBe('3');
    expect(merged[0]?.sz).toBe('3');
    expect(merged[0]?.px).toBe('102');
    expect(classifyFill(merged[0]!)).toBe('close');
    expect(splitFill(merged[0]!)[0]?.closeFraction).toBe(1);
  });
});

describe('sizing', () => {
  it('sizes opening orders by equity ratio and multiplier', () => {
    const [leg] = splitFill(fill({ sz: '10', px: '2000' }));
    const decision = planMirrorOrder(leg!, config({ multiplier: 2 }), state());
    expect(decision.kind).toBe('order');
    if (decision.kind === 'order') {
      expect(decision.order.size).toBeCloseTo(2, 10);
      expect(decision.order.isBuy).toBe(true);
      expect(decision.order.reduceOnly).toBe(false);
    }
    expect(equityRatio({ followerEquity: 1000, leaderEquity: 10000 })).toBe(0.1);
  });

  it('sizes opening orders by multiplier and fixed USD notional', () => {
    const [leg] = splitFill(fill({ sz: '10', px: '2000' }));
    const byMultiplier = planMirrorOrder(leg!, config({ sizing: 'multiplier', multiplier: 0.5 }), state());
    if (byMultiplier.kind === 'order') expect(byMultiplier.order.size).toBeCloseTo(5, 10);
    else assert.fail('expected an order');
    const fixed = planMirrorOrder(leg!, config({ sizing: 'fixed', fixedUsd: 50 }), state());
    if (fixed.kind === 'order') expect(fixed.order.notionalUsd).toBeCloseTo(50, 8);
    else assert.fail('expected an order');
  });

  it('skips opening orders below the 10 USD minimum', () => {
    const [leg] = splitFill(fill({ sz: '0.01', px: '2000' }));
    const decision = planMirrorOrder(leg!, config(), state());
    expect(decision.kind).toBe('skip');
    if (decision.kind === 'skip') expect(decision.reason).toMatch(/minimum order value/);
  });

  it('offsets IOC limit prices by the slippage allowance', () => {
    expect(limitPrice(100, true, 50)).toBeCloseTo(100.5, 10);
    expect(limitPrice(100, false, 50)).toBeCloseTo(99.5, 10);
  });
});

describe('risk guards and filters', () => {
  it('caps the notional per trade', () => {
    const [leg] = splitFill(fill({ sz: '10', px: '2000' }));
    const decision = planMirrorOrder(leg!, config({ maxNotionalUsd: 500 }), state());
    if (decision.kind === 'order') expect(decision.order.notionalUsd).toBeCloseTo(500, 6);
    else assert.fail('expected an order');
  });

  it('trims to the per coin position cap and skips when the cap is reached', () => {
    const [leg] = splitFill(fill({ sz: '10', px: '2000' }));
    const trimmed = planMirrorOrder(leg!, config({ maxPositionUsd: 2500 }), state({ ETH: 0.5 }));
    if (trimmed.kind === 'order') expect(trimmed.order.notionalUsd).toBeCloseTo(1500, 6);
    else assert.fail('expected an order');
    const capped = planMirrorOrder(leg!, config({ maxPositionUsd: 1000 }), state({ ETH: 0.5 }));
    expect(capped.kind).toBe('skip');
  });

  it('trims to the leverage cap', () => {
    const [leg] = splitFill(fill({ sz: '10', px: '2000' }));
    // Equity 1000, max 3x, existing BTC exposure 2000 leaves 1000 USD of room.
    const decision = planMirrorOrder(
      leg!,
      config({ maxLeverage: 3 }),
      state({ BTC: 0.02 }, { BTC: 100000 }),
    );
    if (decision.kind === 'order') expect(decision.order.notionalUsd).toBeCloseTo(1000, 6);
    else assert.fail('expected an order');
    const full = planMirrorOrder(leg!, config({ maxLeverage: 2 }), state({ BTC: 0.02 }, { BTC: 100000 }));
    expect(full.kind).toBe('skip');
  });

  it('applies the allowlist and denylist', () => {
    expect(coinAllowed('BTC', { allow: ['btc', 'ETH'] })).toBe(true);
    expect(coinAllowed('SOL', { allow: ['BTC'] })).toBe(false);
    expect(coinAllowed('DOGE', { deny: ['doge'] })).toBe(false);
    expect(coinAllowed('DOGE', {})).toBe(true);
    const [leg] = splitFill(fill({ coin: 'DOGE', sz: '100000', px: '0.1' }));
    expect(planMirrorOrder(leg!, config({ deny: ['DOGE'] }), state()).kind).toBe('skip');
  });
});

describe('reduce-only closes', () => {
  it('closes the same share of the follower position as the leader', () => {
    const [leg] = splitFill(fill({ side: 'A', sz: '1', startPosition: '4', dir: 'Close Long', px: '2000' }));
    const decision = planMirrorOrder(leg!, config(), state({ ETH: 2 }));
    if (decision.kind === 'order') {
      expect(decision.order.reduceOnly).toBe(true);
      expect(decision.order.isBuy).toBe(false);
      expect(decision.order.size).toBeCloseTo(0.5, 10);
    } else assert.fail('expected an order');
  });

  it('closes a follower short with a reduce-only buy', () => {
    const [leg] = splitFill(fill({ side: 'B', sz: '2', startPosition: '-2', dir: 'Close Short', px: '2000' }));
    const decision = planMirrorOrder(leg!, config(), state({ ETH: -0.3 }));
    if (decision.kind === 'order') {
      expect(decision.order.isBuy).toBe(true);
      expect(decision.order.reduceOnly).toBe(true);
      expect(decision.order.size).toBeCloseTo(0.3, 10);
    } else assert.fail('expected an order');
  });

  it('skips closes when the follower holds no matching position', () => {
    const [leg] = splitFill(fill({ side: 'A', sz: '1', startPosition: '4', dir: 'Close Long' }));
    expect(planMirrorOrder(leg!, config(), state()).kind).toBe('skip');
    expect(planMirrorOrder(leg!, config(), state({ ETH: -1 })).kind).toBe('skip');
  });

  it('skips small partial closes but allows a small full close', () => {
    const [partial] = splitFill(fill({ side: 'A', sz: '0.1', startPosition: '4', dir: 'Close Long', px: '2000' }));
    expect(planMirrorOrder(partial!, config(), state({ ETH: 0.1 })).kind).toBe('skip');
    const [full] = splitFill(fill({ side: 'A', sz: '4', startPosition: '4', dir: 'Close Long', px: '2000' }));
    const decision = planMirrorOrder(full!, config(), state({ ETH: 0.002 }));
    expect(decision.kind).toBe('order');
  });

  it('updates simulated positions and never crosses zero on reduce-only fills', () => {
    const s = state({ ETH: 1 });
    expect(applyFill(s, { coin: 'ETH', isBuy: false, size: 0.4, reduceOnly: true })).toBeCloseTo(0.6, 10);
    expect(applyFill(s, { coin: 'ETH', isBuy: false, size: 5, reduceOnly: true })).toBe(0);
    expect(applyFill(s, { coin: 'BTC', isBuy: true, size: 0.1, reduceOnly: false })).toBeCloseTo(0.1, 10);
  });
});

describe('CLI arguments', () => {
  const leader = '0x' + 'a'.repeat(40);

  it('requires a valid leader address', () => {
    expect(() => parseCliArgs(['inspect'])).toThrow(/--leader is required/);
    expect(() => parseCliArgs(['inspect', '--leader', '0x123'])).toThrow(/42 character/);
  });

  it('parses inspect and status options', () => {
    const inspect = parseCliArgs(['inspect', '--leader', leader, '--fills', '5', '--json', '--testnet']);
    expect(inspect).toEqual({ command: 'inspect', leader, fills: 5, testnet: true, json: true });
    const status = parseCliArgs(['status', '--address', leader]);
    expect(status).toEqual({ command: 'status', address: leader, testnet: false, json: false });
  });

  it('defaults mirror to dry-run and validates sizing options', () => {
    const mirror = parseCliArgs(['mirror', '--leader', leader, '--follower-equity', '500']);
    if (mirror.command === 'mirror') {
      expect(mirror.live).toBe(false);
      expect(mirror.sizing).toBe(undefined);
      expect(mirror.multiplier).toBe(1);
    } else assert.fail('expected mirror');
    expect(() => parseCliArgs(['mirror', '--leader', leader, '--sizing', 'fixed'])).toThrow(/--fixed-usd/);
    expect(() => parseCliArgs(['mirror', '--leader', leader, '--multiplier=-1'])).toThrow(/greater than zero/);
    expect(() => parseCliArgs(['mirror', '--leader', leader, '--max-notional', 'abc'])).toThrow(/greater than zero/);
    expect(() => parseCliArgs(['mirror', '--leader', leader, '--allow', 'BTC', '--deny', 'ETH'])).toThrow(/either/);
    expect(() => parseCliArgs(['mirror', '--leader', leader, '--sizing', 'other'])).toThrow(/equity, multiplier or fixed/);
  });
});

function expect<T>(actual: T) {
  return {
    toBe(expected: T) {
      assert.equal(actual, expected);
    },
    toEqual(expected: unknown) {
      assert.deepEqual(actual, expected);
    },
    toBeCloseTo(expected: number, digits: number) {
      const tolerance = 0.5 * 10 ** -digits;
      assert.ok(
        Math.abs((actual as number) - expected) <= tolerance,
        'expected ' + String(actual) + ' to be close to ' + expected,
      );
    },
    toMatch(pattern: RegExp) {
      assert.match(String(actual), pattern);
    },
    toThrow(pattern: RegExp) {
      assert.throws(actual as () => unknown, pattern);
    },
  };
}
