import type { RestClient, UserFill } from '@siebly/hyperliquid-api';
import type { MirrorOptions } from '../args.js';
import { isSpotCoin, mergePartialFills, splitFill, type FillLeg } from '../fills.js';
import { describeError } from '../errors.js';
import {
  createRestClient,
  createWebsocketClient,
  loadAccountAcrossDexs,
  loadMarketUniverse,
  networkName,
  requirePrivateKey,
  type Hip3Dex,
  type PerpMarket,
} from '../hyperliquid.js';
import {
  applyFillWithPnl,
  coinAllowed,
  equityRatio,
  planMirrorOrder,
  type FollowerState,
  type MirrorConfig,
  type MirrorOrder,
} from '../mirror.js';
import { toOrderWire } from '../mirror-order.js';
import { describeOutcome, readOrderOutcomes } from '../orders.js';
import { formatPrice, formatSize } from '../precision.js';
import { resolveCoinFilters } from '../symbols.js';
import { DailyLossCircuitBreaker } from '../risk.js';
import { formatPriceDisplay, formatTime, formatUsd, renderTable, type Column } from '../table.js';
import {
  resolveWalletMirrorConfig,
  walletDisplay,
  walletTag,
  type GlobalMirrorDefaults,
  type WalletSpec,
} from '../wallets.js';

/** Partial fills of one leader order usually arrive within a few milliseconds. */
const PARTIAL_FILL_WINDOW_MS = 400;

interface Stats {
  leaderFills: number;
  mirrored: number;
  skipped: number;
  rejected: number;
  spotSkipped: number;
}

interface LeaderContext {
  wallet: WalletSpec;
  tag: string;
  config: MirrorConfig;
  leaderPositions: Map<string, number>;
  stats: Stats;
}

interface Setup {
  leaders: LeaderContext[];
  leadersByAddress: Map<string, LeaderContext>;
  defaults: GlobalMirrorDefaults;
  maxDailyLossUsd?: number;
  followerAddress?: string;
  markets: Map<string, PerpMarket>;
  hip3Dexs: Hip3Dex[];
  marketCounts: { defaultCount: number; hip3Count: number };
  state: FollowerState;
}

interface BufferedFill {
  leader: LeaderContext;
  fill: UserFill;
}

function emptyStats(): Stats {
  return { leaderFills: 0, mirrored: 0, skipped: 0, rejected: 0, spotSkipped: 0 };
}

type PositionEntry = { position: { coin: string; szi: string; entryPx?: string | null } };

function positionsOf(entries: PositionEntry[]): Map<string, number> {
  const positions = new Map<string, number>();
  for (const entry of entries) {
    const size = Number(entry.position.szi);
    if (size !== 0) {
      positions.set(entry.position.coin, size);
    }
  }
  return positions;
}

function entryPricesOf(entries: PositionEntry[]): Map<string, number> {
  const result = new Map<string, number>();
  for (const item of entries) {
    const size = Number(item.position.szi);
    const entryPx = Number(item.position.entryPx);
    if (size !== 0 && Number.isFinite(entryPx) && entryPx > 0) {
      result.set(item.position.coin, entryPx);
    }
  }
  return result;
}

function resolveFollower(options: MirrorOptions): string | undefined {
  const fromEnv = process.env.HYPERLIQUID_ACCOUNT_ADDRESS?.trim();
  const address = options.follower ?? (fromEnv ? fromEnv.toLowerCase() : undefined);
  if (address !== undefined && !/^0x[0-9a-fA-F]{40}$/.test(address)) {
    throw new Error('HYPERLIQUID_ACCOUNT_ADDRESS must be a 42 character hex address starting with 0x');
  }
  return address?.toLowerCase();
}

