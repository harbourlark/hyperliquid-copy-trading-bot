/**
 * Multi-wallet leader specifications and JSON config loading.
 */
import { readFileSync } from 'node:fs';
import type { MirrorConfig, SizingMode } from './mirror.js';

export interface WalletSpec {
  address: string;
  label?: string;
  sizing?: SizingMode;
  multiplier?: number;
  fixedUsd?: number;
  allow?: string[];
  deny?: string[];
}

export interface GlobalMirrorDefaults {
  sizing?: SizingMode;
  multiplier: number;
  fixedUsd?: number;
  followerEquity: number;
  hasFollowerEquity: boolean;
  maxNotionalUsd?: number;
  maxPositionUsd?: number;
  maxLeverage?: number;
  allow?: string[];
  deny?: string[];
  slippageBps: number;
  maxSlippageBps?: number;
}

const ADDRESS_RE = /^0x[0-9a-fA-F]{40}$/;

export function shortAddress(address: string): string {
  return address.slice(0, 6) + '...' + address.slice(-4);
}

export function walletTag(wallet: Pick<WalletSpec, 'address' | 'label'>): string {
  return wallet.label ? wallet.label : shortAddress(wallet.address);
}

export function walletDisplay(wallet: Pick<WalletSpec, 'address' | 'label'>): string {
  return wallet.label ? wallet.label + ' (' + shortAddress(wallet.address) + ')' : wallet.address;
}

function parseCoinArray(value: unknown, field: string, context: string): string[] | undefined {
  if (value === undefined) {
    return undefined;
  }
  if (!Array.isArray(value) || value.length === 0) {
    throw new Error(context + ': "' + field + '" must be a non-empty array of coin names');
  }
  const coins: string[] = [];
  for (const item of value) {
    if (typeof item !== 'string' || item.trim() === '') {
      throw new Error(context + ': "' + field + '" entries must be non-empty strings');
    }
    coins.push(item.trim());
  }
  return coins;
}

function parsePositiveField(value: unknown, field: string, context: string): number | undefined {
  if (value === undefined) {
    return undefined;
  }
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) {
    throw new Error(context + ': "' + field + '" must be a number greater than zero');
  }
  return value;
}

/** Parses a comma separated list of public 0x leader addresses. */
export function parseLeaderList(value: string, flag = '--leaders'): WalletSpec[] {
  const parts = value
    .split(',')
    .map((entry) => entry.trim())
    .filter((entry) => entry.length > 0);
  if (parts.length === 0) {
    throw new Error(flag + ' needs at least one 42 character 0x wallet address');
  }
  const seen = new Set<string>();
  const specs: WalletSpec[] = [];
  for (const part of parts) {
    if (!ADDRESS_RE.test(part)) {
      throw new Error(flag + ' contains an invalid 0x address: "' + part + '"');
    }
    const address = part.toLowerCase();
    if (seen.has(address)) {
      throw new Error(flag + ' contains a duplicate leader address: ' + address);
    }
    seen.add(address);
    specs.push({ address });
  }
  return specs;
}

/** Parses a wallets.json string into validated WalletSpec entries. */
export function parseWalletConfigJson(raw: string, sourceName = 'wallets config'): WalletSpec[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch (error) {
    throw new Error(
      'Invalid JSON in ' + sourceName + ': ' + (error instanceof Error ? error.message : String(error)),
    );
  }
  if (!Array.isArray(parsed) || parsed.length === 0) {
    throw new Error(sourceName + ' must be a non-empty JSON array of leader wallet objects');
  }

  const seen = new Set<string>();
  const specs: WalletSpec[] = [];
  for (let i = 0; i < parsed.length; i += 1) {
    const context = sourceName + '[' + i + ']';
    const item = parsed[i];
    if (!item || typeof item !== 'object' || Array.isArray(item)) {
      throw new Error(context + ' must be a JSON object');
    }
    const record = item as Record<string, unknown>;
    if (typeof record.address !== 'string' || !ADDRESS_RE.test(record.address.trim())) {
      throw new Error(context + ': "address" must be a 42 character hex address starting with 0x');
    }
    const address = record.address.trim().toLowerCase();
    if (seen.has(address)) {
      throw new Error(context + ': duplicate leader address ' + address);
    }
    seen.add(address);

    let label: string | undefined;
    if (record.label !== undefined) {
      if (typeof record.label !== 'string' || record.label.trim() === '') {
        throw new Error(context + ': "label" must be a non-empty string');
      }
      label = record.label.trim();
    }

    const multiplier = parsePositiveField(record.multiplier, 'multiplier', context);
    const fixedUsd = parsePositiveField(record.fixedUsd, 'fixedUsd', context);

    let sizing: SizingMode | undefined;
    if (record.sizing !== undefined) {
      if (record.sizing !== 'equity' && record.sizing !== 'multiplier' && record.sizing !== 'fixed') {
        throw new Error(context + ': "sizing" must be equity, multiplier or fixed');
      }
      sizing = record.sizing;
    } else if (fixedUsd !== undefined) {
      sizing = 'fixed';
    }
    if (sizing === 'fixed' && fixedUsd === undefined) {
      throw new Error(context + ': "sizing": "fixed" requires "fixedUsd"');
    }
    if (sizing !== undefined && sizing !== 'fixed' && fixedUsd !== undefined) {
      throw new Error(context + ': "fixedUsd" only applies with fixed sizing');
    }

    const allow = parseCoinArray(record.allow, 'allow', context);
    const deny = parseCoinArray(record.deny, 'deny', context);
    if (allow !== undefined && deny !== undefined) {
      throw new Error(context + ': use either "allow" or "deny", not both');
    }

    specs.push({
      address,
      ...(label !== undefined ? { label } : {}),
      ...(sizing !== undefined ? { sizing } : {}),
      ...(multiplier !== undefined ? { multiplier } : {}),
      ...(fixedUsd !== undefined ? { fixedUsd } : {}),
      ...(allow !== undefined ? { allow } : {}),
      ...(deny !== undefined ? { deny } : {}),
    });
  }
  return specs;
}

