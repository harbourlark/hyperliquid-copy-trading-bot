import type { LeadersOptions } from '../args.js';
import { networkName } from '../hyperliquid.js';
import {
  filterAndSortLeaders,
  parseLeaderboardRows,
  parseVaultRows,
  statsUrl,
  type LeaderEntry,
} from '../leaders.js';
import { formatCompactUsd, formatPercent, formatUsd, renderTable, type Column } from '../table.js';

function truncateName(name: string | null, max = 24): string {
  if (!name) {
    return '-';
  }
  return name.length > max ? name.slice(0, max - 1) + '...' : name;
}

function windowLabel(window: LeadersOptions['window']): string {
  return window === 'allTime' ? 'all-time' : window;
}

export async function runLeaders(options: LeadersOptions): Promise<void> {
  const url = statsUrl(options.source, options.testnet);
  const response = await fetch(url, {
    headers: { accept: 'application/json' },
    signal: AbortSignal.timeout(20_000),
  });
  if (!response.ok) {
    throw new Error('Failed to load ' + options.source + ' from ' + url + ' (HTTP ' + response.status + ')');
  }
  const raw: unknown = await response.json();
  const parsed =
    options.source === 'leaderboard'
      ? parseLeaderboardRows(raw, options.window)
      : parseVaultRows(raw, options.window);
  const top = filterAndSortLeaders(parsed, {
    ...(options.minAccountValue !== undefined ? { minAccountValue: options.minAccountValue } : {}),
    sort: options.sort,
    limit: options.limit,
  });

  if (options.json) {
    console.log(
      JSON.stringify(
        {
          network: networkName(options.testnet),
          source: options.source,
          window: options.window,
          sort: options.sort,
          minAccountValue: options.minAccountValue ?? null,
          totalMatched: parsed.length,
          leaders: top,
        },
        null,
        2,
      ),
    );
    return;
  }

  const label = options.source === 'leaderboard' ? 'Top Hyperliquid leaderboard wallets' : 'Top Hyperliquid public vaults';
  console.log(
    label + ' (' + networkName(options.testnet) + ', window: ' + windowLabel(options.window) + ', sorted by: ' + options.sort + ')',
  );
  if (options.minAccountValue !== undefined) {
    console.log('Filter: minimum account value ' + formatUsd(options.minAccountValue) + ' USD');
  }
  console.log('');

  if (top.length === 0) {
    console.log('No public wallets matched those filters.');
    return;
  }

  if (options.source === 'leaderboard') {
    const columns: Column[] = [
      { header: '#', align: 'right' },
      { header: 'Name' },
      { header: 'Public address' },
      { header: 'Account value', align: 'right' },
      { header: 'PnL (USD)', align: 'right' },
      { header: 'ROI', align: 'right' },
      { header: 'Volume', align: 'right' },
    ];
    const rows = top.map((entry: LeaderEntry, index: number) => [
      String(index + 1),
      truncateName(entry.displayName),
      entry.address,
      formatCompactUsd(entry.accountValue),
      formatCompactUsd(entry.pnl),
      entry.roi !== null ? formatPercent(entry.roi * 100) : '-',
      entry.volume !== null ? formatCompactUsd(entry.volume) : '-',
    ]);
    console.log(renderTable(columns, rows));
  } else {
    const columns: Column[] = [
      { header: '#', align: 'right' },
      { header: 'Vault' },
      { header: 'Vault address' },
      { header: 'TVL (USD)', align: 'right' },
      { header: 'PnL (USD)', align: 'right' },
      { header: 'APR', align: 'right' },
    ];
    const rows = top.map((entry: LeaderEntry, index: number) => [
      String(index + 1),
      truncateName(entry.displayName, 28),
      entry.address,
      formatCompactUsd(entry.accountValue),
      formatCompactUsd(entry.pnl),
      entry.apr !== null ? formatPercent(entry.apr * 100) : '-',
    ]);
    console.log(renderTable(columns, rows));
  }

  const first = top[0];
  const second = top[1];
  const testnetFlag = options.testnet ? ' --testnet' : '';
  if (first) {
    console.log('\nNext steps (any public 0x address works, no leader API key needed):');
    console.log('  Inspect: hl-copy inspect --leader ' + first.address + testnetFlag);
    console.log(
      '  Mirror:  hl-copy mirror --leader ' + first.address + ' --follower-equity 10000 --max-notional 250' + testnetFlag,
    );
    if (second) {
      console.log(
        '  Multi:   hl-copy mirror --leaders ' +
          first.address +
          ',' +
          second.address +
          ' --follower-equity 10000 --max-notional 250' +
          testnetFlag,
      );
    }
  }
}