async function prepare(options: MirrorOptions, client: RestClient): Promise<Setup> {
  if (options.live) {
    requirePrivateKey();
  }
  const followerAddress = resolveFollower(options);
  for (const wallet of options.leaders) {
    if (followerAddress === wallet.address) {
      throw new Error(
        'The follower account is the same as leader wallet ' + walletDisplay(wallet) + '. Choose a different follower.',
      );
    }
  }
  if (options.live && !followerAddress) {
    throw new Error('--live needs the follower account. Pass --follower 0x... or set HYPERLIQUID_ACCOUNT_ADDRESS.');
  }

  const universe = await loadMarketUniverse(client);
  const [followerAccount, ...leaderAccounts] = await Promise.all([
    followerAddress ? loadAccountAcrossDexs(client, followerAddress, universe.hip3Dexs) : Promise.resolve(undefined),
    ...options.leaders.map((wallet) => loadAccountAcrossDexs(client, wallet.address, universe.hip3Dexs)),
  ]);
  const markets = universe.markets;
  const followerSummary = followerAccount?.summary;

  // Rewrite coin filters to canonical names, so KPEPE or XYZ:NVDA match kPEPE and xyz:NVDA fills.
  const canonicalLeaders: WalletSpec[] = [];
  for (const wallet of options.leaders) {
    const label = 'Coin filter for ' + walletDisplay(wallet);
    const allow = await resolveCoinFilters(client, wallet.allow, label);
    const deny = await resolveCoinFilters(client, wallet.deny, label);
    canonicalLeaders.push({
      ...wallet,
      ...(allow !== undefined ? { allow } : {}),
      ...(deny !== undefined ? { deny } : {}),
    });
  }
  const globalAllow = await resolveCoinFilters(client, options.allow, 'Coin filter');
  const globalDeny = await resolveCoinFilters(client, options.deny, 'Coin filter');

  const followerEquity = followerSummary
    ? Number(followerSummary.marginSummary.accountValue)
    : (options.followerEquity ?? 0);

  if (options.maxLeverage !== undefined && !(followerEquity > 0)) {
    throw new Error('--max-leverage needs the follower equity. Pass --follower 0x... or --follower-equity <USD>.');
  }

  const defaults: GlobalMirrorDefaults = {
    ...(options.sizing !== undefined ? { sizing: options.sizing } : {}),
    multiplier: options.multiplier,
    ...(options.fixedUsd !== undefined ? { fixedUsd: options.fixedUsd } : {}),
    followerEquity,
    hasFollowerEquity: Boolean(followerAddress) || options.followerEquity !== undefined,
    ...(options.maxNotionalUsd !== undefined ? { maxNotionalUsd: options.maxNotionalUsd } : {}),
    ...(options.maxPositionUsd !== undefined ? { maxPositionUsd: options.maxPositionUsd } : {}),
    ...(options.maxLeverage !== undefined ? { maxLeverage: options.maxLeverage } : {}),
    ...(globalAllow !== undefined ? { allow: globalAllow } : {}),
    ...(globalDeny !== undefined ? { deny: globalDeny } : {}),
    slippageBps: options.slippageBps,
    ...(options.maxSlippageBps !== undefined ? { maxSlippageBps: options.maxSlippageBps } : {}),
  };

  const leaders: LeaderContext[] = [];
  const leadersByAddress = new Map<string, LeaderContext>();
  for (let i = 0; i < canonicalLeaders.length; i += 1) {
    const wallet = canonicalLeaders[i]!;
    const account = leaderAccounts[i]!;
    const leaderEquity = Number(account.summary.marginSummary.accountValue);
    const config = resolveWalletMirrorConfig(defaults, wallet, leaderEquity);
    const ctx: LeaderContext = {
      wallet,
      tag: walletTag(wallet),
      config,
      leaderPositions: positionsOf(account.positions),
      stats: emptyStats(),
    };
    leaders.push(ctx);
    leadersByAddress.set(wallet.address, ctx);
  }

  const marketMap = new Map<string, PerpMarket>();
  const mids = new Map<string, number>();
  for (const market of markets) {
    marketMap.set(market.asset.name, market);
    mids.set(market.asset.name, Number(market.context.midPx ?? market.context.markPx));
  }

  return {
    leaders,
    leadersByAddress,
    defaults,
    ...(options.maxDailyLossUsd !== undefined ? { maxDailyLossUsd: options.maxDailyLossUsd } : {}),
    ...(followerAddress !== undefined ? { followerAddress } : {}),
    markets: marketMap,
    hip3Dexs: universe.hip3Dexs,
    marketCounts: { defaultCount: universe.defaultCount, hip3Count: universe.hip3Count },
    state: {
      positions: followerAccount ? positionsOf(followerAccount.positions) : new Map(),
      mids,
      entryPrices: followerAccount ? entryPricesOf(followerAccount.positions) : new Map(),
    },
  };
}

