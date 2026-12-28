/**
 * Resolves Hyperliquid symbols with the Siebly SDK and shows which perpetual
 * markets and leader positions the copy trading bot can mirror, including
 * HIP-3 builder deployed markets. Public mainnet data only, no key needed.
 *
 *   npx tsx examples/hip3-copy-symbols.ts
 *   node dist-examples/examples/hip3-copy-symbols.js
 */
import { RestClient } from '@siebly/hyperliquid-api';
import { describeError } from '../src/errors.js';
import { loadAccountAcrossDexs, loadMarketUniverse } from '../src/hyperliquid.js';
import { resolveCoinFilter } from '../src/symbols.js';

const SYMBOLS = ['BTC', 'KPEPE', 'kpepe', 'XYZ:NVDA', 'xyz:TSLA', 'HYPE/USDC', 'PURR/USDC', '@107', 'NOPE'];
const LEADER = '0x654086857e1fad6dcf05cf6695cce51ea3984268';

async function main(): Promise<void> {
  const client = new RestClient();

  console.log('Symbol resolution through resolveAsset()');
  for (const symbol of SYMBOLS) {
    try {
      const resolved = await client.resolveAsset(symbol);
      let filter: string;
      try {
        const entry = await resolveCoinFilter(client, symbol, 'Coin filter');
        filter = 'coin filter -> ' + entry.canonicalName;
      } catch (error) {
        filter = describeError(error);
      }
      console.log(
        '  ' + symbol.padEnd(10) + ' -> ' + resolved.canonicalName.padEnd(10) + ' (' + resolved.kind +
          ', asset id ' + resolved.assetId + ')  ' + filter,
      );
    } catch (error) {
      console.log('  ' + symbol.padEnd(10) + ' -> ' + describeError(error));
    }
  }

  const universe = await loadMarketUniverse(client);
  console.log(
    '\nActive perpetual markets: ' + universe.defaultCount + ' on the default DEX, ' + universe.hip3Count +
      ' HIP-3 across ' + universe.hip3Dexs.length + ' builder DEXs',
  );
  for (const dex of universe.hip3Dexs) {
    const count = universe.markets.filter((market) => market.dex === dex.name).length;
    if (count > 0) {
      console.log('  ' + dex.name.padEnd(6) + ' ' + count + ' active, collateral token ' + dex.collateralToken);
    }
  }

  const account = await loadAccountAcrossDexs(client, LEADER, universe.hip3Dexs);
  console.log('\nLeader ' + LEADER + ' open perpetual positions (' + account.hip3PositionCount + ' on HIP-3 DEXs)');
  for (const { position } of account.positions) {
    if (Number(position.szi) !== 0) {
      const market = universe.markets.find((entry) => entry.asset.name === position.coin);
      console.log(
        '  ' + position.coin.padEnd(14) + ' size ' + position.szi.padStart(12) + '  value ' +
          Number(position.positionValue).toFixed(2).padStart(10) + ' USD  ' +
          (market ? (market.dex ? 'HIP-3 ' + market.dex : 'default DEX') : 'not an active market'),
      );
    }
  }
}

main().catch((error: unknown) => {
  console.error('Error: ' + describeError(error));
  process.exitCode = 1;
});
