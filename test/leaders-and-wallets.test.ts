import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { parseCliArgs } from '../src/args.js';
import {
  filterAndSortLeaders,
  parseLeaderboardRows,
  parseVaultRows,
  statsUrl,
} from '../src/leaders.js';
import {
  parseLeaderList,
  parseWalletConfigJson,
  resolveWalletMirrorConfig,
  shortAddress,
  walletTag,
  type GlobalMirrorDefaults,
} from '../src/wallets.js';

const ADDR_A = '0x' + 'a'.repeat(40);
const ADDR_B = '0x' + 'b'.repeat(40);
const ADDR_C = '0x' + 'c'.repeat(40);

describe('leaders discovery', () => {
  it('parses leaderboard rows for the requested window', () => {
    const raw = {
      leaderboardRows: [
        {
          ethAddress: ADDR_A.toUpperCase().replace('0X', '0x'),
          accountValue: '1500000.5',
          displayName: 'AlphaWhale',
          windowPerformances: [
            ['day', { pnl: '12000', roi: '0.01', vlm: '5000000' }],
            ['week', { pnl: '85000', roi: '0.06', vlm: '30000000' }],
          ],
        },
        {
          ethAddress: ADDR_B,
          accountValue: '40000',
          displayName: null,
          windowPerformances: [
            ['week', { pnl: '25000', roi: '0.62', vlm: '900000' }],
          ],
        },
        {
          ethAddress: 'invalid',
          accountValue: '999999',
          windowPerformances: [['week', { pnl: '999', roi: '0.1', vlm: '100' }]],
        },
      ],
    };

    const entries = parseLeaderboardRows(raw, 'week');
    assert.equal(entries.length, 2);
    assert.equal(entries[0]?.address, ADDR_A);
    assert.equal(entries[0]?.displayName, 'AlphaWhale');
    assert.equal(entries[0]?.pnl, 85000);
    assert.equal(entries[0]?.roi, 0.06);
    assert.equal(entries[0]?.volume, 30000000);
    assert.equal(entries[1]?.displayName, null);
  });

  it('parses active vaults and skips closed vaults', () => {
    const raw = [
      {
        apr: 0.42,
        pnls: [
          ['week', ['1000', '45000.5']],
          ['month', ['90000']],
        ],
        summary: {
          name: 'Active Vault',
          vaultAddress: ADDR_A,
          tvl: '2000000',
          isClosed: false,
        },
      },
      {
        apr: 0.99,
        pnls: [['week', ['999999']]],
        summary: {
          name: 'Closed Vault',
          vaultAddress: ADDR_B,
          tvl: '5000000',
          isClosed: true,
        },
      },
    ];

    const entries = parseVaultRows(raw, 'week');
    assert.equal(entries.length, 1);
    assert.equal(entries[0]?.address, ADDR_A);
    assert.equal(entries[0]?.displayName, 'Active Vault');
    assert.equal(entries[0]?.accountValue, 2000000);
    assert.equal(entries[0]?.pnl, 45000.5);
    assert.equal(entries[0]?.apr, 0.42);
  });

  it('filters by minimum account value and sorts by pnl, roi, volume and account-value', () => {
    const raw = {
      leaderboardRows: [
        {
          ethAddress: ADDR_A,
          accountValue: '1000000',
          displayName: 'BigPnL',
          windowPerformances: [['week', { pnl: '100000', roi: '0.1', vlm: '10000000' }]],
        },
        {
          ethAddress: ADDR_B,
          accountValue: '50000',
          displayName: 'HighROI',
          windowPerformances: [['week', { pnl: '40000', roi: '0.8', vlm: '50000000' }]],
        },
        {
          ethAddress: ADDR_C,
          accountValue: '5000',
          displayName: 'SmallAcct',
          windowPerformances: [['week', { pnl: '15000', roi: '3.0', vlm: '200000' }]],
        },
      ],
    };
    const entries = parseLeaderboardRows(raw, 'week');

    const byPnl = filterAndSortLeaders(entries, { minAccountValue: 10000, sort: 'pnl', limit: 10 });
    assert.deepEqual(byPnl.map((e) => e.address), [ADDR_A, ADDR_B]);

    const byRoi = filterAndSortLeaders(entries, { minAccountValue: 10000, sort: 'roi', limit: 1 });
    assert.deepEqual(byRoi.map((e) => e.address), [ADDR_B]);

    const byVol = filterAndSortLeaders(entries, { sort: 'volume', limit: 2 });
    assert.deepEqual(byVol.map((e) => e.address), [ADDR_B, ADDR_A]);

    const byValue = filterAndSortLeaders(entries, { sort: 'account-value', limit: 2 });
    assert.deepEqual(byValue.map((e) => e.address), [ADDR_A, ADDR_B]);
  });

  it('builds Mainnet and Testnet stats URLs', () => {
    assert.equal(statsUrl('leaderboard', false), 'https://stats-data.hyperliquid.xyz/Mainnet/leaderboard');
    assert.equal(statsUrl('vaults', true), 'https://stats-data.hyperliquid.xyz/Testnet/vaults');
  });
});