/** Loads and validates a multi-wallet JSON config file from disk. */
export function loadWalletConfigFile(filePath: string): WalletSpec[] {
  let content: string;
  try {
    content = readFileSync(filePath, 'utf8');
  } catch (error) {
    throw new Error(
      'Could not read wallet config "' + filePath + '": ' + (error instanceof Error ? error.message : String(error)),
    );
  }
  return parseWalletConfigJson(content, filePath);
}

/** Combines global CLI mirror defaults with per-wallet overrides and live leader equity. */
export function resolveWalletMirrorConfig(
  defaults: GlobalMirrorDefaults,
  wallet: WalletSpec,
  leaderEquity: number,
): MirrorConfig {
  const fixedUsd = wallet.fixedUsd ?? defaults.fixedUsd;
  const multiplier = wallet.multiplier ?? defaults.multiplier;

  let sizing: SizingMode;
  if (wallet.sizing) {
    sizing = wallet.sizing;
  } else if (wallet.fixedUsd !== undefined) {
    sizing = 'fixed';
  } else if (wallet.multiplier !== undefined && !defaults.sizing && !defaults.hasFollowerEquity) {
    sizing = 'multiplier';
  } else if (defaults.sizing) {
    sizing = defaults.sizing;
  } else if (defaults.hasFollowerEquity) {
    sizing = 'equity';
  } else {
    sizing = 'multiplier';
  }

  const label = walletDisplay(wallet);
  if (sizing === 'fixed' && fixedUsd === undefined) {
    throw new Error('Wallet ' + label + ' uses fixed sizing, which needs fixedUsd or --fixed-usd <USD>.');
  }
  if (sizing === 'equity') {
    if (!(leaderEquity > 0)) {
      throw new Error(
        'Leader ' + label + ' has zero account value, so equity sizing is unavailable. Use --sizing multiplier, --sizing fixed, or set per-wallet sizing in --config.',
      );
    }
    if (!(defaults.followerEquity > 0)) {
      throw new Error(
        'Equity sizing needs the follower equity. Pass --follower 0x... (or set HYPERLIQUID_ACCOUNT_ADDRESS), pass --follower-equity <USD> for a dry-run, or choose --sizing multiplier or --sizing fixed.',
      );
    }
  }

  const hasWalletFilter = wallet.allow !== undefined || wallet.deny !== undefined;
  const allow = hasWalletFilter ? wallet.allow : defaults.allow;
  const deny = hasWalletFilter ? wallet.deny : defaults.deny;

  return {
    sizing,
    multiplier,
    ...(sizing === 'fixed' && fixedUsd !== undefined ? { fixedUsd } : {}),
    followerEquity: defaults.followerEquity,
    leaderEquity,
    ...(defaults.maxNotionalUsd !== undefined ? { maxNotionalUsd: defaults.maxNotionalUsd } : {}),
    ...(defaults.maxPositionUsd !== undefined ? { maxPositionUsd: defaults.maxPositionUsd } : {}),
    ...(defaults.maxLeverage !== undefined ? { maxLeverage: defaults.maxLeverage } : {}),
    ...(allow !== undefined ? { allow } : {}),
    ...(deny !== undefined ? { deny } : {}),
    slippageBps: defaults.slippageBps,
    ...(defaults.maxSlippageBps !== undefined ? { maxSlippageBps: defaults.maxSlippageBps } : {}),
  };
}
