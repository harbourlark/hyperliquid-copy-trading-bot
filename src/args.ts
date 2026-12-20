/**
 * Small argument parser built on Node.js built-ins only.
 */
import { parseArgs } from 'node:util';
import type { SizingMode } from './mirror.js';

export interface InspectOptions {
  command: 'inspect';
  leader: string;
  fills: number;
  testnet: boolean;
  json: boolean;
}

export interface MirrorOptions {
  command: 'mirror';
  leader: string;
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

export type ParsedArgs = InspectOptions | MirrorOptions | StatusOptions | HelpResult;

export const USAGE = [
  'hyperliquid-copy-trading-bot: copy trading bot for Hyperliquid perpetuals',
  '',
  'Usage:',
  '  hl-copy inspect --leader <0x...> [--fills <N>] [--json] [--testnet]',
  '  hl-copy mirror  --leader <0x...> [--sizing equity|multiplier|fixed] [--multiplier <X>] [--fixed-usd <USD>]',
  '                  [--follower <0x...>] [--follower-equity <USD>] [--max-notional <USD>] [--max-position <USD>]',
  '                  [--max-leverage <X>] [--allow <COINS>] [--deny <COINS>] [--slippage-bps <BPS>] [--sync]',
  '                  [--replay <N>] [--duration <SECONDS>] [--live] [--testnet]',
  '  hl-copy status  [--address <0x...>] [--json] [--testnet]',
  '',
  'Commands:',
  '  inspect   Show a leader wallet\'s equity, open perpetual positions and recent fills.',
  '  mirror    Follow a leader wallet\'s userFills WebSocket feed and mirror its trades.',
  '            Dry-run by default: mirror orders are logged, never submitted. Add --live to trade.',
  '  status    Show the follower account\'s equity, positions and open orders.',
  '',
  'Environment:',
  '  HYPERLIQUID_PRIVATE_KEY      API wallet private key, required with --live.',
  '  HYPERLIQUID_ACCOUNT_ADDRESS  Main account address the API wallet trades for.',
].join('\n');

const OPTIONS = {
  leader: { type: 'string' },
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
  'slippage-bps': { type: 'string' },
  sync: { type: 'boolean' },
  replay: { type: 'string' },
  duration: { type: 'string' },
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

export function parseCliArgs(argv: string[]): ParsedArgs {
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
  if (first !== 'inspect' && first !== 'mirror' && first !== 'status') {
    throw new Error('Unknown command "' + first + '". Use inspect, mirror or status.');
  }
  if (positionals.length > 1) {
    throw new Error('Unexpected argument "' + positionals[1] + '"');
  }
  const testnet = values.testnet === true;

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
    throw new Error('--json is available for inspect and status');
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
  if (values.allow !== undefined && values.deny !== undefined) {
    throw new Error('Use either --allow or --deny, not both');
  }
  const slippageBps = values['slippage-bps'] === undefined ? 50 : nonNegativeNumber(values['slippage-bps'], '--slippage-bps');
  if (slippageBps > 1000) {
    throw new Error('--slippage-bps must be 1000 or less');
  }
  const allow = coinList(values.allow, '--allow');
  const deny = coinList(values.deny, '--deny');
  const follower = values.follower !== undefined ? parseAddress(values.follower, '--follower') : undefined;
  const followerEquity = positiveNumber(values['follower-equity'], '--follower-equity');
  const maxNotionalUsd = positiveNumber(values['max-notional'], '--max-notional');
  const maxPositionUsd = positiveNumber(values['max-position'], '--max-position');
  const maxLeverage = positiveNumber(values['max-leverage'], '--max-leverage');
  const replay = positiveInteger(values.replay, '--replay');
  const duration = positiveInteger(values.duration, '--duration');

  return {
    command: 'mirror',
    leader: parseAddress(values.leader, '--leader'),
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
    sync: values.sync === true,
    ...(replay !== undefined ? { replay } : {}),
    ...(duration !== undefined ? { duration } : {}),
    live: values.live === true,
    testnet,
  };
}
