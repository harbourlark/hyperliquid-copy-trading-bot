/**
 * Small argument parser built on Node.js built-ins only.
 */
import { parseArgs } from 'node:util';
import type { LeaderSort, LeaderSource, LeaderWindow } from './leaders.js';
import type { SizingMode } from './mirror.js';
import { loadWalletConfigFile, parseLeaderList, type WalletSpec } from './wallets.js';

export interface LeadersOptions {
  command: 'leaders';
  source: LeaderSource;
  window: LeaderWindow;
  sort: LeaderSort;
  minAccountValue?: number;
  limit: number;
  testnet: boolean;
  json: boolean;
}

export interface InspectOptions {
  command: 'inspect';
  leader: string;
  fills: number;
  testnet: boolean;
  json: boolean;
}

export interface MirrorOptions {
  command: 'mirror';
  /** Convenience primary leader address (first entry of leaders). */
  leader: string;
  /** One or more public leader wallets to mirror. */
  leaders: WalletSpec[];
  configPath?: string;
  follower?: string;
  sizing?: SizingMode;
  multiplier: number;
  fixedUsd?: number;
  followerEquity?: number;
  maxNotionalUsd?: number;
  maxPositionUsd?: number;
  maxLeverage?: number;
  allow?: string[];
  deny?: string[];
  slippageBps: number;
  maxSlippageBps?: number;
  maxDailyLossUsd?: number;
  sync: boolean;
  replay?: number;
  duration?: number;
  live: boolean;
  testnet: boolean;
}

export interface StatusOptions {
  command: 'status';
  address?: string;
  testnet: boolean;
  json: boolean;
}

export interface HelpResult {
  command: 'help';
}

export type ParsedArgs = LeadersOptions | InspectOptions | MirrorOptions | StatusOptions | HelpResult;

export const USAGE = [
  'hyperliquid-copy-trading-bot: copy trade any public Hyperliquid 0x wallet, whale, leaderboard trader or vault',
  '',
  'Usage:',
  '  hl-copy leaders [--source leaderboard|vaults] [--window day|week|month|allTime]',
  '                  [--sort pnl|roi|volume|account-value] [--min-account-value <USD>] [--limit <N>] [--json] [--testnet]',
  '  hl-copy inspect --leader <0x...> [--fills <N>] [--json] [--testnet]',
  '  hl-copy mirror  (--leader <0x...> | --leaders <0x...,0x...> | --config <wallets.json>)',
  '                  [--sizing equity|multiplier|fixed] [--multiplier <X>] [--fixed-usd <USD>]',
  '                  [--follower <0x...>] [--follower-equity <USD>] [--max-notional <USD>] [--max-position <USD>]',
  '                  [--max-leverage <X>] [--coins <COINS>] [--exclude-coins <COINS>] [--allow <COINS>] [--deny <COINS>]',
  '                  [--slippage-bps <BPS>] [--max-slippage-bps <BPS>] [--max-daily-loss-usd <USD>] [--sync]',
  '                  [--replay <N>] [--duration <SECONDS>] [--dry-run | --live] [--testnet]',
  '  hl-copy status  [--address <0x...>] [--json] [--testnet]',
  '',
  'Commands:',
  '  leaders   List active public Hyperliquid leaderboard wallets or vaults with ready-to-mirror 0x addresses.',
  "  inspect   Show any public wallet's equity, open perpetual positions and recent fills.",
  "  mirror    Follow one or more public wallets' userFills WebSocket feeds and mirror their trades.",
  '            No leader API key or opt-in is needed. Dry-run by default; add --live to place orders.',
  "  status    Show the follower account's equity, positions and open orders.",
  '',
  'Environment:',
  '  HYPERLIQUID_PRIVATE_KEY      API wallet private key, required with --live.',
  '  HYPERLIQUID_ACCOUNT_ADDRESS  Main account address the API wallet trades for.',
  '  COPY_COINS                   Comma separated allowlist of coins (overridden by --coins / --allow).',
  '  EXCLUDE_COINS                Comma separated denylist of coins (overridden by --exclude-coins / --deny).',
  '  MAX_SLIPPAGE_BPS             Max adverse move from leader fill to live mid in bps (overridden by --max-slippage-bps).',
  '  MAX_DAILY_LOSS_USD           Daily realised loss circuit breaker in USD, UTC reset (overridden by --max-daily-loss-usd).',
].join('\n');