describe('multi-wallet parsing and per-wallet overrides', () => {
  it('parses comma separated leader lists and rejects duplicates or invalid addresses', () => {
    const specs = parseLeaderList(ADDR_A + ', ' + ADDR_B.toUpperCase().replace('0X', '0x'));
    assert.deepEqual(specs, [{ address: ADDR_A }, { address: ADDR_B }]);
    assert.throws(() => parseLeaderList(ADDR_A + ',' + ADDR_A), /duplicate/i);
    assert.throws(() => parseLeaderList('0x123'), /invalid 0x address/i);
    assert.throws(() => parseLeaderList(' , '), /at least one/i);
  });

  it('parses wallets.json config with per-wallet sizing and filters', () => {
    const raw = JSON.stringify([
      { address: ADDR_A, label: 'whale-1', multiplier: 0.5, allow: ['BTC', 'ETH'] },
      { address: ADDR_B, label: 'vault-2', fixedUsd: 200, deny: ['DOGE'] },
    ]);
    const specs = parseWalletConfigJson(raw);
    assert.equal(specs.length, 2);
    assert.equal(specs[0]?.label, 'whale-1');
    assert.equal(specs[0]?.multiplier, 0.5);
    assert.deepEqual(specs[0]?.allow, ['BTC', 'ETH']);
    assert.equal(specs[1]?.sizing, 'fixed');
    assert.equal(specs[1]?.fixedUsd, 200);
    assert.deepEqual(specs[1]?.deny, ['DOGE']);
    assert.equal(walletTag(specs[0]!), 'whale-1');
    assert.equal(shortAddress(ADDR_A), '0xaaaa...aaaa');
  });

  it('rejects malformed wallets.json configs', () => {
    assert.throws(() => parseWalletConfigJson('{bad json'), /Invalid JSON/);
    assert.throws(() => parseWalletConfigJson('[]'), /non-empty JSON array/);
    assert.throws(() => parseWalletConfigJson(JSON.stringify([{ address: ADDR_A }, { address: ADDR_A }])), /duplicate/i);
    assert.throws(
      () => parseWalletConfigJson(JSON.stringify([{ address: ADDR_A, allow: ['BTC'], deny: ['ETH'] }])),
      /either "allow" or "deny"/,
    );
    assert.throws(
      () => parseWalletConfigJson(JSON.stringify([{ address: ADDR_A, sizing: 'fixed' }])),
      /requires "fixedUsd"/,
    );
  });

  it('applies per-wallet overrides while preserving global risk guards', () => {
    const defaults: GlobalMirrorDefaults = {
      multiplier: 1,
      followerEquity: 10000,
      hasFollowerEquity: true,
      maxNotionalUsd: 300,
      maxPositionUsd: 1000,
      maxLeverage: 3,
      deny: ['DOGE'],
      slippageBps: 50,
    };

    const equityCfg = resolveWalletMirrorConfig(defaults, { address: ADDR_A, multiplier: 0.5 }, 50000);
    assert.equal(equityCfg.sizing, 'equity');
    assert.equal(equityCfg.multiplier, 0.5);
    assert.equal(equityCfg.maxNotionalUsd, 300);
    assert.deepEqual(equityCfg.deny, ['DOGE']);

    const fixedCfg = resolveWalletMirrorConfig(
      defaults,
      { address: ADDR_B, fixedUsd: 120, allow: ['BTC', 'ETH'] },
      0,
    );
    assert.equal(fixedCfg.sizing, 'fixed');
    assert.equal(fixedCfg.fixedUsd, 120);
    assert.deepEqual(fixedCfg.allow, ['BTC', 'ETH']);
    assert.equal(fixedCfg.deny, undefined);
    assert.equal(fixedCfg.maxPositionUsd, 1000);

    assert.throws(
      () => resolveWalletMirrorConfig(defaults, { address: ADDR_C }, 0),
      /zero account value/,
    );
  });
});