function describeSizing(config: MirrorConfig): string {
  switch (config.sizing) {
    case 'equity':
      return (
        'equity ratio ' + equityRatio(config).toFixed(4) + ' (follower ' + formatUsd(config.followerEquity) +
        ' USD / leader ' + formatUsd(config.leaderEquity) + ' USD) x multiplier ' + config.multiplier
      );
    case 'multiplier':
      return 'multiplier ' + config.multiplier + ' x leader fill size';
    case 'fixed':
      return 'fixed ' + formatUsd(config.fixedUsd ?? 0) + ' USD per opening order';
  }
}

function describeFilters(config: Pick<MirrorConfig, 'allow' | 'deny'>): string {
  const parts: string[] = [];
  if (config.allow) {
    parts.push('allow ' + config.allow.join(', '));
  }
  if (config.deny) {
    parts.push('exclude ' + config.deny.join(', '));
  }
  return parts.length > 0 ? parts.join('; ') : 'all perps';
}

function printSetup(options: MirrorOptions, setup: Setup): void {
  const multi = setup.leaders.length > 1;
  if (!multi) {
    const only = setup.leaders[0]!;
    console.log('Leader ' + walletDisplay(only.wallet) + ' (' + networkName(options.testnet) + ')');
  } else {
    console.log(
      'Leaders (' + setup.leaders.length + ' public wallets on ' + networkName(options.testnet) +
        (options.configPath ? ', from ' + options.configPath : '') + ')',
    );
  }
  console.log(
    'Follower ' + (setup.followerAddress ?? 'none, simulated from a flat start') +
      (setup.followerAddress ? '' : setup.defaults.followerEquity > 0 ? ', equity ' + formatUsd(setup.defaults.followerEquity) + ' USD' : ''),
  );
  console.log('Mode: ' + (options.live ? 'LIVE' : 'dry-run'));
  console.log(
    'Markets: ' + setup.marketCounts.defaultCount + ' default perpetuals and ' + setup.marketCounts.hip3Count +
      ' HIP-3 perpetuals across ' + setup.hip3Dexs.length + ' builder DEXs',
  );
  if (!multi) {
    console.log('Sizing: ' + describeSizing(setup.leaders[0]!.config));
  }
  const guards = [
    setup.defaults.maxNotionalUsd !== undefined ? 'max ' + formatUsd(setup.defaults.maxNotionalUsd) + ' USD per trade' : undefined,
    setup.defaults.maxPositionUsd !== undefined ? 'max ' + formatUsd(setup.defaults.maxPositionUsd) + ' USD per position' : undefined,
    setup.defaults.maxLeverage !== undefined ? 'max ' + setup.defaults.maxLeverage + 'x leverage' : undefined,
    !multi && setup.leaders[0]!.config.allow ? 'allow ' + setup.leaders[0]!.config.allow.join(', ') : undefined,
    !multi && setup.leaders[0]!.config.deny ? 'exclude ' + setup.leaders[0]!.config.deny.join(', ') : undefined,
    setup.defaults.maxSlippageBps !== undefined ? 'max slippage guard ' + setup.defaults.maxSlippageBps + ' bps' : undefined,
    setup.maxDailyLossUsd !== undefined ? 'max daily loss ' + formatUsd(setup.maxDailyLossUsd) + ' USD (UTC)' : undefined,
    'IOC slippage ' + setup.defaults.slippageBps + ' bps',
  ].filter((entry): entry is string => entry !== undefined);
  console.log('Guards: ' + guards.join('   '));

  if (multi) {
    const columns: Column[] = [
      { header: 'Tag' },
      { header: 'Public address' },
      { header: 'Equity (USD)', align: 'right' },
      { header: 'Sizing' },
      { header: 'Coins' },
      { header: 'Open pos', align: 'right' },
    ];
    console.log('');
    console.log(
      renderTable(
        columns,
        setup.leaders.map((ctx) => [
          ctx.tag,
          ctx.wallet.address,
          formatUsd(ctx.config.leaderEquity),
          ctx.config.sizing === 'fixed'
            ? 'fixed ' + formatUsd(ctx.config.fixedUsd ?? 0) + ' USD'
            : ctx.config.sizing === 'equity'
              ? 'equity ' + equityRatio(ctx.config).toFixed(4) + ' x ' + ctx.config.multiplier
              : 'multiplier ' + ctx.config.multiplier + 'x',
          describeFilters(ctx.config),
          String(ctx.leaderPositions.size),
        ]),
      ),
    );
  } else {
    const only = setup.leaders[0]!;
    const coins = new Set([...only.leaderPositions.keys(), ...setup.state.positions.keys()]);
    console.log('\nLeader and follower positions at start');
    if (coins.size === 0) {
      console.log('  none');
    } else {
      const columns: Column[] = [
        { header: 'Coin' },
        { header: 'Leader size', align: 'right' },
        { header: 'Follower size', align: 'right' },
      ];
      console.log(
        renderTable(
          columns,
          [...coins].sort().map((coin) => [
            coin,
            String(only.leaderPositions.get(coin) ?? 0),
            String(setup.state.positions.get(coin) ?? 0),
          ]),
        ),
      );
    }
  }
  console.log('');
}