const OPTIONS = {
  leader: { type: 'string' },
  leaders: { type: 'string' },
  config: { type: 'string' },
  source: { type: 'string' },
  window: { type: 'string' },
  sort: { type: 'string' },
  'min-account-value': { type: 'string' },
  limit: { type: 'string' },
  follower: { type: 'string' },
  address: { type: 'string' },
  fills: { type: 'string' },
  sizing: { type: 'string' },
  multiplier: { type: 'string' },
  'fixed-usd': { type: 'string' },
  'follower-equity': { type: 'string' },
  'max-notional': { type: 'string' },
  'max-position': { type: 'string' },
  'max-leverage': { type: 'string' },
  allow: { type: 'string' },
  deny: { type: 'string' },
  coins: { type: 'string' },
  'exclude-coins': { type: 'string' },
  'slippage-bps': { type: 'string' },
  'max-slippage-bps': { type: 'string' },
  'max-daily-loss-usd': { type: 'string' },
  sync: { type: 'boolean' },
  replay: { type: 'string' },
  duration: { type: 'string' },
  'dry-run': { type: 'boolean' },
  live: { type: 'boolean' },
  testnet: { type: 'boolean' },
  json: { type: 'boolean' },
  help: { type: 'boolean', short: 'h' },
} as const;

type Values = Partial<Record<keyof typeof OPTIONS, string | boolean>>;

function positiveNumber(value: string | boolean | undefined, flag: string): number | undefined {
  if (value === undefined) {
    return undefined;
  }
  const parsed = Number(value);
  if (typeof value !== 'string' || !Number.isFinite(parsed) || parsed <= 0) {
    throw new Error(flag + ' must be a number greater than zero, received "' + String(value) + '"');
  }
  return parsed;
}

function positiveInteger(value: string | boolean | undefined, flag: string): number | undefined {
  const parsed = positiveNumber(value, flag);
  if (parsed !== undefined && !Number.isInteger(parsed)) {
    throw new Error(flag + ' must be a whole number, received "' + String(value) + '"');
  }
  return parsed;
}

function nonNegativeNumber(value: string | boolean | undefined, flag: string): number {
  if (value === undefined) {
    return 0;
  }
  const parsed = Number(value);
  if (typeof value !== 'string' || !Number.isFinite(parsed) || parsed < 0) {
    throw new Error(flag + ' must be zero or a positive number, received "' + String(value) + '"');
  }
  return parsed;
}

function envValue(env: NodeJS.ProcessEnv, name: string): string | undefined {
  const raw = env[name]?.trim();
  return raw && raw.length > 0 ? raw : undefined;
}

export function parseAddress(value: string | boolean | undefined, flag: string): string {
  if (typeof value !== 'string' || value.trim() === '') {
    throw new Error(flag + ' is required. Pass a 42 character wallet address starting with 0x.');
  }
  const address = value.trim();
  if (!/^0x[0-9a-fA-F]{40}$/.test(address)) {
    throw new Error(flag + ' must be a 42 character hex address starting with 0x, received "' + address + '"');
  }
  return address.toLowerCase();
}

function coinList(value: string | boolean | undefined, flag: string): string[] | undefined {
  if (value === undefined) {
    return undefined;
  }
  if (typeof value !== 'string') {
    throw new Error(flag + ' needs a comma separated list of coins');
  }
  const coins = value
    .split(',')
    .map((coin) => coin.trim())
    .filter((coin) => coin.length > 0);
  if (coins.length === 0) {
    throw new Error(flag + ' needs at least one coin');
  }
  return coins;
}

function parseLeaderSource(value: string | boolean | undefined): LeaderSource {
  if (value === undefined) {
    return 'leaderboard';
  }
  if (value === 'leaderboard' || value === 'vaults') {
    return value;
  }
  throw new Error('--source must be leaderboard or vaults, received "' + String(value) + '"');
}

function parseLeaderWindow(value: string | boolean | undefined): LeaderWindow {
  if (value === undefined) {
    return 'week';
  }
  if (value === 'day' || value === 'week' || value === 'month' || value === 'allTime') {
    return value;
  }
  throw new Error('--window must be day, week, month or allTime, received "' + String(value) + '"');
}

function parseLeaderSort(value: string | boolean | undefined): LeaderSort {
  if (value === undefined) {
    return 'pnl';
  }
  if (value === 'pnl' || value === 'roi' || value === 'volume' || value === 'account-value') {
    return value;
  }
  throw new Error('--sort must be pnl, roi, volume or account-value, received "' + String(value) + '"');
}

