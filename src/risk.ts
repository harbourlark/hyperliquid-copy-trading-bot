/**
 * Risk controls for copy-trading: live slippage guard and daily loss circuit breaker.
 *
 * Pure helpers with explicit timestamps so unit tests can verify edge cases
 * and UTC day rollovers deterministically.
 */

export type SlippageCheckResult =
  | { allowed: true; adverseBps: number }
  | { allowed: false; adverseBps: number; reason: string };

/**
 * Compares the live mid price against the leader's fill price and rejects
 * mirroring when the market has moved against the follower by more than maxSlippageBps.
 *
 * Favourable moves (live mid below leader buy, or above leader sell) produce
 * a negative adverseBps and are always allowed.
 */
export function checkSlippageGuard(
  leaderPrice: number,
  liveMid: number,
  isBuy: boolean,
  maxSlippageBps: number,
): SlippageCheckResult {
  if (!(leaderPrice > 0) || !(liveMid > 0)) {
    return { allowed: true, adverseBps: 0 };
  }
  const adverseBps = isBuy
    ? ((liveMid - leaderPrice) / leaderPrice) * 10_000
    : ((leaderPrice - liveMid) / leaderPrice) * 10_000;

  if (adverseBps > maxSlippageBps + 1e-9) {
    const side = isBuy ? 'buy' : 'sell';
    return {
      allowed: false,
      adverseBps,
      reason:
        'live mid ' +
        liveMid.toFixed(4) +
        ' moved ' +
        adverseBps.toFixed(1) +
        ' bps against leader ' +
        side +
        ' fill ' +
        leaderPrice.toFixed(4) +
        ' (max ' +
        maxSlippageBps +
        ' bps)',
    };
  }
  return { allowed: true, adverseBps };
}

/** Returns the UTC calendar day key (YYYY-MM-DD) for a millisecond timestamp. */
export function utcDayKey(nowMs: number): string {
  return new Date(nowMs).toISOString().slice(0, 10);
}

export interface DailyLossSnapshot {
  dayKey: string;
  realisedPnlUsd: number;
  maxDailyLossUsd?: number;
  tripped: boolean;
  trippedAtMs?: number;
}

export interface RecordPnlResult {
  trippedNow: boolean;
  rolledOver: boolean;
  realisedPnlUsd: number;
  dayKey: string;
}

export type BreakerCheckResult =
  | { allowed: true; rolledOver: boolean }
  | { allowed: false; rolledOver: boolean; reason: string };

/**
 * Tracks cumulative daily realised PnL in UTC and pauses new mirror entries
 * once realised losses reach or exceed maxDailyLossUsd. Resets automatically
 * at 00:00 UTC.
 */
export class DailyLossCircuitBreaker {
  readonly maxDailyLossUsd: number | undefined;
  private dayKey: string;
  private realisedPnlUsd = 0;
  private tripped = false;
  private trippedAtMs: number | undefined;

  constructor(maxDailyLossUsd?: number, nowMs = Date.now()) {
    this.maxDailyLossUsd = maxDailyLossUsd;
    this.dayKey = utcDayKey(nowMs);
  }

  /** Resets cumulative PnL and breaker state when the UTC date advances. */
  rolloverIfNeeded(nowMs = Date.now()): boolean {
    const currentDay = utcDayKey(nowMs);
    if (currentDay === this.dayKey) {
      return false;
    }
    this.dayKey = currentDay;
    this.realisedPnlUsd = 0;
    this.tripped = false;
    this.trippedAtMs = undefined;
    return true;
  }

  /** Records a realised PnL delta (negative for losses) and trips if the daily limit is breached. */
  recordRealisedPnl(pnlUsd: number, nowMs = Date.now()): RecordPnlResult {
    const rolledOver = this.rolloverIfNeeded(nowMs);
    if (Number.isFinite(pnlUsd)) {
      this.realisedPnlUsd += pnlUsd;
    }
    let trippedNow = false;
    if (
      this.maxDailyLossUsd !== undefined &&
      !this.tripped &&
      this.realisedPnlUsd <= -this.maxDailyLossUsd + 1e-9
    ) {
      this.tripped = true;
      this.trippedAtMs = nowMs;
      trippedNow = true;
    }
    return {
      trippedNow,
      rolledOver,
      realisedPnlUsd: this.realisedPnlUsd,
      dayKey: this.dayKey,
    };
  }

  /** Checks whether new mirror entries may be opened right now. */
  canOpenNewEntry(nowMs = Date.now()): BreakerCheckResult {
    const rolledOver = this.rolloverIfNeeded(nowMs);
    if (this.maxDailyLossUsd === undefined || !this.tripped) {
      return { allowed: true, rolledOver };
    }
    return {
      allowed: false,
      rolledOver,
      reason:
        'daily loss circuit breaker active: realised PnL ' +
        this.realisedPnlUsd.toFixed(2) +
        ' USD breached -' +
        this.maxDailyLossUsd.toFixed(2) +
        ' USD limit (resets at 00:00 UTC)',
    };
  }

  /** Returns the current breaker state after applying any UTC day rollover. */
  snapshot(nowMs = Date.now()): DailyLossSnapshot {
    this.rolloverIfNeeded(nowMs);
    return {
      dayKey: this.dayKey,
      realisedPnlUsd: this.realisedPnlUsd,
      ...(this.maxDailyLossUsd !== undefined ? { maxDailyLossUsd: this.maxDailyLossUsd } : {}),
      tripped: this.tripped,
      ...(this.trippedAtMs !== undefined ? { trippedAtMs: this.trippedAtMs } : {}),
    };
  }
}