describe('CLI arguments for leaders and multi-wallet mirror', () => {
  it('parses leaders command defaults and flags', () => {
    const def = parseCliArgs(['leaders']);
    assert.deepEqual(def, {
      command: 'leaders',
      source: 'leaderboard',
      window: 'week',
      sort: 'pnl',
      limit: 10,
      testnet: false,
      json: false,
    });

    const vaults = parseCliArgs([
      'leaders',
      '--source',
      'vaults',
      '--window',
      'month',
      '--sort',
      'account-value',
      '--min-account-value',
      '500000',
      '--limit',
      '5',
      '--json',
      '--testnet',
    ]);
    assert.deepEqual(vaults, {
      command: 'leaders',
      source: 'vaults',
      window: 'month',
      sort: 'account-value',
      minAccountValue: 500000,
      limit: 5,
      testnet: true,
      json: true,
    });

    assert.throws(() => parseCliArgs(['leaders', '--source', 'other']), /leaderboard or vaults/);
    assert.throws(() => parseCliArgs(['leaders', '--window', 'year']), /day, week, month or allTime/);
    assert.throws(() => parseCliArgs(['leaders', '--sort', 'sharpe']), /pnl, roi, volume or account-value/);
  });

  it('parses --leaders and --config and rejects conflicting leader flags', () => {
    const multi = parseCliArgs(['mirror', '--leaders', ADDR_A + ',' + ADDR_B, '--follower-equity', '1000']);
    assert.equal(multi.command, 'mirror');
    if (multi.command === 'mirror') {
      assert.equal(multi.leaders.length, 2);
      assert.equal(multi.leader, ADDR_A);
    }

    const dir = mkdtempSync(join(tmpdir(), 'hl-copy-test-'));
    try {
      const file = join(dir, 'wallets.json');
      writeFileSync(file, JSON.stringify([{ address: ADDR_A, label: 'whale', fixedUsd: 100 }]), 'utf8');
      const cfg = parseCliArgs(['mirror', '--config', file]);
      assert.equal(cfg.command, 'mirror');
      if (cfg.command === 'mirror') {
        assert.equal(cfg.leaders.length, 1);
        assert.equal(cfg.leaders[0]?.label, 'whale');
        assert.equal(cfg.leaders[0]?.fixedUsd, 100);
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }

    assert.throws(
      () => parseCliArgs(['mirror', '--leader', ADDR_A, '--leaders', ADDR_A + ',' + ADDR_B]),
      /only one of/,
    );
    assert.throws(() => parseCliArgs(['mirror', '--follower-equity', '1000']), /--leader/);
    assert.throws(() => parseCliArgs(['mirror', '--config', '/nonexistent/wallets.json']), /Could not read/);
  });
});