export function parseCliArgs(argv: string[], env: NodeJS.ProcessEnv = process.env): ParsedArgs {
  let parsed;
  try {
    parsed = parseArgs({ args: argv, options: OPTIONS, allowPositionals: true, strict: true });
  } catch (error) {
    throw new Error(error instanceof Error ? error.message : String(error));
  }
  const values = parsed.values as Values;
  const positionals = parsed.positionals;
  const first = positionals[0];

  if (values.help || first === undefined || first === 'help') {
    return { command: 'help' };
  }
  if (first !== 'leaders' && first !== 'inspect' && first !== 'mirror' && first !== 'status') {
    throw new Error('Unknown command "' + first + '". Use leaders, inspect, mirror or status.');
  }
  if (positionals.length > 1) {
    throw new Error('Unexpected argument "' + positionals[1] + '"');
  }
  const testnet = values.testnet === true;

  if (first === 'leaders') {
    if (values.live) {
      throw new Error('leaders only reads public stats. Use mirror --live to place orders.');
    }
    const minAccountValue =
      values['min-account-value'] !== undefined
        ? nonNegativeNumber(values['min-account-value'], '--min-account-value')
        : undefined;
    const limit = positiveInteger(values.limit, '--limit') ?? 10;
    return {
      command: 'leaders',
      source: parseLeaderSource(values.source),
      window: parseLeaderWindow(values.window),
      sort: parseLeaderSort(values.sort),
      ...(minAccountValue !== undefined ? { minAccountValue } : {}),
      limit,
      testnet,
      json: values.json === true,
    };
  }

  if (first === 'inspect') {
    if (values.live) {
      throw new Error('inspect only reads data. Use mirror --live to place orders.');
    }
    return {
      command: 'inspect',
      leader: parseAddress(values.leader, '--leader'),
      fills: positiveInteger(values.fills, '--fills') ?? 10,
      testnet,
      json: values.json === true,
    };
  }

  if (first === 'status') {
    if (values.live) {
      throw new Error('status only reads data. Use mirror --live to place orders.');
    }
    const address = values.address ?? values.follower;
    return {
      command: 'status',
      ...(address !== undefined ? { address: parseAddress(address, '--address') } : {}),
      testnet,
      json: values.json === true,
    };
  }

  if (values.json) {
    throw new Error('--json is available for leaders, inspect and status');
  }
  if (values.live && values['dry-run']) {
    throw new Error('Use either --dry-run or --live, not both');
  }

  const leaderSources = [
    values.leader !== undefined ? '--leader' : undefined,
    values.leaders !== undefined ? '--leaders' : undefined,
    values.config !== undefined ? '--config' : undefined,
  ].filter((entry): entry is string => entry !== undefined);
  if (leaderSources.length === 0) {
    throw new Error('Pass --leader <0x...>, --leaders <0x...,0x...> or --config <wallets.json>.');
  }
  if (leaderSources.length > 1) {
    throw new Error('Use only one of --leader, --leaders or --config, received ' + leaderSources.join(' and '));
  }

  let leaders: WalletSpec[];
  let configPath: string | undefined;
  if (values.leader !== undefined) {
    leaders = [{ address: parseAddress(values.leader, '--leader') }];
  } else if (values.leaders !== undefined) {
    if (typeof values.leaders !== 'string') {
      throw new Error('--leaders needs a comma separated list of 0x wallet addresses');
    }
    leaders = parseLeaderList(values.leaders, '--leaders');
  } else {
    if (typeof values.config !== 'string' || values.config.trim() === '') {
      throw new Error('--config needs a path to a JSON file');
    }
    configPath = values.config.trim();
    leaders = loadWalletConfigFile(configPath);
  }

  const multiplier = positiveNumber(values.multiplier, '--multiplier');
  const fixedUsd = positiveNumber(values['fixed-usd'], '--fixed-usd');
  let sizing: SizingMode | undefined;
  if (values.sizing !== undefined) {
    if (values.sizing !== 'equity' && values.sizing !== 'multiplier' && values.sizing !== 'fixed') {
      throw new Error('--sizing must be equity, multiplier or fixed, received "' + String(values.sizing) + '"');
    }
    sizing = values.sizing;
  } else if (fixedUsd !== undefined) {
    sizing = 'fixed';
  } else if (multiplier !== undefined && values.follower === undefined && values['follower-equity'] === undefined) {
    sizing = 'multiplier';
  }
  if (sizing === 'fixed' && fixedUsd === undefined) {
    throw new Error('--sizing fixed needs --fixed-usd <USD>');
  }
  if (sizing !== undefined && sizing !== 'fixed' && fixedUsd !== undefined) {
    throw new Error('--fixed-usd only applies with --sizing fixed');
  }
  if (values.allow !== undefined && values.coins !== undefined) {
    throw new Error('Use either --allow or --coins, not both');
  }
  if (values.deny !== undefined && values['exclude-coins'] !== undefined) {
    throw new Error('Use either --deny or --exclude-coins, not both');
  }
  if (values.allow !== undefined && values.deny !== undefined) {
    throw new Error('Use either --allow or --deny, not both');
  }

  const slippageBps = values['slippage-bps'] === undefined ? 50 : nonNegativeNumber(values['slippage-bps'], '--slippage-bps');
  if (slippageBps > 1000) {
    throw new Error('--slippage-bps must be 1000 or less');
  }

  const envMaxSlippage = envValue(env, 'MAX_SLIPPAGE_BPS');
  const maxSlippageRaw = values['max-slippage-bps'] ?? envMaxSlippage;
  const maxSlippageFlag = values['max-slippage-bps'] !== undefined ? '--max-slippage-bps' : 'MAX_SLIPPAGE_BPS';
  const maxSlippageBps =
    maxSlippageRaw !== undefined ? nonNegativeNumber(maxSlippageRaw, maxSlippageFlag) : undefined;
  if (maxSlippageBps !== undefined && maxSlippageBps > 10_000) {
    throw new Error(maxSlippageFlag + ' must be 10000 or less');
  }

  const envMaxDailyLoss = envValue(env, 'MAX_DAILY_LOSS_USD');
  const maxDailyLossRaw = values['max-daily-loss-usd'] ?? envMaxDailyLoss;
  const maxDailyLossFlag = values['max-daily-loss-usd'] !== undefined ? '--max-daily-loss-usd' : 'MAX_DAILY_LOSS_USD';
  const maxDailyLossUsd = positiveNumber(maxDailyLossRaw, maxDailyLossFlag);

  const allowRaw = values.coins ?? values.allow ?? envValue(env, 'COPY_COINS');
  const allowFlag = values.coins !== undefined ? '--coins' : values.allow !== undefined ? '--allow' : 'COPY_COINS';
  const allow = coinList(allowRaw, allowFlag);

  const denyRaw = values['exclude-coins'] ?? values.deny ?? envValue(env, 'EXCLUDE_COINS');
  const denyFlag =
    values['exclude-coins'] !== undefined ? '--exclude-coins' : values.deny !== undefined ? '--deny' : 'EXCLUDE_COINS';
  const deny = coinList(denyRaw, denyFlag);

  const follower = values.follower !== undefined ? parseAddress(values.follower, '--follower') : undefined;
  const followerEquity = positiveNumber(values['follower-equity'], '--follower-equity');
  const maxNotionalUsd = positiveNumber(values['max-notional'], '--max-notional');
  const maxPositionUsd = positiveNumber(values['max-position'], '--max-position');
  const maxLeverage = positiveNumber(values['max-leverage'], '--max-leverage');
  const replay = positiveInteger(values.replay, '--replay');
  const duration = positiveInteger(values.duration, '--duration');

  return {
    command: 'mirror',
    leader: leaders[0]!.address,
    leaders,
    ...(configPath !== undefined ? { configPath } : {}),
    ...(follower !== undefined ? { follower } : {}),
    ...(sizing !== undefined ? { sizing } : {}),
    multiplier: multiplier ?? 1,
    ...(fixedUsd !== undefined ? { fixedUsd } : {}),
    ...(followerEquity !== undefined ? { followerEquity } : {}),
    ...(maxNotionalUsd !== undefined ? { maxNotionalUsd } : {}),
    ...(maxPositionUsd !== undefined ? { maxPositionUsd } : {}),
    ...(maxLeverage !== undefined ? { maxLeverage } : {}),
    ...(allow !== undefined ? { allow } : {}),
    ...(deny !== undefined ? { deny } : {}),
    slippageBps,
    ...(maxSlippageBps !== undefined ? { maxSlippageBps } : {}),
    ...(maxDailyLossUsd !== undefined ? { maxDailyLossUsd } : {}),
    sync: values.sync === true,
    ...(replay !== undefined ? { replay } : {}),
    ...(duration !== undefined ? { duration } : {}),
    live: values.live === true,
    testnet,
  };
}
