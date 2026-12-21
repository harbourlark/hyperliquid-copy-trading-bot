import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { UserFill } from '@siebly/hyperliquid-api';
import { parseCliArgs } from '../src/args.js';
import { splitFill } from '../src/fills.js';
import {
  applyFillWithPnl,
  coinAllowed,
  planMirrorOrder,
  type FollowerState,
  type MirrorConfig,
} from '../src/mirror.js';
import { checkSlippageGuard, DailyLossCircuitBreaker, utcDayKey } from '../src/risk.js';

function fill(overrides: Partial<UserFill>): UserFill {
  return {
    coin: 'ETH',
    px: '2000',
    sz: '10',
    side: 'B',
    time: Date.UTC(2026, 11, 21, 10, 0, 0),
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

function state(
  positions: Record<string, number> = {},
  mids: Record<string, number> = {},
  entryPrices: Record<string, number> = {},
): FollowerState {
  return {
    positions: new Map(Object.entries(positions)),
    mids: new Map(Object.entries(mids)),
    entryPrices: new Map(Object.entries(entryPrices)),
  };
}

describe('coin allowlist and denylist flags and env vars', () => {
  const leader = '0x' + 'b'.repeat(40);

  it('parses --coins and --exclude-coins flags and --dry-run', () => {
    const parsed = parseCliArgs(
      ['mirror', '--leader', leader, '--coins', 'BTC, ETH', '--exclude-coins', 'MEME1,MEME2', '--dry-run'],
      {},
    );
    assert.equal(parsed.command, 'mirror');
    if (parsed.command === 'mirror') {
      assert.deepEqual(parsed.allow, ['BTC', 'ETH']);
      assert.deepEqual(parsed.deny, ['MEME1', 'MEME2']);
      assert.equal(parsed.live, false);
    }
  });

  it('reads COPY_COINS, EXCLUDE_COINS, MAX_SLIPPAGE_BPS and MAX_DAILY_LOSS_USD from env', () => {
    const parsed = parseCliArgs(['mirror', '--leader', leader], {
      COPY_COINS: 'BTC,SOL',
      EXCLUDE_COINS: 'DOGE',
      MAX_SLIPPAGE_BPS: '35',
      MAX_DAILY_LOSS_USD: '250',
    });
    assert.equal(parsed.command, 'mirror');
    if (parsed.command === 'mirror') {
      assert.deepEqual(parsed.allow, ['BTC', 'SOL']);
      assert.deepEqual(parsed.deny, ['DOGE']);
      assert.equal(parsed.maxSlippageBps, 35);
      assert.equal(parsed.maxDailyLossUsd, 250);
    }
  });

  it('lets CLI flags override environment variables', () => {
    const parsed = parseCliArgs(
      [
        'mirror',
        '--leader',
        leader,
        '--coins',
        'ETH',
        '--exclude-coins',
        'PEPE',
        '--max-slippage-bps',
        '15',
        '--max-daily-loss-usd',
        '75',
      ],
      {
        COPY_COINS: 'BTC,SOL',
        EXCLUDE_COINS: 'DOGE',
        MAX_SLIPPAGE_BPS: '50',
        MAX_DAILY_LOSS_USD: '500',
      },
    );
    assert.equal(parsed.command, 'mirror');
    if (parsed.command === 'mirror') {
      assert.deepEqual(parsed.allow, ['ETH']);
      assert.deepEqual(parsed.deny, ['PEPE']);
      assert.equal(parsed.maxSlippageBps, 15);
      assert.equal(parsed.maxDailyLossUsd, 75);
    }
  });

  it('applies denylist precedence when both allowlist and denylist are configured', () => {
    const filter = { allow: ['BTC', 'ETH', 'SOL'], deny: ['SOL'] };
    assert.equal(coinAllowed('btc', filter), true);
    assert.equal(coinAllowed('ETH', filter), true);
    assert.equal(coinAllowed('SOL', filter), false);
    assert.equal(coinAllowed('DOGE', filter), false);
  });

  it('rejects conflicting flags and invalid risk parameter values', () => {
    assert.throws(() => parseCliArgs(['mirror', '--leader', leader, '--dry-run', '--live'], {}), /either/);
    assert.throws(() => parseCliArgs(['mirror', '--leader', leader, '--allow', 'BTC', '--coins', 'ETH'], {}), /either/);
    assert.throws(
      () => parseCliArgs(['mirror', '--leader', leader, '--deny', 'DOGE', '--exclude-coins', 'PEPE'], {}),
      /either/,
    );
    assert.throws(() => parseCliArgs(['mirror', '--leader', leader, '--max-slippage-bps=-5'], {}), /zero or a positive/);
    assert.throws(() => parseCliArgs(['mirror', '--leader', leader, '--max-daily-loss-usd', '0'], {}), /greater than zero/);
  });
});

describe('max slippage guard', () => {
  it('accepts buys when live mid is within maxSlippageBps or favourable', () => {
    // Leader bought at 2000; live mid 2004 is +20 bps (within 25 bps).
    const within = checkSlippageGuard(2000, 2004, true, 25);
    assert.equal(within.allowed, true);
    assert.ok(Math.abs(within.adverseBps - 20) < 1e-6);

    // Live mid 1990 is favourable (-50 bps adverse).
    const favourable = checkSlippageGuard(2000, 1990, true, 25);
    assert.equal(favourable.allowed, true);
    assert.ok(favourable.adverseBps < 0);

    const [leg] = splitFill(fill({ side: 'B', px: '2000', dir: 'Open Long' }));
    const decision = planMirrorOrder(leg!, config({ maxSlippageBps: 25 }), state({}, { ETH: 2005 }));
    assert.equal(decision.kind, 'order');
  });

  it('skips buys when live mid has moved above leader fill beyond maxSlippageBps', () => {
    // Leader bought at 2000; live mid 2010 is +50 bps (> 25 bps).
    const moved = checkSlippageGuard(2000, 2010, true, 25);
    assert.equal(moved.allowed, false);
    if (!moved.allowed) {
      assert.match(moved.reason, /50.0 bps against leader buy fill/);
    }

    const [leg] = splitFill(fill({ side: 'B', px: '2000', dir: 'Open Long' }));
    const decision = planMirrorOrder(leg!, config({ maxSlippageBps: 25 }), state({}, { ETH: 2010 }));
    assert.equal(decision.kind, 'skip');
    if (decision.kind === 'skip') {
      assert.match(decision.reason, /against leader buy fill/);
    }
  });

  it('accepts sells within maxSlippageBps and skips sells when live mid dropped beyond maxSlippageBps', () => {
    // Leader sold at 2000; live mid 1996 is 20 bps adverse (within 25 bps).
    const within = checkSlippageGuard(2000, 1996, false, 25);
    assert.equal(within.allowed, true);

    // Live mid 2015 is favourable for a sell.
    const favourable = checkSlippageGuard(2000, 2015, false, 25);
    assert.equal(favourable.allowed, true);

    // Live mid 1990 is 50 bps adverse (> 25 bps).
    const [leg] = splitFill(fill({ side: 'A', px: '2000', dir: 'Open Short' }));
    const okDecision = planMirrorOrder(leg!, config({ maxSlippageBps: 25 }), state({}, { ETH: 1996 }));
    assert.equal(okDecision.kind, 'order');

    const skipDecision = planMirrorOrder(leg!, config({ maxSlippageBps: 25 }), state({}, { ETH: 1990 }));
    assert.equal(skipDecision.kind, 'skip');
    if (skipDecision.kind === 'skip') {
      assert.match(skipDecision.reason, /against leader sell fill/);
    }
  });

  it('never blocks reduce-only closes when maxSlippageBps is exceeded', () => {
    const [closeLeg] = splitFill(fill({ side: 'A', sz: '2', startPosition: '2', px: '2000', dir: 'Close Long' }));
    const decision = planMirrorOrder(closeLeg!, config({ maxSlippageBps: 10 }), state({ ETH: 0.5 }, { ETH: 1900 }));
    assert.equal(decision.kind, 'order');
    if (decision.kind === 'order') {
      assert.equal(decision.order.reduceOnly, true);
    }
  });
});

describe('daily loss circuit breaker and realised PnL tracking', () => {
  it('computes realised PnL accurately for longs and shorts with weighted average entries', () => {
    const s = state();
    // Open 1 ETH long at 2000, add 1 ETH long at 2100 -> avg entry 2050.
    const open1 = applyFillWithPnl(s, { coin: 'ETH', isBuy: true, size: 1, reduceOnly: false }, 2000);
    assert.equal(open1.realisedPnlUsd, 0);
    const open2 = applyFillWithPnl(s, { coin: 'ETH', isBuy: true, size: 1, reduceOnly: false }, 2100);
    assert.equal(open2.realisedPnlUsd, 0);
    assert.equal(s.entryPrices?.get('ETH'), 2050);

    // Close 1 ETH at 1950 -> realised PnL = 1 * (1950 - 2050) = -100 USD.
    const closeLong = applyFillWithPnl(s, { coin: 'ETH', isBuy: false, size: 1, reduceOnly: true }, 1950);
    assert.equal(closeLong.nextPosition, 1);
    assert.ok(Math.abs(closeLong.realisedPnlUsd - -100) < 1e-9);

    // Short 2 SOL at 100, close 2 SOL at 115 -> realised PnL = 2 * (100 - 115) = -30 USD.
    applyFillWithPnl(s, { coin: 'SOL', isBuy: false, size: 2, reduceOnly: false }, 100);
    const closeShort = applyFillWithPnl(s, { coin: 'SOL', isBuy: true, size: 2, reduceOnly: true }, 115);
    assert.equal(closeShort.nextPosition, 0);
    assert.ok(Math.abs(closeShort.realisedPnlUsd - -30) < 1e-9);
    assert.equal(s.entryPrices?.has('SOL'), false);
  });

  it('trips when daily realised loss reaches the limit and blocks new entries', () => {
    const t0 = Date.UTC(2026, 11, 21, 9, 0, 0);
    const breaker = new DailyLossCircuitBreaker(100, t0);

    assert.equal(breaker.canOpenNewEntry(t0).allowed, true);

    const first = breaker.recordRealisedPnl(-60, t0 + 60_000);
    assert.equal(first.trippedNow, false);
    assert.equal(breaker.canOpenNewEntry(t0 + 60_000).allowed, true);

    // Profitable trade offsets part of the loss.
    const win = breaker.recordRealisedPnl(20, t0 + 120_000);
    assert.equal(win.realisedPnlUsd, -40);
    assert.equal(win.trippedNow, false);

    // Next loss brings cumulative daily PnL to -100 USD -> trips breaker.
    const breach = breaker.recordRealisedPnl(-60, t0 + 180_000);
    assert.equal(breach.trippedNow, true);
    assert.equal(breach.realisedPnlUsd, -100);

    const check = breaker.canOpenNewEntry(t0 + 240_000);
    assert.equal(check.allowed, false);
    if (!check.allowed) {
      assert.match(check.reason, /daily loss circuit breaker active/);
      assert.match(check.reason, /-100.00 USD/);
    }
  });

  it('resets automatically on UTC day rollover', () => {
    const beforeMidnight = Date.UTC(2026, 11, 21, 23, 59, 59);
    const afterMidnight = Date.UTC(2026, 11, 22, 0, 0, 1);

    assert.equal(utcDayKey(beforeMidnight), '2026-12-21');
    assert.equal(utcDayKey(afterMidnight), '2026-12-22');

    const breaker = new DailyLossCircuitBreaker(50, beforeMidnight);
    breaker.recordRealisedPnl(-75, beforeMidnight);
    assert.equal(breaker.canOpenNewEntry(beforeMidnight).allowed, false);

    const nextDayCheck = breaker.canOpenNewEntry(afterMidnight);
    assert.equal(nextDayCheck.allowed, true);
    assert.equal(nextDayCheck.rolledOver, true);

    const snap = breaker.snapshot(afterMidnight);
    assert.equal(snap.dayKey, '2026-12-22');
    assert.equal(snap.realisedPnlUsd, 0);
    assert.equal(snap.tripped, false);
  });
});
