/**
 * Thin helpers around @siebly/hyperliquid-api.
 */
import { existsSync } from 'node:fs';
import { loadEnvFile } from 'node:process';
import {
  RestClient,
  WebsocketClient,
  type PerpAccountSummaryResponse,
  type PerpAsset,
  type PerpAssetContext,
  type PerpAssetPosition,
} from '@siebly/hyperliquid-api';

export function loadDotEnv(): void {
  if (existsSync('.env')) {
    try {
      loadEnvFile('.env');
    } catch {
      // Ignore unreadable .env files; explicit environment variables still apply.
    }
  }
}

export function createRestClient(testnet: boolean, withSigner = false): RestClient {
  const privateKey = process.env.HYPERLIQUID_PRIVATE_KEY?.trim();
  const accountAddress = process.env.HYPERLIQUID_ACCOUNT_ADDRESS?.trim();
  return new RestClient({
    testnet,
    ...(withSigner && privateKey ? { privateKey } : {}),
    ...(accountAddress ? { accountAddress } : {}),
  });
}

const quietLogger = {
  trace: (): void => {},
  info: (): void => {},
  error: (...params: unknown[]): void => {
    console.error(...params);
  },
};

/** WebSocket client with a 10 second connection timeout for reliable connections on slower links. */
export function createWebsocketClient(testnet: boolean): WebsocketClient {
  return new WebsocketClient({ testnet, connectionTimeout: 10_000 }, quietLogger);
}

export function requirePrivateKey(): string {
  const key = process.env.HYPERLIQUID_PRIVATE_KEY?.trim();
  if (!key) {
    throw new Error(
      'HYPERLIQUID_PRIVATE_KEY is required with --live. Use a dedicated Hyperliquid API Wallet (Agent Wallet), never your main wallet.',
    );
  }
  if (!/^(0x)?[0-9a-fA-F]{64}$/.test(key)) {
    throw new Error('HYPERLIQUID_PRIVATE_KEY must be a 32 byte hex private key');
  }
  return key;
}

export function normaliseAddress(value: string | undefined, label: string): string {
  const address = value?.trim();
  if (!address) {
    throw new Error(`${label} is required. Pass --address 0x... or set HYPERLIQUID_ACCOUNT_ADDRESS.`);
  }
  if (!/^0x[0-9a-fA-F]{40}$/.test(address)) {
    throw new Error(`${label} must be a 42 character hex address starting with 0x`);
  }
  return address.toLowerCase();
}

export interface PerpMarket {
  index: number;
  asset: PerpAsset;
  context: PerpAssetContext;
  /** HIP-3 DEX name for builder deployed markets, undefined on the default perpetual DEX. */
  dex?: string;
}

export interface Hip3Dex {
  name: string;
  /** Spot token index of the DEX collateral. 0 is USDC. */
  collateralToken: number;
}

export interface MarketUniverse {
  markets: PerpMarket[];
  hip3Dexs: Hip3Dex[];
  defaultCount: number;
  hip3Count: number;
}

function collectMarkets(
  meta: { universe: PerpAsset[] },
  contexts: PerpAssetContext[],
  dex: string | undefined,
  markets: PerpMarket[],
): number {
  let added = 0;
  meta.universe.forEach((asset, index) => {
    const context = contexts[index];
    if (context && !asset.isDelisted) {
      markets.push({ index, asset, context, ...(dex ? { dex } : {}) });
      added += 1;
    }
  });
  return added;
}

/**
 * Loads active perpetual markets from the default perpetual DEX and every
 * builder deployed HIP-3 DEX. HIP-3 coin names already carry the DEX prefix,
 * for example `xyz:TSLA`. A HIP-3 DEX that fails to load is left out rather
 * than stopping the bot.
 */
export async function loadMarketUniverse(client: RestClient): Promise<MarketUniverse> {
  const [[meta, contexts], dexs] = await Promise.all([client.getPerpAssetContexts(), client.getPerpDexs()]);
  const markets: PerpMarket[] = [];
  const defaultCount = collectMarkets(meta, contexts, undefined, markets);
  const names = dexs.flatMap((dex) => (dex && dex.name ? [dex.name] : []));
  const pages = await Promise.all(
    names.map(async (name) => {
      try {
        return { name, page: await client.getPerpAssetContexts({ dex: name }) };
      } catch {
        return { name, page: undefined };
      }
    }),
  );
  const hip3Dexs: Hip3Dex[] = [];
  let hip3Count = 0;
  for (const { name, page } of pages) {
    if (!page) {
      continue;
    }
    hip3Dexs.push({ name, collateralToken: page[0].collateralToken });
    hip3Count += collectMarkets(page[0], page[1], name, markets);
  }
  return { markets, hip3Dexs, defaultCount, hip3Count };
}

export async function loadPerpMarkets(client: RestClient): Promise<PerpMarket[]> {
  return (await loadMarketUniverse(client)).markets;
}

export interface AccountAcrossDexs {
  /** Account summary of the default perpetual DEX. */
  summary: PerpAccountSummaryResponse;
  /** Positions on the default perpetual DEX and every HIP-3 DEX. */
  positions: PerpAssetPosition[];
  hip3PositionCount: number;
}

/**
 * Reads an account's perpetual positions on the default DEX and on every HIP-3
 * DEX, because `clearinghouseState` without `dex` only returns default DEX positions.
 */
export async function loadAccountAcrossDexs(
  client: RestClient,
  user: string,
  hip3Dexs: readonly Hip3Dex[],
): Promise<AccountAcrossDexs> {
  const [summary, ...hip3Summaries] = await Promise.all([
    client.getPerpAccountSummary({ user }),
    ...hip3Dexs.map((dex) => client.getPerpAccountSummary({ user, dex: dex.name }).catch(() => undefined)),
  ]);
  const positions: PerpAssetPosition[] = [...summary.assetPositions];
  let hip3PositionCount = 0;
  for (const hip3 of hip3Summaries) {
    if (!hip3) {
      continue;
    }
    for (const position of hip3.assetPositions) {
      positions.push(position);
      if (Number(position.position.szi) !== 0) {
        hip3PositionCount += 1;
      }
    }
  }
  return { summary, positions, hip3PositionCount };
}

/** Open orders on the default perpetual DEX and every HIP-3 DEX. */
export async function loadOpenOrdersAcrossDexs<T>(
  client: RestClient,
  user: string,
  hip3Dexs: readonly Hip3Dex[],
  load: (params: { user: string; dex?: string }) => Promise<T[]>,
): Promise<T[]> {
  const pages = await Promise.all([
    load({ user }),
    ...hip3Dexs.map((dex) => load({ user, dex: dex.name }).catch(() => [] as T[])),
  ]);
  return pages.flat();
}

/** Finds a perpetual by name, matching exactly first and then case-insensitively. */
export function findMarket(markets: PerpMarket[], coin: string): PerpMarket {
  const exact = markets.find((market) => market.asset.name === coin);
  if (exact) {
    return exact;
  }
  const lower = coin.toLowerCase();
  const insensitive = markets.filter((market) => market.asset.name.toLowerCase() === lower);
  if (insensitive.length === 1 && insensitive[0]) {
    return insensitive[0];
  }
  throw new Error(`Unknown perpetual "${coin}". Check the coin name, for example BTC, ETH or HYPE.`);
}

export function midPriceOf(market: PerpMarket): string {
  return market.context.midPx ?? market.context.markPx;
}

export function networkName(testnet: boolean): string {
  return testnet ? 'testnet' : 'mainnet';
}