class MirrorEngine {
  readonly stats: Stats = emptyStats();
  readonly dailyLossBreaker: DailyLossCircuitBreaker;
  private readonly seen = new Set<string>();
  private pending: BufferedFill[] = [];
  private timer: NodeJS.Timeout | undefined;

  constructor(
    private readonly setup: Setup,
    private readonly live: boolean,
    private readonly client: RestClient,
  ) {
    this.dailyLossBreaker = new DailyLossCircuitBreaker(setup.maxDailyLossUsd);
  }

  markSeen(leader: LeaderContext, fill: UserFill): boolean {
    const id = leader.wallet.address + ':' + fill.tid + ':' + fill.oid;
    if (this.seen.has(id)) {
      return false;
    }
    this.seen.add(id);
    return true;
  }

  /** Collects partial fills so they can be merged per leader wallet and order. */
  buffer(leader: LeaderContext, fill: UserFill): void {
    this.pending.push({ leader, fill });
  }

  scheduleFlush(flush: () => void): void {
    if (this.timer) {
      clearTimeout(this.timer);
    }
    this.timer = setTimeout(flush, PARTIAL_FILL_WINDOW_MS);
  }

  /** Mirrors buffered fills, merging partial fills of the same leader order per wallet. */
  async flush(): Promise<void> {
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = undefined;
    }
    const batch = this.pending;
    this.pending = [];
    const byLeader = new Map<string, { leader: LeaderContext; fills: UserFill[] }>();
    for (const item of batch) {
      let group = byLeader.get(item.leader.wallet.address);
      if (!group) {
        group = { leader: item.leader, fills: [] };
        byLeader.set(item.leader.wallet.address, group);
      }
      group.fills.push(item.fill);
    }
    const mergedEntries: Array<{ leader: LeaderContext; fill: UserFill; parts: number }> = [];
    for (const group of byLeader.values()) {
      for (const fill of mergePartialFills(group.fills)) {
        const parts = group.fills.filter((entry) => entry.oid === fill.oid && entry.coin === fill.coin).length;
        mergedEntries.push({ leader: group.leader, fill, parts });
      }
    }
    mergedEntries.sort((a, b) => a.fill.time - b.fill.time);
    for (const entry of mergedEntries) {
      await this.onLeaderFill(
        entry.leader,
        entry.fill,
        entry.parts > 1 ? ' (' + entry.parts + ' partial fills merged)' : '',
      );
    }
  }

  private leaderPrefix(leader: LeaderContext): string {
    return '[' + leader.tag + ']';
  }

  async onLeaderFill(leader: LeaderContext, fill: UserFill, label = ''): Promise<void> {
    if (isSpotCoin(fill.coin)) {
      this.stats.spotSkipped += 1;
      leader.stats.spotSkipped += 1;
      return;
    }
    this.stats.leaderFills += 1;
    leader.stats.leaderFills += 1;
    const side = fill.side === 'B' ? 'buy' : 'sell';
    const prefix = this.leaderPrefix(leader);
    console.log(
      '[' + formatTime(new Date(fill.time)) + '] ' + prefix + ' ' + fill.dir + ': ' + side + ' ' + fill.sz + ' ' + fill.coin +
        ' at ' + formatPriceDisplay(fill.px) + ' (' + formatUsd(Number(fill.px) * Number(fill.sz)) + ' USD)' + label,
    );
    for (const leg of splitFill(fill)) {
      await this.onLeg(leg, leader.config, leader);
    }
  }

  private market(coin: string): PerpMarket | undefined {
    return this.setup.markets.get(coin);
  }

  private recordFillPnl(realisedPnlUsd: number, nowMs: number, tag: string): void {
    if (realisedPnlUsd === 0) {
      return;
    }
    const result = this.dailyLossBreaker.recordRealisedPnl(realisedPnlUsd, nowMs);
    if (result.trippedNow && this.setup.maxDailyLossUsd !== undefined) {
      console.log(
        '  ' + tag + 'circuit breaker tripped: daily realised PnL ' + result.realisedPnlUsd.toFixed(2) +
          ' USD breached -' + this.setup.maxDailyLossUsd.toFixed(2) +
          ' USD limit. New mirror entries paused until 00:00 UTC (reduce-only closes remain active).',
      );
    }
  }

  private async onLeg(leg: FillLeg, config: MirrorConfig, leader?: LeaderContext): Promise<void> {
    const tag = leader ? '[' + leader.tag + '] ' : '';
    const nowMs = leg.time > 0 ? leg.time : Date.now();
    const market = this.market(leg.coin);
    if (!market) {
      this.stats.skipped += 1;
      if (leader) leader.stats.skipped += 1;
      console.log(
        '  ' + tag + 'skip: ' + leg.coin +
          (leg.coin.includes(':')
            ? ' is not an active HIP-3 perpetual on this network (delisted or unknown builder market)'
            : ' is not a listed perpetual on this network'),
      );
      return;
    }
    if (leg.action === 'open') {
      const breaker = this.dailyLossBreaker.canOpenNewEntry(nowMs);
      if (!breaker.allowed) {
        this.stats.skipped += 1;
        if (leader) leader.stats.skipped += 1;
        console.log('  ' + tag + 'skip open: ' + breaker.reason);
        return;
      }
    }
    const decision = planMirrorOrder(leg, config, this.setup.state);
    if (decision.kind === 'skip') {
      this.stats.skipped += 1;
      if (leader) leader.stats.skipped += 1;
      console.log('  ' + tag + 'skip ' + leg.action + ': ' + decision.reason);
      return;
    }
    const order = decision.order;
    const szDecimals = market.asset.szDecimals;
    let size: string;
    let price: string;
    try {
      size = formatSize(order.size, szDecimals);
      price = formatPrice(order.price, szDecimals, order.isBuy ? 'up' : 'down');
    } catch (error) {
      this.stats.skipped += 1;
      if (leader) leader.stats.skipped += 1;
      console.log('  ' + tag + 'skip ' + leg.action + ': ' + (error instanceof Error ? error.message : String(error)));
      return;
    }
    const roundedNotional = Number(size) * Number(price);
    if (!order.reduceOnly && roundedNotional < 10) {
      this.stats.skipped += 1;
      if (leader) leader.stats.skipped += 1;
      console.log('  ' + tag + 'skip open: order of ' + roundedNotional.toFixed(2) + ' USD rounds below the 10 USD minimum order value');
      return;
    }
    const rounded: MirrorOrder = { ...order, size: Number(size), notionalUsd: Number(size) * leg.price };
    const text =
      (order.isBuy ? 'buy ' : 'sell ') + size + ' ' + order.coin + ' IOC at ' + formatPriceDisplay(price) +
      (order.reduceOnly ? ' reduce-only' : '') + ' (' + formatUsd(rounded.notionalUsd) + ' USD)';

    if (!this.live) {
      const simFillPrice = leg.price > 0 ? leg.price : (this.setup.state.mids.get(order.coin) ?? Number(price));
      const { realisedPnlUsd } = applyFillWithPnl(this.setup.state, rounded, simFillPrice);
      this.stats.mirrored += 1;
      if (leader) leader.stats.mirrored += 1;
      console.log('  ' + tag + '[dry-run] mirror ' + text + '. ' + order.notes.join(', '));
      this.recordFillPnl(realisedPnlUsd, nowMs, tag);
      return;
    }

    try {
      const response = await this.client.submitOrder({
        orders: [toOrderWire(order.coin, { side: order.isBuy ? 'buy' : 'sell', price, size, reduceOnly: order.reduceOnly })],
        grouping: 'na',
      });
      const [outcome] = readOrderOutcomes(response, 1);
      if (outcome && outcome.status === 'filled') {
        const filledSize = Number(outcome.filledSize ?? size);
        const execPrice = Number(outcome.averagePrice ?? price);
        const { realisedPnlUsd } = applyFillWithPnl(this.setup.state, rounded, execPrice, filledSize);
        this.stats.mirrored += 1;
        if (leader) leader.stats.mirrored += 1;
        console.log('  ' + tag + 'mirror ' + text + ': ' + describeOutcome(outcome));
        this.recordFillPnl(realisedPnlUsd, nowMs, tag);
      } else {
        this.stats.rejected += 1;
        if (leader) leader.stats.rejected += 1;
        console.log('  ' + tag + 'mirror ' + text + ': ' + (outcome ? describeOutcome(outcome) : 'no status returned'));
      }
    } catch (error) {
      this.stats.rejected += 1;
      if (leader) leader.stats.rejected += 1;
      console.error('  ' + tag + 'mirror ' + text + ' failed: ' + describeError(error));
    }
  }

  /** Aligns follower positions with the combined target positions of all tracked leaders. */
  async syncPositions(): Promise<void> {
    const { state, defaults, leaders } = this.setup;
    console.log(
      leaders.length === 1
        ? 'Syncing follower positions with ' + leaders[0]!.tag
        : 'Syncing follower positions across ' + leaders.length + ' leader wallets',
    );
    const coins = new Set<string>(state.positions.keys());
    for (const ctx of leaders) {
      for (const coin of ctx.leaderPositions.keys()) {
        coins.add(coin);
      }
    }
    const syncConfig: MirrorConfig = {
      sizing: 'multiplier',
      multiplier: 1,
      followerEquity: defaults.followerEquity,
      leaderEquity: 1,
      ...(defaults.maxNotionalUsd !== undefined ? { maxNotionalUsd: defaults.maxNotionalUsd } : {}),
      ...(defaults.maxPositionUsd !== undefined ? { maxPositionUsd: defaults.maxPositionUsd } : {}),
      ...(defaults.maxLeverage !== undefined ? { maxLeverage: defaults.maxLeverage } : {}),
      slippageBps: defaults.slippageBps,
    };

    for (const coin of [...coins].sort()) {
      const mid = state.mids.get(coin);
      const market = this.market(coin);
      if (!market || mid === undefined || !(mid > 0)) {
        continue;
      }
      let target = 0;
      for (const ctx of leaders) {
        if (!coinAllowed(coin, ctx.config)) {
          continue;
        }
        const leaderPos = ctx.leaderPositions.get(coin) ?? 0;
        if (leaderPos === 0) {
          continue;
        }
        if (ctx.config.sizing === 'equity') {
          target += leaderPos * equityRatio(ctx.config) * ctx.config.multiplier;
        } else if (ctx.config.sizing === 'multiplier') {
          target += leaderPos * ctx.config.multiplier;
        } else {
          target += Math.sign(leaderPos) * ((ctx.config.fixedUsd ?? 0) / mid);
        }
      }
      if (defaults.maxPositionUsd !== undefined && Math.abs(target) * mid > defaults.maxPositionUsd) {
        target = Math.sign(target) * (defaults.maxPositionUsd / mid);
      }
      const current = state.positions.get(coin) ?? 0;
      const diff = target - current;
      if (Math.abs(diff) * mid < 1e-9) {
        continue;
      }
      const isBuy = diff > 0;
      const reducing = current !== 0 && Math.sign(diff) !== Math.sign(current) && Math.abs(diff) <= Math.abs(current) + 1e-12;
      const base = {
        coin,
        isBuy,
        leaderStart: reducing ? current : 0,
        leaderEnd: 0,
        price: mid,
        time: Date.now(),
        tid: 0,
        oid: 0,
        dir: 'sync',
      };
      const leg: FillLeg = reducing
        ? { ...base, action: 'close', size: Math.abs(diff), closeFraction: Math.abs(diff) / Math.abs(current) }
        : { ...base, action: 'open', size: Math.abs(diff) };
      if (reducing) {
        await this.onLeg(leg, syncConfig);
      } else if (current !== 0 && Math.sign(current) !== Math.sign(target) && target !== 0) {
        await this.onLeg(
          { ...base, isBuy, action: 'close', size: Math.abs(current), closeFraction: 1, leaderStart: current },
          syncConfig,
        );
        await this.onLeg({ ...leg, size: Math.abs(target) }, syncConfig);
      } else {
        await this.onLeg(leg, syncConfig);
      }
    }
    console.log('');
  }

  summary(): string {
    const mode = this.live ? 'live' : 'dry-run';
    const walletCount = this.setup.leaders.length;
    const lines = [
      '',
      'Summary (' + mode + ', ' + walletCount + ' leader wallet' + (walletCount === 1 ? '' : 's') + '): ' +
        this.stats.leaderFills + ' leader perpetual fills, ' + this.stats.mirrored +
        ' mirror order' + (this.stats.mirrored === 1 ? '' : 's') + ' ' + (this.live ? 'filled' : 'simulated') + ', ' +
        this.stats.skipped + ' skipped, ' + this.stats.rejected + ' rejected' +
        (this.stats.spotSkipped ? ', ' + this.stats.spotSkipped + ' spot fills ignored' : '') + '.',
    ];
    if (walletCount > 1) {
      for (const ctx of this.setup.leaders) {
        lines.push(
          '  [' + ctx.tag + '] ' + ctx.stats.leaderFills + ' fills, ' + ctx.stats.mirrored + ' mirrored, ' +
            ctx.stats.skipped + ' skipped, ' + ctx.stats.rejected + ' rejected',
        );
      }
    }
    if (this.setup.maxDailyLossUsd !== undefined) {
      const snap = this.dailyLossBreaker.snapshot();
      lines.push(
        'Daily realised PnL (' + snap.dayKey + ' UTC): ' + formatUsd(snap.realisedPnlUsd) + ' USD' +
          ' (limit -' + formatUsd(this.setup.maxDailyLossUsd) + ' USD, breaker ' + (snap.tripped ? 'TRIPPED' : 'armed') + ')',
      );
    }
    const positions = [...this.setup.state.positions.entries()];
    lines.push(
      'Follower positions at end: ' +
        (positions.length === 0 ? 'none' : positions.map(([coin, size]) => coin + ' ' + Number(size.toFixed(6))).join(', ')),
    );
    if (!this.live) {
      lines.push('Dry-run: no orders were submitted. Add --live to place mirror orders.');
    }
    return lines.join('\n');
  }
}

