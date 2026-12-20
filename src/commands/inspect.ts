import type { InspectOptions } from '../args.js';
import { isSpotCoin } from '../fills.js';
import { createRestClient, networkName } from '../hyperliquid.js';
import { formatPriceDisplay, formatUsd, renderTable, type Column } from '../table.js';

function timeLabel(ms: number): string {
  return new Date(ms).toISOString().slice(0, 19).replace('T', ' ') + ' UTC';
}

export async function runInspect(options: InspectOptions): Promise<void> {
  const client = createRestClient(options.testnet, false);
  const user = options.leader;
  const [summary, fills] = await Promise.all([
    client.getPerpAccountSummary({ user }),
    client.getUserFills({ user }),
  ]);

  const positions = summary.assetPositions
    .map((entry) => entry.position)
    .sort((a, b) => Number(b.positionValue) - Number(a.positionValue));
  const recent = [...fills].sort((a, b) => b.time - a.time).slice(0, options.fills);

  if (options.json) {
    console.log(
      JSON.stringify(
        {
          network: networkName(options.testnet),
          leader: user,
          marginSummary: summary.marginSummary,
          withdrawable: summary.withdrawable,
          positions,
          recentFills: recent,
        },
        null,
        2,
      ),
    );
    return;
  }

  console.log('Leader ' + user + ' (' + networkName(options.testnet) + ')');
  console.log(
    'Account value ' + formatUsd(Number(summary.marginSummary.accountValue)) + ' USD   Position notional ' +
      formatUsd(Number(summary.marginSummary.totalNtlPos)) + ' USD   Margin used ' +
      formatUsd(Number(summary.marginSummary.totalMarginUsed)) + ' USD   Withdrawable ' +
      formatUsd(Number(summary.withdrawable)) + ' USD\n',
  );

  console.log('Open perpetual positions (' + positions.length + ')');
  if (positions.length === 0) {
    console.log('  none');
  } else {
    const columns: Column[] = [
      { header: 'Coin' },
      { header: 'Side' },
      { header: 'Size', align: 'right' },
      { header: 'Entry', align: 'right' },
      { header: 'Value (USD)', align: 'right' },
      { header: 'Leverage' },
      { header: 'Unrealised PnL', align: 'right' },
    ];
    console.log(
      renderTable(
        columns,
        positions.map((position) => [
          position.coin,
          Number(position.szi) >= 0 ? 'long' : 'short',
          position.szi.replace(/^-/, ''),
          formatPriceDisplay(position.entryPx),
          formatUsd(Number(position.positionValue)),
          position.leverage.value + 'x ' + position.leverage.type,
          formatUsd(Number(position.unrealizedPnl)),
        ]),
      ),
    );
  }

  console.log('\nRecent fills (' + recent.length + ' of ' + fills.length + ' returned)');
  if (recent.length === 0) {
    console.log('  none');
  } else {
    const columns: Column[] = [
      { header: 'Time' },
      { header: 'Coin' },
      { header: 'Direction' },
      { header: 'Size', align: 'right' },
      { header: 'Price', align: 'right' },
      { header: 'Notional (USD)', align: 'right' },
      { header: 'Closed PnL', align: 'right' },
    ];
    console.log(
      renderTable(
        columns,
        recent.map((fill) => [
          timeLabel(fill.time),
          fill.coin + (isSpotCoin(fill.coin) ? ' (spot)' : fill.coin.includes(':') ? ' (builder)' : ''),
          fill.dir,
          fill.sz,
          formatPriceDisplay(fill.px),
          formatUsd(Number(fill.px) * Number(fill.sz)),
          formatUsd(Number(fill.closedPnl)),
        ]),
      ),
    );
  }
}
