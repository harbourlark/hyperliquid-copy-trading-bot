/**
 * Public leaderboard and vault discovery for Hyperliquid wallets.
 *
 * All parsing, filtering and sorting functions are pure so they can be covered by unit tests.
 */

export type LeaderSource = 'leaderboard' | 'vaults';
export type LeaderWindow = 'day' | 'week' | 'month' | 'allTime';
export type LeaderSort = 'pnl' | 'roi' | 'volume' | 'account-value';

export interface LeaderEntry {
  address: string;
  displayName: string | null;
  source: LeaderSource;
  window: LeaderWindow;
  accountValue: number;
  pnl: number;
  roi: number | null;
  volume: number | null;
  apr: number | null;
}

export interface LeaderQuery {
  minAccountValue?: number;
  sort: LeaderSort;
  limit: number;
}

interface RawLeaderboardWindow {
  pnl?: string | number;
  roi?: string | number;
  vlm?: string | number;
}

interface RawLeaderboardRow {
  ethAddress?: unknown;
  accountValue?: unknown;
  displayName?: unknown;
  windowPerformances?: unknown;
}

interface RawVaultSummary {
  name?: unknown;
  vaultAddress?: unknown;
  tvl?: unknown;
  isClosed?: unknown;
}

interface RawVaultRow {
  apr?: unknown;
  pnls?: unknown;
  summary?: RawVaultSummary;
}

function toFiniteNumber(value: unknown): number | null {
  if (typeof value === 'number') {
    return Number.isFinite(value) ? value : null;
  }
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

function isAddress(value: unknown): value is string {
  return typeof value === 'string' && /^0x[0-9a-fA-F]{40}$/.test(value.trim());
}

function cleanName(value: unknown): string | null {
  if (typeof value !== 'string') {
    return null;
  }
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

/** Parses rows from Hyperliquid's public leaderboard stats feed. */
export function parseLeaderboardRows(raw: unknown, window: LeaderWindow): LeaderEntry[] {
  if (!raw || typeof raw !== 'object') {
    throw new Error('Unexpected leaderboard payload: expected a JSON object');
  }
  const rows = (raw as { leaderboardRows?: unknown }).leaderboardRows;
  if (!Array.isArray(rows)) {
    throw new Error('Unexpected leaderboard payload: missing leaderboardRows array');
  }

  const entries: LeaderEntry[] = [];
  for (const item of rows) {
    if (!item || typeof item !== 'object') {
      continue;
    }
    const row = item as RawLeaderboardRow;
    if (!isAddress(row.ethAddress)) {
      continue;
    }
    const accountValue = toFiniteNumber(row.accountValue);
    if (accountValue === null) {
      continue;
    }
    let windowStats: RawLeaderboardWindow | undefined;
    if (Array.isArray(row.windowPerformances)) {
      for (const pair of row.windowPerformances) {
        if (Array.isArray(pair) && pair[0] === window && pair[1] && typeof pair[1] === 'object') {
          windowStats = pair[1] as RawLeaderboardWindow;
          break;
        }
      }
    }
    const pnl = toFiniteNumber(windowStats?.pnl);
    if (pnl === null) {
      continue;
    }
    entries.push({
      address: row.ethAddress.trim().toLowerCase(),
      displayName: cleanName(row.displayName),
      source: 'leaderboard',
      window,
      accountValue,
      pnl,
      roi: toFiniteNumber(windowStats?.roi),
      volume: toFiniteNumber(windowStats?.vlm),
      apr: null,
    });
  }
  return entries;
}

/** Parses active public vaults from Hyperliquid's public vaults stats feed. */
export function parseVaultRows(raw: unknown, window: LeaderWindow): LeaderEntry[] {
  if (!Array.isArray(raw)) {
    throw new Error('Unexpected vaults payload: expected a JSON array');
  }

  const entries: LeaderEntry[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') {
      continue;
    }
    const row = item as RawVaultRow;
    const summary = row.summary;
    if (!summary || typeof summary !== 'object' || summary.isClosed === true) {
      continue;
    }
    if (!isAddress(summary.vaultAddress)) {
      continue;
    }
    const tvl = toFiniteNumber(summary.tvl);
    if (tvl === null) {
      continue;
    }
    let pnl = 0;
    if (Array.isArray(row.pnls)) {
      for (const pair of row.pnls) {
        if (Array.isArray(pair) && pair[0] === window && Array.isArray(pair[1]) && pair[1].length > 0) {
          const latest = toFiniteNumber(pair[1][pair[1].length - 1]);
          if (latest !== null) {
            pnl = latest;
          }
          break;
        }
      }
    }
    const roi = tvl > 0 ? pnl / tvl : null;
    entries.push({
      address: summary.vaultAddress.trim().toLowerCase(),
      displayName: cleanName(summary.name),
      source: 'vaults',
      window,
      accountValue: tvl,
      pnl,
      roi,
      volume: null,
      apr: toFiniteNumber(row.apr),
    });
  }
  return entries;
}

function sortMetric(entry: LeaderEntry, sort: LeaderSort): number | null {
  switch (sort) {
    case 'pnl':
      return entry.pnl;
    case 'roi':
      return entry.roi;
    case 'volume':
      return entry.volume;
    case 'account-value':
      return entry.accountValue;
  }
}

/** Filters entries by minimum account value, sorts descending by the requested metric, and slices to limit. */
export function filterAndSortLeaders(entries: LeaderEntry[], query: LeaderQuery): LeaderEntry[] {
  const minValue = query.minAccountValue ?? 0;
  const filtered = entries.filter((entry) => entry.accountValue >= minValue);
  filtered.sort((a, b) => {
    const av = sortMetric(a, query.sort);
    const bv = sortMetric(b, query.sort);
    if (av === null && bv === null) {
      return b.accountValue - a.accountValue;
    }
    if (av === null) {
      return 1;
    }
    if (bv === null) {
      return -1;
    }
    if (bv !== av) {
      return bv - av;
    }
    return b.accountValue - a.accountValue;
  });
  return filtered.slice(0, query.limit);
}

export function statsUrl(source: LeaderSource, testnet: boolean): string {
  const network = testnet ? 'Testnet' : 'Mainnet';
  return 'https://stats-data.hyperliquid.xyz/' + network + '/' + source;
}