export async function runMirror(options: MirrorOptions): Promise<void> {
  const client = createRestClient(options.testnet, options.live);
  const setup = await prepare(options, client);
  printSetup(options, setup);
  const engine = new MirrorEngine(setup, options.live, client);

  if (options.replay !== undefined) {
    if (options.live) {
      throw new Error('--replay only runs in dry-run mode');
    }
    const perLeaderFills = await Promise.all(
      setup.leaders.map(async (leader) => {
        const fills = await client.getUserFills({ user: leader.wallet.address });
        const recent = [...fills].sort((a, b) => a.time - b.time).slice(-options.replay!);
        return { leader, recent };
      }),
    );
    const totalRaw = perLeaderFills.reduce((sum, entry) => sum + entry.recent.length, 0);
    console.log(
      'Replaying ' + totalRaw + ' recent fills across ' + setup.leaders.length + ' leader wallet' +
        (setup.leaders.length === 1 ? '' : 's') + ' in dry-run mode.\n',
    );
    if (options.sync) {
      await engine.syncPositions();
    }
    const timeline: Array<{ leader: LeaderContext; fill: UserFill }> = [];
    for (const { leader, recent } of perLeaderFills) {
      const fresh = recent.filter((fill) => engine.markSeen(leader, fill));
      for (const fill of mergePartialFills(fresh)) {
        timeline.push({ leader, fill });
      }
    }
    timeline.sort((a, b) => a.fill.time - b.fill.time);
    for (const entry of timeline) {
      await engine.onLeaderFill(entry.leader, entry.fill, ' [replay]');
    }
    console.log(engine.summary());
    return;
  }

  const ws = createWebsocketClient(options.testnet);
  let queue: Promise<void> = Promise.resolve();
  const enqueue = (task: () => Promise<void>): void => {
    queue = queue.then(task).catch((error: unknown) => {
      console.error('Mirror update failed:', describeError(error));
    });
  };

  const snapshotsSeen = new Set<string>();
  let synced = false;
  ws.on('message', (event) => {
    if (event.channel === 'allMids') {
      for (const [coin, rawPrice] of Object.entries(event.data.mids)) {
        const mid = Number(rawPrice);
        if (Number.isFinite(mid) && mid > 0) {
          setup.state.mids.set(coin, mid);
        }
      }
      return;
    }
    if (event.channel !== 'userFills') {
      return;
    }
    const data = event.data;
    const leader = setup.leadersByAddress.get(data.user.toLowerCase());
    if (!leader) {
      return;
    }
    if (data.isSnapshot) {
      // Each leader's initial snapshot lists earlier fills. Mark them as seen so only new fills are mirrored.
      for (const fill of data.fills) {
        engine.markSeen(leader, fill);
      }
      if (!snapshotsSeen.has(leader.wallet.address)) {
        snapshotsSeen.add(leader.wallet.address);
        console.log(
          'Subscribed to [' + leader.tag + '] userFills feed (' + snapshotsSeen.size + '/' + setup.leaders.length +
            '). Earlier fills in the snapshot are skipped.',
        );
        if (snapshotsSeen.size === setup.leaders.length) {
          console.log('');
          if (options.sync && !synced) {
            synced = true;
            enqueue(() => engine.syncPositions());
          }
        }
      }
      return;
    }
    let buffered = false;
    for (const fill of data.fills) {
      if (engine.markSeen(leader, fill)) {
        engine.buffer(leader, fill);
        buffered = true;
      }
    }
    if (buffered) {
      engine.scheduleFlush(() => enqueue(() => engine.flush()));
    }
  });
  ws.on('exception', (event) => {
    console.error('WebSocket notice:', JSON.stringify(event.event ?? event));
  });

  await Promise.all([
    ws.subscribe({ type: 'allMids' }),
    // The default allMids feed leaves out HIP-3 mids, which the slippage guard and exposure checks need.
    ...setup.hip3Dexs.map((dex) => ws.subscribe({ type: 'allMids', dex: dex.name })),

    ...setup.leaders.map((leader) => ws.subscribe({ type: 'userFills', user: leader.wallet.address })),
  ]);
  console.log(
    'Watching ' + setup.leaders.length + ' public leader wallet' + (setup.leaders.length === 1 ? '' : 's') +
      ' on ' + networkName(options.testnet) + '. Press Ctrl+C to stop.\n',
  );

  await new Promise<void>((resolve) => {
    let stopping = false;
    const stop = (): void => {
      if (!stopping) {
        stopping = true;
        console.log('\nStopping the mirror...');
        resolve();
      }
    };
    if (options.duration !== undefined) {
      setTimeout(stop, options.duration * 1000);
    }
    process.once('SIGINT', stop);
    process.once('SIGTERM', stop);
  });
  await engine.flush();
  await queue;
  ws.close();
  console.log(engine.summary());
}
