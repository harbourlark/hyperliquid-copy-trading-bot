import type { StatusOptions } from '../args.js';
import {
  createRestClient,
  loadAccountAcrossDexs,
  loadMarketUniverse,
  loadOpenOrdersAcrossDexs,
  networkName,
  normaliseAddress,
} from '../hyperliquid.js';
import { formatPriceDisplay, formatUsd, renderTable, type Column } from '../table.js';

export async function runStatus(options: StatusOptions): Promise<void> {
  const client = createRestClient(options.testnet, false);
  const user = normaliseAddress(options.address ?? process.env.HYPERLIQUID_ACCOUNT_ADDRESS, 'Account address');
  const universe = await loadMarketUniverse(client);
  const [account, openOrders] = await Promise.all([
    loadAccountAcrossDexs(client, user, universe.hip3Dexs),
    loadOpenOrdersAcrossDexs(client, user, universe.hip3Dexs, (params) => client.getOpenOrders(params)),
  ]);
  const summary = account.summary;

  const positions = account.positions
    .map((entry) => entry.position)
    .filter((position) => Number(position.szi) !== 0)
    .sort((a, b) => Number(b.positionValue) - Number(a.positionValue));
  const orders = [...openOrders].sort((a, b) =>
    a.coin === b.coin ? Number(b.limitPx) - Number(a.limitPx) : a.coin.localeCompare(b.coin),
  );

  if (options.json) {
    console.log(
      JSON.stringify(
        {
          network: networkName(options.testnet),
          follower: user,
          marginSummary: summary.marginSummary,
          withdrawable: summary.withdrawable,
          positions,
          hip3Positions: account.hip3PositionCount,
          openOrders: orders,
        },
        null,
        2,
      ),
    );
    return;
  }

  console.log('Follower ' + user + ' (' + networkName(options.testnet) + ')');
  console.log(
    'Account value ' + formatUsd(Number(summary.marginSummary.accountValue)) + ' USD   Margin used ' +
      formatUsd(Number(summary.marginSummary.totalMarginUsed)) + ' USD   Withdrawable ' +
      formatUsd(Number(summary.withdrawable)) + ' USD\n',
  );

  console.log(
    'Positions (' + positions.length +
      (account.hip3PositionCount ? ', including ' + account.hip3PositionCount + ' on HIP-3 builder DEXs' : '') + ')',
  );
  if (positions.length === 0) {
    console.log('  none');
  } else {
    console.log(
      renderTable(
        [
          { header: 'Coin' },
          { header: 'Side' },
          { header: 'Size', align: 'right' },
          { header: 'Entry', align: 'right' },
          { header: 'Value (USD)', align: 'right' },
          { header: 'Unrealised PnL', align: 'right' },
        ],
        positions.map((position) => [
          position.coin,
          Number(position.szi) >= 0 ? 'long' : 'short',
          position.szi.replace(/^-/, ''),
          formatPriceDisplay(position.entryPx),
          formatUsd(Number(position.positionValue)),
          formatUsd(Number(position.unrealizedPnl)),
        ]),
      ),
    );
  }

  console.log('\nOpen orders (' + orders.length + ')');
  if (orders.length === 0) {
    console.log('  none');
  } else {
    console.log(
      renderTable(
        [
          { header: 'Coin' },
          { header: 'Side' },
          { header: 'Price', align: 'right' },
          { header: 'Size', align: 'right' },
          { header: 'Notional (USD)', align: 'right' },
          { header: 'Order id', align: 'right' },
        ],
        orders.map((order) => [
          order.coin,
          order.side === 'B' ? 'buy' : 'sell',
          formatPriceDisplay(order.limitPx),
          order.sz,
          formatUsd(Number(order.limitPx) * Number(order.sz)),
          String(order.oid),
        ]),
      ),
    );
  }
}
