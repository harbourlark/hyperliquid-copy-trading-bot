/**
 * Coin filter resolution through the Siebly SDK `resolveAsset()` helper.
 *
 * `resolveAsset()` accepts perpetual names (`BTC`, `kPEPE`), HIP-3 builder
 * markets (`xyz:TSLA`) and spot pairs (`PURR/USDC`, `HYPE/USDC`, `@107`), and
 * folds letter case (`KPEPE`, `XYZ:TSLA`). Coin filters are rewritten to the
 * canonical coin name so `--coins KPEPE,XYZ:NVDA` matches the `kPEPE` and
 * `xyz:NVDA` fills that leaders produce.
 */
import type { ResolvedAsset, RestClient } from '@siebly/hyperliquid-api';
import { describeError } from './errors.js';

export interface ResolvedFilter {
  input: string;
  canonicalName: string;
  kind: ResolvedAsset['kind'];
}

export async function resolveCoinFilter(client: RestClient, input: string, label: string): Promise<ResolvedFilter> {
  const symbol = input.trim();
  let resolved: ResolvedAsset;
  try {
    resolved = await client.resolveAsset(symbol);
  } catch (error) {
    throw new Error(label + ': ' + describeError(error));
  }
  if (resolved.kind === 'spot') {
    throw new Error(
      label + ': "' + symbol + '" is the spot market ' + resolved.canonicalName +
        '. This bot mirrors perpetual fills only, so spot markets cannot be used in a coin filter.',
    );
  }
  if (resolved.kind === 'outcome') {
    throw new Error(label + ': "' + symbol + '" is an outcome market, which this bot does not mirror.');
  }
  return { input: symbol, canonicalName: resolved.canonicalName, kind: resolved.kind };
}

export async function resolveCoinFilters(
  client: RestClient,
  coins: string[] | undefined,
  label: string,
): Promise<string[] | undefined> {
  if (!coins) {
    return undefined;
  }
  const resolved: string[] = [];
  for (const coin of coins) {
    const entry = await resolveCoinFilter(client, coin, label);
    if (!resolved.includes(entry.canonicalName)) {
      resolved.push(entry.canonicalName);
    }
  }
  return resolved;
}

/** HIP-3 coins are named `<dex>:<COIN>`; returns the DEX name, or undefined for other coins. */
export function hip3DexOf(coin: string): string | undefined {
  const index = coin.indexOf(':');
  return index > 0 ? coin.slice(0, index) : undefined;
}
