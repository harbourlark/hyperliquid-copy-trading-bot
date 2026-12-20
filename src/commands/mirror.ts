import type { RestClient, UserFill } from '@siebly/hyperliquid-api';
import type { MirrorOptions } from '../args.js';
import { isSpotCoin, mergePartialFills, splitFill, type FillLeg } from '../fills.js';
import {
  createRestClient,
  createWebsocketClient,
  loadPerpMarkets,
  networkName,
  requirePrivateKey,
  type PerpMarket,
} from '../hyperliquid.js';
import {
  applyFill,
  equityRatio,
  planMirrorOrder,
  type FollowerState,
  type MirrorConfig,
  type MirrorOrder,
  type SizingMode,
} from '../mirror.js';
import { toOrderWire } from '../mirror-order.js';
import { describeOutcome, readOrderOutcomes } from '../orders.js';
import { formatPrice, formatSize } from '../precision.js';
import { formatPriceDisplay, formatTime, formatUsd, renderTable, type Column } from '../table.js';

/** Partial fills of one leader order usually arrive within a few milliseconds. */
const PARTIAL_FILL_WINDOW_MS = 400;

interface Stats {
  leaderFills: number;
  mirrored: number;
  skipped: number;
  rejected: number;
  spotSkipped: number;
}

interface Setup {
  config: MirrorConfig;
  followerAddress?: string;
  markets: Map<string, PerpMarket>;
  state: FollowerState;
  leaderPositions: Map<string, number>;
}

function positionsOf(summary: { assetPositions: Array<{ position: { coin: string; szi: string } }> }): Map<string, number> {
  const positions = new Map<string, number>();
  for (const entry of summary.assetPositions) {
    const size = Number(entry.position.szi);
    if (size !== 0) {
      positions.set(entry.position.coin, size);
    }
  }
  return positions;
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
  if (followerAddress === options.leader) {
    throw new Error('The follower account is the same as the leader wallet. Choose a different follower.');
  }
  if (options.live && !followerAddress) {
    throw new Error('--live needs the follower account. Pass --follower 0x... or set HYPERLIQUID_ACCOUNT_ADDRESS.');
  }

  const [markets, leaderSummary, followerSummary] = await Promise.all([
    loadPerpMarkets(client),
    client.getPerpAccountSummary({ user: options.leader }),
    followerAddress ? client.getPerpAccountSummary({ user: followerAddress }) : Promise.resolve(undefined),
  ]);

  const leaderEquity = Number(leaderSummary.marginSummary.accountValue);
  const followerEquity = followerSummary
    ? Number(followerSummary.marginSummary.accountValue)
    : (options.followerEquity ?? 0);

  let sizing: SizingMode;
  if (options.sizing) {
    sizing = options.sizing;
  } else if (followerAddress || options.followerEquity !== undefined) {
    sizing = 'equity';
  } else {
    sizing = 'multiplier';
  }
  if (sizing === 'equity') {
    if (!(leaderEquity > 0)) {
      throw new Error('The leader account value is zero, so equity sizing is unavailable. Use --sizing multiplier or --sizing fixed.');
    }
    if (!(followerEquity > 0)) {
      throw new Error(
        'Equity sizing needs the follower equity. Pass --follower 0x... (or set HYPERLIQUID_ACCOUNT_ADDRESS), pass --follower-equity <USD> for a dry-run, or choose --sizing multiplier or --sizing fixed.',
      );
    }
  }
  if (options.maxLeverage !== undefined && !(followerEquity > 0)) {
    throw new Error('--max-leverage needs the follower equity. Pass --follower 0x... or --follower-equity <USD>.');
  }

  const marketMap = new Map<string, PerpMarket>();
  const mids = new Map<string, number>();
  for (const market of markets) {
    marketMap.set(market.asset.name, market);
    mids.set(market.asset.name, Number(market.context.midPx ?? market.context.markPx));
  }

  const config: MirrorConfig = {
    sizing,
    multiplier: options.multiplier,
    ...(options.fixedUsd !== undefined ? { fixedUsd: options.fixedUsd } : {}),
    followerEquity,
    leaderEquity,
    ...(options.maxNotionalUsd !== undefined ? { maxNotionalUsd: options.maxNotionalUsd } : {}),
    ...(options.maxPositionUsd !== undefined ? { maxPositionUsd: options.maxPositionUsd } : {}),
    ...(options.maxLeverage !== undefined ? { maxLeverage: options.maxLeverage } : {}),
    ...(options.allow !== undefined ? { allow: options.allow } : {}),
    ...(options.deny !== undefined ? { deny: options.deny } : {}),
    slippageBps: options.slippageBps,
  };

  return {
    config,
    ...(followerAddress !== undefined ? { followerAddress } : {}),
    markets: marketMap,
    state: { positions: followerSummary ? positionsOf(followerSummary) : new Map(), mids },
    leaderPositions: positionsOf(leaderSummary),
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

function printSetup(options: MirrorOptions, setup: Setup): void {
  const { config } = setup;
  console.log('Leader ' + options.leader + ' (' + networkName(options.testnet) + ')');
  console.log(
    'Follower ' + (setup.followerAddress ?? 'none, simulated from a flat start') +
      (setup.followerAddress ? '' : config.followerEquity > 0 ? ', equity ' + formatUsd(config.followerEquity) + ' USD' : ''),
  );
  console.log('Mode: ' + (options.live ? 'LIVE' : 'dry-run'));
  console.log('Sizing: ' + describeSizing(config));
  const guards = [
    config.maxNotionalUsd !== undefined ? 'max ' + formatUsd(config.maxNotionalUsd) + ' USD per trade' : undefined,
    config.maxPositionUsd !== undefined ? 'max ' + formatUsd(config.maxPositionUsd) + ' USD per position' : undefined,
    config.maxLeverage !== undefined ? 'max ' + config.maxLeverage + 'x leverage' : undefined,
    config.allow ? 'allow ' + config.allow.join(', ') : undefined,
    config.deny ? 'deny ' + config.deny.join(', ') : undefined,
    'IOC slippage ' + config.slippageBps + ' bps',
  ].filter((entry): entry is string => entry !== undefined);
  console.log('Guards: ' + guards.join('   '));

  const coins = new Set([...setup.leaderPositions.keys(), ...setup.state.positions.keys()]);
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
          String(setup.leaderPositions.get(coin) ?? 0),
          String(setup.state.positions.get(coin) ?? 0),
        ]),
      ),
    );
  }
  console.log('');
}

class MirrorEngine {
  readonly stats: Stats = { leaderFills: 0, mirrored: 0, skipped: 0, rejected: 0, spotSkipped: 0 };
  private readonly seen = new Set<string>();
  private pending: UserFill[] = [];
  private timer: NodeJS.Timeout | undefined;

  constructor(
    private readonly setup: Setup,
    private readonly live: boolean,
    private readonly client: RestClient,
  ) {}

  markSeen(fill: UserFill): boolean {
    const id = fill.tid + ':' + fill.oid;
    if (this.seen.has(id)) {
      return false;
    }
    this.seen.add(id);
    return true;
  }

  /** Collects partial fills so they can be merged per leader order. */
  buffer(fill: UserFill): void {
    this.pending.push(fill);
  }

  scheduleFlush(flush: () => void): void {
    if (this.timer) {
      clearTimeout(this.timer);
    }
    this.timer = setTimeout(flush, PARTIAL_FILL_WINDOW_MS);
  }

  /** Mirrors buffered fills, merging partial fills of the same leader order. */
  async flush(): Promise<void> {
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = undefined;
    }
    const batch = this.pending;
    this.pending = [];
    for (const fill of mergePartialFills(batch)) {
      const parts = batch.filter((entry) => entry.oid === fill.oid && entry.coin === fill.coin).length;
      await this.onLeaderFill(fill, parts > 1 ? ' (' + parts + ' partial fills merged)' : '');
    }
  }

  async onLeaderFill(fill: UserFill, label = ''): Promise<void> {
    if (isSpotCoin(fill.coin)) {
      this.stats.spotSkipped += 1;
      return;
    }
    this.stats.leaderFills += 1;
    const side = fill.side === 'B' ? 'buy' : 'sell';
    console.log(
      '[' + formatTime(new Date(fill.time)) + '] leader ' + fill.dir + ': ' + side + ' ' + fill.sz + ' ' + fill.coin +
        ' at ' + formatPriceDisplay(fill.px) + ' (' + formatUsd(Number(fill.px) * Number(fill.sz)) + ' USD)' + label,
    );
    for (const leg of splitFill(fill)) {
      await this.onLeg(leg);
    }
  }

  private market(coin: string): PerpMarket | undefined {
    return this.setup.markets.get(coin);
  }

  private async onLeg(leg: FillLeg): Promise<void> {
    const market = this.market(leg.coin);
    if (!market) {
      this.stats.skipped += 1;
      console.log(
        '  skip: ' + leg.coin +
          (leg.coin.includes(':')
            ? ' is a builder deployed perpetual, which this bot leaves out'
            : ' is not a listed perpetual on this network'),
      );
      return;
    }
    const decision = planMirrorOrder(leg, this.setup.config, this.setup.state);
    if (decision.kind === 'skip') {
      this.stats.skipped += 1;
      console.log('  skip ' + leg.action + ': ' + decision.reason);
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
      console.log('  skip ' + leg.action + ': ' + (error instanceof Error ? error.message : String(error)));
      return;
    }
    const roundedNotional = Number(size) * Number(price);
    if (!order.reduceOnly && roundedNotional < 10) {
      this.stats.skipped += 1;
      console.log('  skip open: order of ' + roundedNotional.toFixed(2) + ' USD rounds below the 10 USD minimum order value');
      return;
    }
    const rounded: MirrorOrder = { ...order, size: Number(size), notionalUsd: Number(size) * leg.price };
    const text =
      (order.isBuy ? 'buy ' : 'sell ') + size + ' ' + order.coin + ' IOC at ' + formatPriceDisplay(price) +
      (order.reduceOnly ? ' reduce-only' : '') + ' (' + formatUsd(rounded.notionalUsd) + ' USD)';

    if (!this.live) {
      applyFill(this.setup.state, rounded);
      this.stats.mirrored += 1;
      console.log('  [dry-run] mirror ' + text + '. ' + order.notes.join(', '));
      return;
    }

    try {
      const response = await this.client.submitOrder({
        orders: [toOrderWire(order.coin, { side: order.isBuy ? 'buy' : 'sell', price, size, reduceOnly: order.reduceOnly })],
        grouping: 'na',
      });
      const [outcome] = readOrderOutcomes(response, 1);
      if (outcome && outcome.status === 'filled') {
        applyFill(this.setup.state, rounded, Number(outcome.filledSize ?? size));
        this.stats.mirrored += 1;
        console.log('  mirror ' + text + ': ' + describeOutcome(outcome));
      } else {
        this.stats.rejected += 1;
        console.log('  mirror ' + text + ': ' + (outcome ? describeOutcome(outcome) : 'no status returned'));
      }
    } catch (error) {
      this.stats.rejected += 1;
      console.error('  mirror ' + text + ' failed: ' + (error instanceof Error ? error.message : String(error)));
    }
  }

  /** Aligns follower positions with the leader's current positions, scaled by the sizing settings. */
  async syncPositions(): Promise<void> {
    const { config, state } = this.setup;
    console.log('Syncing follower positions with the leader');
    const coins = new Set([...this.setup.leaderPositions.keys(), ...state.positions.keys()]);
    for (const coin of [...coins].sort()) {
      const mid = state.mids.get(coin);
      const market = this.market(coin);
      if (!market || mid === undefined || !(mid > 0)) {
        continue;
      }
      const leader = this.setup.leaderPositions.get(coin) ?? 0;
      let target: number;
      if (config.sizing === 'equity') {
        target = leader * equityRatio(config) * config.multiplier;
      } else if (config.sizing === 'multiplier') {
        target = leader * config.multiplier;
      } else {
        target = leader === 0 ? 0 : Math.sign(leader) * ((config.fixedUsd ?? 0) / mid);
      }
      if (config.maxPositionUsd !== undefined && Math.abs(target) * mid > config.maxPositionUsd) {
        target = Math.sign(target) * (config.maxPositionUsd / mid);
      }
      const current = state.positions.get(coin) ?? 0;
      const diff = target - current;
      if (Math.abs(diff) * mid < 1e-9) {
        continue;
      }
      const isBuy = diff > 0;
      // Reducing when the order moves the position towards zero without crossing it.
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
        await this.onSyncLeg(leg, Math.abs(diff));
      } else if (current !== 0 && Math.sign(current) !== Math.sign(target) && target !== 0) {
        // Flip: close the current position first, then open the target.
        await this.onSyncLeg({ ...base, isBuy, action: 'close', size: Math.abs(current), closeFraction: 1, leaderStart: current }, Math.abs(current));
        await this.onSyncLeg({ ...leg, size: Math.abs(target) }, Math.abs(target));
      } else {
        await this.onSyncLeg(leg, Math.abs(diff));
      }
    }
    console.log('');
  }

  private async onSyncLeg(leg: FillLeg, size: number): Promise<void> {
    await this.onLeg({ ...leg, size });
  }

  summary(): string {
    const mode = this.live ? 'live' : 'dry-run';
    const lines = [
      '',
      'Summary (' + mode + '): ' + this.stats.leaderFills + ' leader perpetual fills, ' + this.stats.mirrored +
        ' mirror order' + (this.stats.mirrored === 1 ? '' : 's') + ' ' + (this.live ? 'filled' : 'simulated') + ', ' + this.stats.skipped + ' skipped, ' +
        this.stats.rejected + ' rejected' + (this.stats.spotSkipped ? ', ' + this.stats.spotSkipped + ' spot fills ignored' : '') + '.',
    ];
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
    const fills = await client.getUserFills({ user: options.leader });
    const replay = [...fills].sort((a, b) => a.time - b.time).slice(-options.replay);
    console.log('Replaying the last ' + replay.length + ' leader fills in dry-run mode.\n');
    if (options.sync) {
      await engine.syncPositions();
    }
    const fresh = replay.filter((fill) => engine.markSeen(fill));
    for (const fill of mergePartialFills(fresh)) {
      await engine.onLeaderFill(fill, ' [replay]');
    }
    console.log(engine.summary());
    return;
  }

  const ws = createWebsocketClient(options.testnet);
  let queue: Promise<void> = Promise.resolve();
  const enqueue = (task: () => Promise<void>): void => {
    queue = queue.then(task).catch((error: unknown) => {
      console.error('Mirror update failed:', error instanceof Error ? error.message : error);
    });
  };

  let ready = false;
  ws.on('message', (event) => {
    if (event.channel !== 'userFills') {
      return;
    }
    const data = event.data;
    if (data.isSnapshot) {
      // The snapshot lists earlier fills. Mark them as seen so only new fills are mirrored.
      for (const fill of data.fills) {
        engine.markSeen(fill);
      }
      if (!ready) {
        ready = true;
        console.log('Subscribed to the leader userFills feed. Earlier fills in the snapshot are skipped.\n');
        if (options.sync) {
          enqueue(() => engine.syncPositions());
        }
      }
      return;
    }
    for (const fill of data.fills) {
      if (engine.markSeen(fill)) {
        engine.buffer(fill);
      }
    }
    engine.scheduleFlush(() => enqueue(() => engine.flush()));
  });
  ws.on('exception', (event) => {
    console.error('WebSocket notice:', JSON.stringify(event.event ?? event));
  });

  await ws.subscribe({ type: 'userFills', user: options.leader });
  console.log('Watching leader fills on ' + networkName(options.testnet) + '. Press Ctrl+C to stop.\n');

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

