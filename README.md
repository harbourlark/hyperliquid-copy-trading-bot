# hyperliquid-copy-trading-bot

Copy trade any public Hyperliquid `0x...` wallet, whale address, leaderboard trader or public vault in real time with TypeScript. No leader API key or opt-in is required: Hyperliquid exposes every wallet's positions and live `userFills` WebSocket stream publicly, so any public on-chain address can be inspected and mirrored immediately.

![Hyperliquid Copy Trading Bot Demo](assets/demo.gif)

Built on [`@siebly/hyperliquid-api`](https://github.com/sieblyio/hyperliquid-api), the leading community maintained open-source Hyperliquid TypeScript SDK ([Hyperliquid TypeScript SDK docs](https://docs.siebly.com/hyperliquid/)). The bot reads public leader data through the SDK's `RestClient` and `WebsocketClient`, and in live mode submits IOC mirror orders through `RestClient.submitOrder`.

Mirror orders run in dry-run mode by default so you can watch how single or multi-wallet mirroring behaves before submitting any order. Add `--live` when you are ready to trade.

## Quick start (3 steps)

### 1. Clone, install and discover active public wallets or vaults

From npm, with Node.js 20 or newer:

```bash
# Run without installing
npx --yes hyperliquid-copy-trading-bot --help

# Or install globally, which adds the hl-copy command
npm install -g hyperliquid-copy-trading-bot
hl-copy --help
```

Or from a clone of this repository:

```bash
git clone https://github.com/harbourlark/hyperliquid-copy-trading-bot.git
cd hyperliquid-copy-trading-bot
npm install
npm run build

# Top Hyperliquid leaderboard wallets by weekly PnL
node dist/cli.js leaders --window week --min-account-value 500000 --limit 5

# Or top public vaults by monthly PnL
node dist/cli.js leaders --source vaults --window month --min-account-value 500000 --limit 5
```

### 2. Inspect any public `0x...` wallet

```bash
node dist/cli.js inspect --leader 0x654086857e1fad6dcf05cf6695cce51ea3984268 --fills 6
```

### 3. Mirror one or many public wallets (dry-run by default)

```bash
# Single public wallet, replaying its recent fills so you see results straight away
node dist/cli.js mirror --leader 0x654086857e1fad6dcf05cf6695cce51ea3984268 --follower-equity 10000 --max-notional 250 --replay 30

# Multiple public wallets in one process, following live fills for 75 seconds
node dist/cli.js mirror --leaders 0x654086857e1fad6dcf05cf6695cce51ea3984268,0x3d21e3d9af7ca1d76305c9eb2fb510b7af920659 --sizing fixed --fixed-usd 100 --max-notional 250 --duration 75

# Multi-wallet watchlist with per-wallet labels, sizing and coin filters
node dist/cli.js mirror --config wallets.example.json --max-notional 250 --max-position 1000
```

Add `--live` (with `HYPERLIQUID_PRIVATE_KEY` and `HYPERLIQUID_ACCOUNT_ADDRESS`) to submit real IOC mirror orders.

## Features

- **Copy any public on-chain address**: pass any Hyperliquid wallet, whale address, leaderboard trader or vault `0x...` address with no leader API key or opt-in.
- **Built-in wallet discovery**: `leaders` queries Hyperliquid's public leaderboard and vaults feeds, filters by `--min-account-value`, sorts by PnL, ROI, volume or account value, and prints ready-to-run `inspect` and `mirror` commands.
- **Multi-wallet mirroring**: watch a comma separated list with `--leaders` or a JSON watchlist with `--config wallets.json` (per-wallet labels, sizing and coin filters) on one `WebsocketClient` with shared global risk guards.
- **Leader inspection**: `inspect` shows any public wallet's account equity, open perpetual positions (including HIP-3 builder DEX positions) and recent fills, as a table or as JSON.
- **HIP-3 builder markets**: `mirror`, `--sync`, `inspect` and `status` cover the default perpetual DEX and every HIP-3 builder DEX, so leader fills and positions such as `xyz:NVDA` are mirrored and shown. Coin filters are resolved with the SDK `resolveAsset()`, so `KPEPE` and `XYZ:NVDA` match `kPEPE` and `xyz:NVDA`, and spot symbols in a filter are rejected with a clear message.
- **Partial fills merged**: partial fills of the same leader order are merged per wallet into one mirror order.
- **Opens, closes and flips**: opening fills are mirrored proportionally. Closing fills close the same share of the follower position as the leader closed, as reduce-only orders. A fill that flips the leader position is split into a close and an open.
- **Three sizing modes**: equity ratio (follower equity divided by leader equity), a multiplier of the leader fill size, or a fixed USD notional per opening order.
- **Global risk guards**: maximum notional per trade, maximum position notional per coin, maximum account leverage, per-coin allowlist and denylist (`--coins` / `--exclude-coins`), live mid max slippage guard (`--max-slippage-bps`), UTC daily loss circuit breaker (`--max-daily-loss-usd`), and the 10 USD minimum order value.
- **Position sync and replay**: `--sync` aligns the follower with the combined target positions of all tracked leaders at start. `--replay <N>` runs the last N fills per wallet through the same mirroring logic in dry-run mode.
- **Dry-run by default**: mirror orders are logged with each leader's tag, size, IOC limit price and notional. `--live` places IOC limit orders with `RestClient`.
- **Follower status**: `status` shows the follower account's equity, positions and open orders on the default perpetual DEX and every HIP-3 builder DEX.
- **Mainnet and testnet**: add `--testnet` to any command.

## Requirements

- Node.js 20 or newer

Run commands with `node dist/cli.js`, or run `npm link` once to expose the `hl-copy` command globally. You can also install it from npm with `npm install -g hyperliquid-copy-trading-bot`.

## Configuration

Copy `.env.example` to `.env` and fill in the values you need. The CLI loads `.env` from the current working directory. `leaders`, `inspect`, `status` and dry-run `mirror` need no private key.

| Variable | Used by | Description |
| --- | --- | --- |
| `HYPERLIQUID_PRIVATE_KEY` | `mirror --live` | Private key of a dedicated Hyperliquid API Wallet (Agent Wallet). Required with `--live`. |
| `HYPERLIQUID_ACCOUNT_ADDRESS` | `mirror`, `status` | Public address of the main account the API wallet trades for. This is the follower account. `--follower` overrides it for `mirror`. |
| `COPY_COINS` | `mirror` | Optional comma separated coin allowlist (overridden by `--coins` or `--allow`). |
| `EXCLUDE_COINS` | `mirror` | Optional comma separated coin denylist (overridden by `--exclude-coins` or `--deny`). |
| `MAX_SLIPPAGE_BPS` | `mirror` | Optional maximum adverse move in basis points between the leader fill price and the live mid price (overridden by `--max-slippage-bps`). |
| `MAX_DAILY_LOSS_USD` | `mirror` | Optional daily realised loss limit in USD that pauses new mirror entries until 00:00 UTC (overridden by `--max-daily-loss-usd`). |

### Multi-wallet config (`wallets.json`)

Pass `--config wallets.json` to monitor and mirror several public addresses in one process, each with its own label, sizing and coin filters. See [`wallets.example.json`](wallets.example.json):

```json
[
  {
    "address": "0x654086857e1fad6dcf05cf6695cce51ea3984268",
    "label": "wallet-a",
    "multiplier": 0.5,
    "allow": ["BTC", "ETH", "SOL", "HYPE"]
  },
  {
    "address": "0x010461c14e146ac35fe42271bdc1134ee31c703a",
    "label": "hlp-vault",
    "fixedUsd": 150,
    "deny": ["DOGE", "kPEPE"]
  }
]
```

| Field | Required | Description |
| --- | --- | --- |
| `address` | yes | Public `0x...` leader address. Duplicates are rejected. |
| `label` | no | Short tag printed in front of that wallet's log lines. Without a label the tag is the shortened address. |
| `sizing` | no | `equity`, `multiplier` or `fixed`. Inferred as `fixed` when `fixedUsd` is set. |
| `multiplier` | no | Per-wallet multiplier for equity and multiplier sizing. Defaults to `--multiplier` (1). |
| `fixedUsd` | no | USD notional per opening order for fixed sizing. Falls back to `--fixed-usd`. |
| `allow` | no | Coin allowlist for this wallet only. |
| `deny` | no | Coin denylist for this wallet only. Cannot be combined with `allow` in the same entry. |

When a wallet entry sets `allow` or `deny`, those filters replace the global coin filters for that wallet. Global CLI risk guards (`--max-notional`, `--max-position`, `--max-leverage`, `--max-slippage-bps`, `--max-daily-loss-usd`, `--slippage-bps`) apply across all tracked wallets.

## Commands

```text
hl-copy leaders [--source leaderboard|vaults] [--window day|week|month|allTime]
                [--sort pnl|roi|volume|account-value] [--min-account-value <USD>] [--limit <N>] [--json] [--testnet]
hl-copy inspect --leader <0x...> [--fills <N>] [--json] [--testnet]
hl-copy mirror  (--leader <0x...> | --leaders <0x...,0x...> | --config <wallets.json>)
                [--sizing equity|multiplier|fixed] [--multiplier <X>] [--fixed-usd <USD>]
                [--follower <0x...>] [--follower-equity <USD>] [--max-notional <USD>] [--max-position <USD>]
                [--max-leverage <X>] [--coins <COINS>] [--exclude-coins <COINS>] [--allow <COINS>] [--deny <COINS>]
                [--slippage-bps <BPS>] [--max-slippage-bps <BPS>] [--max-daily-loss-usd <USD>] [--sync]
                [--replay <N>] [--duration <SECONDS>] [--dry-run | --live] [--testnet]
hl-copy status  [--address <0x...>] [--json] [--testnet]
```

### mirror options

| Option | Default | Description |
| --- | --- | --- |
| `--leader <0x...>` | | One public leader address. Use exactly one of `--leader`, `--leaders` or `--config`. |
| `--leaders <0x...,0x...>` | | Comma separated public leader addresses. |
| `--config <wallets.json>` | | JSON watchlist with per-wallet labels, sizing and coin filters. |
| `--sizing equity\|multiplier\|fixed` | see below | Sizing mode for opening orders. |
| `--multiplier <X>` | `1` | Scales equity and multiplier sizing. |
| `--fixed-usd <USD>` | | USD notional per opening order. Selects fixed sizing when `--sizing` is omitted. |
| `--follower <0x...>` | `HYPERLIQUID_ACCOUNT_ADDRESS` | Follower account. Its equity and positions are read at start. Required for `--live` unless the env var is set. |
| `--follower-equity <USD>` | | Simulated follower equity for dry-runs without a follower address. Ignored when a follower address is known. |
| `--max-notional <USD>` | no cap | Caps the notional of one opening mirror order. |
| `--max-position <USD>` | no cap | Caps the follower position notional per coin after an opening order. |
| `--max-leverage <X>` | no cap | Caps total follower position notional divided by follower equity. Needs a follower address or `--follower-equity`. |
| `--coins <COINS>`, `--allow <COINS>` | `COPY_COINS` | Coin allowlist. |
| `--exclude-coins <COINS>`, `--deny <COINS>` | `EXCLUDE_COINS` | Coin denylist, which wins over the allowlist. |
| `--slippage-bps <BPS>` | `50` | IOC limit price offset from the leader fill price, 0 to 1000. |
| `--max-slippage-bps <BPS>` | `MAX_SLIPPAGE_BPS` | Skips an opening order when the live mid has moved more than this against the leader fill price, 0 to 10000. |
| `--max-daily-loss-usd <USD>` | `MAX_DAILY_LOSS_USD` | Pauses new entries once realised losses on mirrored closes reach this amount for the UTC day. |
| `--sync` | off | Aligns the follower with the tracked leaders' current positions at start. |
| `--replay <N>` | | Dry-run only. Replays the last N fills per leader from the REST `userFills` history and exits. |
| `--duration <SECONDS>` | until Ctrl+C | Stops a live WebSocket session after this many seconds and prints the summary. |
| `--dry-run` | on | Logs mirror orders without submitting them. |
| `--live` | off | Submits mirror orders. Cannot be combined with `--dry-run` or `--replay`. |
| `--testnet` | mainnet | Uses Hyperliquid testnet. |

Default sizing: when `--sizing` is omitted, `--fixed-usd` selects fixed sizing, `--multiplier` without a follower address or `--follower-equity` selects multiplier sizing, and otherwise equity sizing is used when follower equity is known. Without follower equity the default is multiplier sizing with multiplier 1.

### leaders

```bash
node dist/cli.js leaders --window day --sort volume --limit 5
node dist/cli.js leaders --source vaults --window month --min-account-value 500000 --limit 5
node dist/cli.js leaders --window week --sort roi --min-account-value 100000 --json
```

Example output (mainnet, 27 Dec 2026):

```text
Top Hyperliquid leaderboard wallets (mainnet, window: day, sorted by: volume)

#  Name  Public address                              Account value  PnL (USD)      ROI   Volume
-  ----  ------------------------------------------  -------------  ---------  -------  -------
1  -     0x7839e2f2c375dd2935193f2736167514efff9916         14.79M    144.51K   +0.99%  413.81M
2  -     0xc179e03922afe8fa9533d3f896338b9fb87ce0c8        539.18K    -90.37K  -14.35%  274.89M
3  -     0x85ecf584f25db6f146718b86d493e33c5af72052         53.08M    252.33K   +0.48%  191.71M
4  -     0x87f9cd15f5050a9283b8896300f7c8cf69ece2cf         98.38M   -900.00K   -1.38%  183.71M
5  -     0xecb63caa47c7c4e77f60f1ce858cf28dc2b82b00         78.97M   -422.15K   -0.51%  174.40M

Next steps (any public 0x address works, no leader API key needed):
  Inspect: hl-copy inspect --leader 0x7839e2f2c375dd2935193f2736167514efff9916
  Mirror:  hl-copy mirror --leader 0x7839e2f2c375dd2935193f2736167514efff9916 --follower-equity 10000 --max-notional 250
  Multi:   hl-copy mirror --leaders 0x7839e2f2c375dd2935193f2736167514efff9916,0xc179e03922afe8fa9533d3f896338b9fb87ce0c8 --follower-equity 10000 --max-notional 250
```

### inspect

```bash
node dist/cli.js inspect --leader 0x654086857e1fad6dcf05cf6695cce51ea3984268 --fills 6
node dist/cli.js inspect --leader 0xYourLeaderAddress --json --testnet
```

Example output (mainnet, 27 Dec 2026):

```text
Leader 0x654086857e1fad6dcf05cf6695cce51ea3984268 (mainnet)
Account value 41,805.49 USD   Position notional 31,446.91 USD   Margin used 3,144.69 USD   Withdrawable 37,922.40 USD

Open perpetual positions (3)
Coin  Side      Size     Entry  Value (USD)  Leverage   Unrealised PnL
----  -----  -------  --------  -----------  ---------  --------------
BTC   long   0.39335  49,780.1    19,580.18  10x cross           -0.83
ETH   long    5.3742  1,593.44     8,566.21  10x cross            2.73
HYPE  short    47.77   69.0705     3,300.52  10x cross           -1.03

Recent fills (6 of 2000 returned)
Time                     Coin  Direction     Size     Price  Notional (USD)  Closed PnL
-----------------------  ----  ---------  -------  --------  --------------  ----------
2026-12-27 10:37:22 UTC  BTC   Open Long    0.004  49,776.0          199.10        0.00
2026-12-27 10:37:17 UTC  BTC   Open Long    0.001  49,776.0           49.78        0.00
2026-12-27 10:37:09 UTC  ETH   Open Long   1.2547   1,593.8        1,999.74        0.00
2026-12-27 10:37:07 UTC  ETH   Open Long   0.0347   1,593.8           55.30        0.00
2026-12-27 10:37:04 UTC  BTC   Open Long  0.00025  49,771.0           12.44        0.00
2026-12-27 10:36:56 UTC  ETH   Open Long   0.0071   1,593.5           11.31        0.00
```

### mirror (live dry-run on mainnet WebSocket feeds)

```bash
node dist/cli.js mirror --leaders 0x654086857e1fad6dcf05cf6695cce51ea3984268,0x3d21e3d9af7ca1d76305c9eb2fb510b7af920659 --sizing fixed --fixed-usd 100 --max-notional 250 --coins BTC,ETH,HYPE --duration 75
```

Output captured from the live mainnet `userFills` streams of two public wallets on 27 Dec 2026, with no key and no orders submitted. These captures were recorded before HIP-3 builder markets were mirrored, so they show `xyz:NVDA` fills skipped; current versions mirror them (see HIP-3 builder markets and symbol resolution).

```text
Leaders (2 public wallets on mainnet)
Follower none, simulated from a flat start
Mode: dry-run
Guards: max 250.00 USD per trade   IOC slippage 50 bps

Tag            Public address                              Equity (USD)  Sizing            Coins                 Open pos
-------------  ------------------------------------------  ------------  ----------------  --------------------  --------
0x6540...4268  0x654086857e1fad6dcf05cf6695cce51ea3984268     41,805.32  fixed 100.00 USD  allow BTC, ETH, HYPE         3
0x3d21...0659  0x3d21e3d9af7ca1d76305c9eb2fb510b7af920659     30,533.95  fixed 100.00 USD  allow BTC, ETH, HYPE        10

Watching 2 public leader wallets on mainnet. Press Ctrl+C to stop.

Subscribed to [0x6540...4268] userFills feed (1/2). Earlier fills in the snapshot are skipped.
Subscribed to [0x3d21...0659] userFills feed (2/2). Earlier fills in the snapshot are skipped.

[10:37:36.685] [0x6540...4268] Close Long: sell 0.005 BTC at 49,777.0 (248.89 USD)
  [0x6540...4268] skip close: follower holds no BTC position to reduce
[10:37:36.685] [0x6540...4268] Close Long: sell 0.32 BTC at 49,777.0 (15,928.64 USD)
  [0x6540...4268] skip close: follower holds no BTC position to reduce
[10:37:37.022] [0x6540...4268] Open Long: buy 0.0347 ETH at 1,593.8 (55.30 USD)
  [0x6540...4268] [dry-run] mirror buy 0.0627 ETH IOC at 1,601.8 (99.93 USD). fixed 100 USD
[10:37:38.437] [0x6540...4268] Open Long: buy 0.005 BTC at 49,777 (248.89 USD) (2 partial fills merged)
  [0x6540...4268] [dry-run] mirror buy 0.002 BTC IOC at 50,026 (99.55 USD). fixed 100 USD
[10:37:38.638] [0x6540...4268] Open Long: buy 0.14216 BTC at 49,777.0 (7,076.30 USD)
  [0x6540...4268] [dry-run] mirror buy 0.002 BTC IOC at 50,026 (99.55 USD). fixed 100 USD
[10:37:59.398] [0x6540...4268] Open Long: buy 0.433 xyz:NVDA at 141.9 (61.44 USD)
  [0x6540...4268] skip: xyz:NVDA is a builder deployed perpetual, which this bot leaves out
[10:38:03.068] [0x6540...4268] Close Long: sell 0.005 BTC at 49,771.0 (248.86 USD)
  [0x6540...4268] skip close: partial close of 4.62 USD is below the 10 USD minimum order value
[10:38:04.655] [0x6540...4268] Close Long: sell 0.00032 BTC at 49,766.0 (15.93 USD)
  [0x6540...4268] skip close: partial close of 0.30 USD is below the 10 USD minimum order value
[10:38:04.655] [0x6540...4268] Close Long: sell 1.12 ETH at 1,593.5 (1,784.72 USD)
  [0x6540...4268] [dry-run] mirror sell 0.0128 ETH IOC at 1,585.5 reduce-only (20.40 USD). closes 20.5% of the follower position
[10:38:06.749] [0x6540...4268] Open Long: buy 0.005 BTC at 49,769.0 (248.85 USD)
  [0x6540...4268] [dry-run] mirror buy 0.002 BTC IOC at 50,018 (99.54 USD). fixed 100 USD
[10:38:07.016] [0x6540...4268] Open Long: buy 0.0348 ETH at 1,593.5 (55.45 USD)
  [0x6540...4268] [dry-run] mirror buy 0.0627 ETH IOC at 1,601.5 (99.91 USD). fixed 100 USD
[10:38:08.050] [0x6540...4268] Close Long: sell 0.0074 ETH at 1,593.7 (11.79 USD)
  [0x6540...4268] skip close: partial close of 0.30 USD is below the 10 USD minimum order value
[10:38:10.012] [0x6540...4268] Close Long: sell 0.013 ETH at 1,593.7 (20.72 USD)
  [0x6540...4268] skip close: partial close of 0.53 USD is below the 10 USD minimum order value
[10:38:16.049] [0x6540...4268] Open Long: buy 0.0078 ETH at 1,593.6 (12.43 USD)
  [0x6540...4268] [dry-run] mirror buy 0.0627 ETH IOC at 1,601.6 (99.92 USD). fixed 100 USD
[10:38:21.321] [0x6540...4268] Close Long: sell 1.0996 ETH at 1,593.7 (1,752.43 USD)
  [0x6540...4268] [dry-run] mirror sell 0.044 ETH IOC at 1,585.7 reduce-only (70.12 USD). closes 25.1% of the follower position
[10:38:30.723] [0x6540...4268] Open Long: buy 0.105 xyz:NVDA at 141.9 (14.90 USD)
  [0x6540...4268] skip: xyz:NVDA is a builder deployed perpetual, which this bot leaves out
[10:38:37.023] [0x6540...4268] Open Long: buy 0.0347 ETH at 1,593.8 (55.30 USD)
  [0x6540...4268] [dry-run] mirror buy 0.0627 ETH IOC at 1,601.8 (99.93 USD). fixed 100 USD
[10:38:43.782] [0x6540...4268] Open Long: buy 0.118 xyz:NVDA at 141.9 (16.74 USD)
  [0x6540...4268] skip: xyz:NVDA is a builder deployed perpetual, which this bot leaves out
[10:38:44.187] [0x6540...4268] Open Long: buy 2.7653 ETH at 1,593.8 (4,407.34 USD)
  [0x6540...4268] [dry-run] mirror buy 0.0627 ETH IOC at 1,601.8 (99.93 USD). fixed 100 USD

Stopping the mirror...

Summary (dry-run, 2 leader wallets): 19 leader perpetual fills, 10 mirror orders simulated, 9 skipped, 0 rejected.
  [0x6540...4268] 19 fills, 10 mirrored, 9 skipped, 0 rejected
  [0x3d21...0659] 0 fills, 0 mirrored, 0 skipped, 0 rejected
Follower positions at end: ETH 0.2567, BTC 0.006
Dry-run: no orders were submitted. Add --live to place mirror orders.
```

The snapshot sent when each wallet subscription starts lists earlier fills. The bot marks them as seen and mirrors only fills that arrive afterwards. Use `--sync` to align with the tracked leaders' current positions at start.

### mirror (replay of recent fills)

```bash
node dist/cli.js mirror --leader 0x654086857e1fad6dcf05cf6695cce51ea3984268 --follower-equity 10000 --max-notional 250 --max-position 1000 --replay 30
```

`--replay` reads each leader's recent fills over REST, so a dry-run shows results without waiting for new trades. Output from mainnet on 27 Dec 2026, before HIP-3 builder markets were mirrored:

```text
Leader 0x654086857e1fad6dcf05cf6695cce51ea3984268 (mainnet)
Follower none, simulated from a flat start, equity 10,000.00 USD
Mode: dry-run
Sizing: equity ratio 0.2392 (follower 10,000.00 USD / leader 41,805.06 USD) x multiplier 1
Guards: max 250.00 USD per trade   max 1,000.00 USD per position   IOC slippage 50 bps

Leader and follower positions at start
Coin  Leader size  Follower size
----  -----------  -------------
BTC       0.39335              0
ETH        5.3742              0
HYPE       -47.77              0

Replaying 30 recent fills across 1 leader wallet in dry-run mode.

[10:35:51.012] [0x6540...4268] Open Short: sell 5.27 HYPE at 69.102 (364.17 USD) [replay]
  [0x6540...4268] [dry-run] mirror sell 1.26 HYPE IOC at 68.756 (87.07 USD). equity ratio 0.2392 x multiplier 1
[10:35:54.061] [0x6540...4268] Open Long: buy 0.005 BTC at 49,756 (248.78 USD) [replay]
  [0x6540...4268] [dry-run] mirror buy 0.00119 BTC IOC at 50,005 (59.21 USD). equity ratio 0.2392 x multiplier 1
[10:35:58.226] [0x6540...4268] Open Long: buy 0.0794 BTC at 49,756 (3,950.63 USD) [replay]
  [0x6540...4268] [dry-run] mirror buy 0.00502 BTC IOC at 50,005 (249.78 USD). equity ratio 0.2392 x multiplier 1, capped at 250 USD per trade
[10:35:59.083] [0x6540...4268] Open Long: buy 0.441 xyz:NVDA at 141.83 (62.55 USD) [replay]
  [0x6540...4268] skip: xyz:NVDA is a builder deployed perpetual, which this bot leaves out
[10:36:07.002] [0x6540...4268] Open Long: buy 0.0347 ETH at 1,593.1 (55.28 USD) [replay]
  [0x6540...4268] [dry-run] mirror buy 0.0083 ETH IOC at 1,601.1 (13.22 USD). equity ratio 0.2392 x multiplier 1
[10:36:10.189] [0x6540...4268] Close Long: sell 0.005 BTC at 49,762.0 (248.81 USD) [replay]
  [0x6540...4268] skip close: partial close of 3.93 USD is below the 10 USD minimum order value
[10:36:16.004] [0x6540...4268] Close Long: sell 0.005 BTC at 49,755 (248.78 USD) [replay]
  [0x6540...4268] skip close: partial close of 3.98 USD is below the 10 USD minimum order value
[10:36:19.041] [0x6540...4268] Open Long: buy 0.005 BTC at 49,757 (248.79 USD) [replay]
  [0x6540...4268] [dry-run] mirror buy 0.00119 BTC IOC at 50,006 (59.21 USD). equity ratio 0.2392 x multiplier 1
[10:36:43.001] [0x6540...4268] Close Long: sell 0.00024 BTC at 49,761.0 (11.94 USD) [replay]
  [0x6540...4268] skip close: partial close of 0.23 USD is below the 10 USD minimum order value
[10:36:49.258] [0x6540...4268] Open Long: buy 0.1477 ETH at 1,593.5 (235.36 USD) [replay]
  [0x6540...4268] [dry-run] mirror buy 0.0353 ETH IOC at 1,601.5 (56.25 USD). equity ratio 0.2392 x multiplier 1
[10:37:04.045] [0x6540...4268] Open Long: buy 0.00025 BTC at 49,771.0 (12.44 USD) [replay]
  [0x6540...4268] skip open: order of 2.98 USD is below the 10 USD minimum order value
[10:37:07.078] [0x6540...4268] Open Long: buy 1.2894 ETH at 1,593.8 (2,055.05 USD) [replay]
  [0x6540...4268] [dry-run] mirror buy 0.1568 ETH IOC at 1,601.8 (249.91 USD). equity ratio 0.2392 x multiplier 1, capped at 250 USD per trade
[10:37:17.091] [0x6540...4268] Open Long: buy 0.005 BTC at 49,776 (248.88 USD) [replay]
  [0x6540...4268] [dry-run] mirror buy 0.00119 BTC IOC at 50,025 (59.23 USD). equity ratio 0.2392 x multiplier 1

Summary (dry-run, 1 leader wallet): 13 leader perpetual fills, 8 mirror orders simulated, 5 skipped, 0 rejected.
Follower positions at end: HYPE -1.26, BTC 0.00859, ETH 0.2004
Dry-run: no orders were submitted. Add --live to place mirror orders.
```

The log shows the equity ratio applied to each opening fill, one order capped at `--max-notional`, a builder deployed perpetual (`xyz:NVDA`) skipped by that earlier version, and small partial closes skipped because the follower's share was below the 10 USD minimum order value.

`--replay` also works with `--leaders` and `--config`, merging recent fills chronologically across all configured wallets. The captures below are from 27 Dec 2026, before HIP-3 builder markets were mirrored:

```bash
node dist/cli.js mirror --config wallets.example.json --max-notional 250 --max-position 1000 --replay 20
```

```text
Leaders (2 public wallets on mainnet, from wallets.example.json)
Follower none, simulated from a flat start
Mode: dry-run
Guards: max 250.00 USD per trade   max 1,000.00 USD per position   IOC slippage 50 bps

Tag        Public address                              Equity (USD)  Sizing            Coins                      Open pos
---------  ------------------------------------------  ------------  ----------------  -------------------------  --------
wallet-a   0x654086857e1fad6dcf05cf6695cce51ea3984268     41,804.90  multiplier 0.5x   allow BTC, ETH, SOL, HYPE         3
hlp-vault  0x010461c14e146ac35fe42271bdc1134ee31c703a  3,247,091.43  fixed 150.00 USD  exclude DOGE, kPEPE             175

Replaying 40 recent fills across 2 leader wallets in dry-run mode.

[10:37:45.694] [hlp-vault] Open Long: buy 16432.1 XAI at 0.00485 (79.70 USD) [replay]
  [hlp-vault] [dry-run] mirror buy 30927.8 XAI IOC at 0.00488 (150.00 USD). fixed 150 USD
[10:37:46.806] [hlp-vault] Close Long: sell 73.3 VIRTUAL at 0.32202 (23.60 USD) [replay]
  [hlp-vault] skip close: follower holds no VIRTUAL position to reduce
[10:37:46.806] [hlp-vault] Close Short: buy 10037.0 MOVE at 0.00434 (43.56 USD) [replay]
  [hlp-vault] skip close: follower holds no MOVE position to reduce
[10:37:47.060] [hlp-vault] Close Short: buy 102224.0 TURBO at 0.000459 (46.92 USD) [replay]
  [hlp-vault] skip close: follower holds no TURBO position to reduce
[10:37:50.796] [hlp-vault] Close Long: sell 433.8 VIRTUAL at 0.32202 (139.69 USD) [replay]
  [hlp-vault] skip close: follower holds no VIRTUAL position to reduce
[10:37:54.928] [hlp-vault] Close Long: sell 311.8 VIRTUAL at 0.32202 (100.41 USD) [replay]
  [hlp-vault] skip close: follower holds no VIRTUAL position to reduce
[10:37:58.992] [hlp-vault] Close Long: sell 176.4 VIRTUAL at 0.32202 (56.80 USD) [replay]
  [hlp-vault] skip close: follower holds no VIRTUAL position to reduce
[10:38:00.207] [hlp-vault] Open Short: sell 187.0 SUPER at 0.1 (18.70 USD) [replay]
  [hlp-vault] [dry-run] mirror sell 1500 SUPER IOC at 0.0995 (150.00 USD). fixed 150 USD
[10:38:04.004] [hlp-vault] Close Short: buy 2022.0 KAS at 0.024722 (49.99 USD) [replay]
  [hlp-vault] skip close: follower holds no KAS position to reduce
[10:38:04.655] [wallet-a] Close Long: sell 1.12 ETH at 1,593.5 (1,784.72 USD) [replay]
  [wallet-a] skip close: follower holds no ETH position to reduce
[10:38:04.655] [wallet-a] Close Long: sell 0.00032 BTC at 49,766.0 (15.93 USD) [replay]
  [wallet-a] skip close: follower holds no BTC position to reduce
[10:38:06.749] [wallet-a] Open Long: buy 0.005 BTC at 49,769.0 (248.85 USD) [replay]
  [wallet-a] [dry-run] mirror buy 0.0025 BTC IOC at 50,018 (124.42 USD). multiplier 0.5
[10:38:07.016] [wallet-a] Open Long: buy 0.0348 ETH at 1,593.5 (55.45 USD) [replay]
  [wallet-a] [dry-run] mirror buy 0.0174 ETH IOC at 1,601.5 (27.73 USD). multiplier 0.5
[10:38:08.050] [wallet-a] Close Long: sell 1.12 ETH at 1,593.7 (1,784.94 USD) [replay]
  [wallet-a] skip close: partial close of 7.08 USD is below the 10 USD minimum order value
[10:38:16.049] [wallet-a] Open Long: buy 0.0078 ETH at 1,593.6 (12.43 USD) [replay]
  [wallet-a] skip open: order of 6.22 USD is below the 10 USD minimum order value
[10:38:30.723] [wallet-a] Open Long: buy 0.223 xyz:NVDA at 141.9 (31.64 USD) [replay]
  [wallet-a] skip: xyz:NVDA is a builder deployed perpetual, which this bot leaves out
[10:38:37.023] [wallet-a] Open Long: buy 2.8 ETH at 1,593.8 (4,462.64 USD) [replay]
  [wallet-a] [dry-run] mirror buy 0.1568 ETH IOC at 1,601.8 (249.91 USD). multiplier 0.5, capped at 250 USD per trade
[10:38:40.343] [hlp-vault] Open Short: sell 3171.0 CASHCAT at 0.053282 (168.96 USD) [replay]
  [hlp-vault] [dry-run] mirror sell 2815 CASHCAT IOC at 0.053015 (149.99 USD). fixed 150 USD
[10:38:40.460] [hlp-vault] Open Short: sell 13707 CASHCAT at 0.053343 (731.17 USD) [replay]
  [hlp-vault] [dry-run] mirror sell 2811 CASHCAT IOC at 0.053076 (149.95 USD). fixed 150 USD
[10:38:40.548] [hlp-vault] Open Short: sell 179.0 CASHCAT at 0.053482 (9.57 USD) [replay]
  [hlp-vault] [dry-run] mirror sell 2804 CASHCAT IOC at 0.053214 (149.96 USD). fixed 150 USD
[10:38:51.744] [wallet-a] Close Long: sell 0.005 BTC at 49,775 (248.88 USD) [replay]
  [wallet-a] skip close: partial close of 2.89 USD is below the 10 USD minimum order value
[10:38:54.670] [wallet-a] Close Long: sell 0.1052 BTC at 49,771 (5,235.91 USD) [replay]
  [wallet-a] [dry-run] mirror sell 0.00128 BTC IOC at 49,522 reduce-only (63.71 USD). closes 51.3% of the follower position
[10:38:54.670] [wallet-a] Close Long: sell 0.005 BTC at 49,771.0 (248.86 USD) [replay]
  [wallet-a] skip close: partial close of 1.44 USD is below the 10 USD minimum order value
[10:38:57.143] [hlp-vault] Close Long: sell 229.8 VIRTUAL at 0.32208 (74.01 USD) [replay]
  [hlp-vault] skip close: follower holds no VIRTUAL position to reduce
[10:39:00.950] [wallet-a] Open Long: buy 0.005 BTC at 49,774.0 (248.87 USD) [replay]
  [wallet-a] [dry-run] mirror buy 0.0025 BTC IOC at 50,023 (124.44 USD). multiplier 0.5
[10:39:01.015] [hlp-vault] Close Long: sell 1063 JUP at 0.19711 (209.53 USD) [replay]
  [hlp-vault] skip close: follower holds no JUP position to reduce
[10:39:01.284] [hlp-vault] Close Long: sell 110 VIRTUAL at 0.32208 (35.43 USD) [replay]
  [hlp-vault] skip close: follower holds no VIRTUAL position to reduce
[10:39:02.968] [wallet-a] Open Long: buy 0.005 BTC at 49,777.0 (248.89 USD) [replay]
  [wallet-a] [dry-run] mirror buy 0.0025 BTC IOC at 50,026 (124.44 USD). multiplier 0.5
[10:39:05.388] [hlp-vault] Close Long: sell 65.8 VIRTUAL at 0.32208 (21.19 USD) [replay]
  [hlp-vault] skip close: follower holds no VIRTUAL position to reduce

Summary (dry-run, 2 leader wallets): 29 leader perpetual fills, 11 mirror orders simulated, 18 skipped, 0 rejected.
  [wallet-a] 13 fills, 6 mirrored, 7 skipped, 0 rejected
  [hlp-vault] 16 fills, 5 mirrored, 11 skipped, 0 rejected
Follower positions at end: XAI 30927.8, SUPER -1500, BTC 0.00622, ETH 0.1742, CASHCAT -8430
Dry-run: no orders were submitted. Add --live to place mirror orders.
```

### mirror (replay with position sync)

```bash
node dist/cli.js mirror --leader 0x654086857e1fad6dcf05cf6695cce51ea3984268 --follower-equity 10000 --max-notional 250 --max-position 1000 --sync --replay 6
```

```text
Leader 0x654086857e1fad6dcf05cf6695cce51ea3984268 (mainnet)
Follower none, simulated from a flat start, equity 10,000.00 USD
Mode: dry-run
Sizing: equity ratio 0.2392 (follower 10,000.00 USD / leader 41,805.06 USD) x multiplier 1
Guards: max 250.00 USD per trade   max 1,000.00 USD per position   IOC slippage 50 bps

Leader and follower positions at start
Coin  Leader size  Follower size
----  -----------  -------------
BTC       0.39335              0
ETH        5.3742              0
HYPE       -47.77              0

Replaying 6 recent fills across 1 leader wallet in dry-run mode.

Syncing follower positions with 0x6540...4268
  [dry-run] mirror buy 0.00502 BTC IOC at 50,028 (249.89 USD). multiplier 1, capped at 250 USD per trade
  [dry-run] mirror buy 0.1568 ETH IOC at 1,601.9 (249.92 USD). multiplier 1, capped at 250 USD per trade
  [dry-run] mirror sell 3.61 HYPE IOC at 68.755 (249.46 USD). multiplier 1, capped at 250 USD per trade

[10:36:56.557] [0x6540...4268] Open Long: buy 0.0071 ETH at 1,593.5 (11.31 USD) [replay]
  [0x6540...4268] skip open: order of 2.71 USD is below the 10 USD minimum order value
[10:37:04.045] [0x6540...4268] Open Long: buy 0.00025 BTC at 49,771.0 (12.44 USD) [replay]
  [0x6540...4268] skip open: order of 2.98 USD is below the 10 USD minimum order value
[10:37:07.078] [0x6540...4268] Open Long: buy 1.2894 ETH at 1,593.8 (2,055.05 USD) [replay]
  [0x6540...4268] [dry-run] mirror buy 0.1568 ETH IOC at 1,601.8 (249.91 USD). equity ratio 0.2392 x multiplier 1, capped at 250 USD per trade
[10:37:17.091] [0x6540...4268] Open Long: buy 0.005 BTC at 49,776 (248.88 USD) [replay]
  [0x6540...4268] [dry-run] mirror buy 0.00119 BTC IOC at 50,025 (59.23 USD). equity ratio 0.2392 x multiplier 1

Summary (dry-run, 1 leader wallet): 4 leader perpetual fills, 5 mirror orders simulated, 2 skipped, 0 rejected.
Follower positions at end: BTC 0.00621, ETH 0.3136, HYPE -3.61
Dry-run: no orders were submitted. Add --live to place mirror orders.
```

The sync step opens the follower's scaled share of each leader position at the current mid price, capped here at 250 USD per trade. Later leader fills are then mirrored on top of those positions.

### mirror (live)

```bash
# Check mirror order flow on Hyperliquid testnet first
node dist/cli.js mirror --leader 0xYourLeaderAddress --follower 0xYourAccountAddress --sizing multiplier --multiplier 0.1 --max-notional 100 --testnet --live

# Mirror multiple public wallets on mainnet with risk guards
node dist/cli.js mirror --config wallets.json --follower 0xYourAccountAddress --max-notional 250 --max-position 1000 --max-leverage 3 --live
```

Live mode needs `HYPERLIQUID_PRIVATE_KEY` and the follower account. Each mirror order is an IOC limit order priced from the leader fill price plus the slippage allowance (`--slippage-bps`, default 50). Closing orders are reduce-only. The bot tracks follower positions from the account state at start and from its own filled mirror orders. An order that is rejected or cancelled unfilled leaves the tracked position unchanged, and the bot does not retry it.

### Risk controls (v1.1.0)

Three optional risk guards can be set via CLI flags or environment variables (CLI flags take precedence):

- **Coin allowlist and denylist** (`--coins BTC,ETH` / `COPY_COINS`, `--exclude-coins MEME1,MEME2` / `EXCLUDE_COINS`): filter leader fills before mirroring so only chosen liquid perpetuals are followed. When both are set, the denylist takes precedence. Existing `--allow` and `--deny` flags remain supported. Filters apply to opening and closing legs, and to `--sync`.
- **Max slippage guard** (`--max-slippage-bps <BPS>` / `MAX_SLIPPAGE_BPS`): subscribes to Hyperliquid's live `allMids` WebSocket feed and compares the current mid price against the leader's fill price before opening a mirror order. If the market has already moved more than `maxSlippageBps` against the follower (higher for buys, lower for sells), the entry is skipped. Favourable moves and reduce-only closes are never blocked. During `--replay` the mid prices are the ones read at start.
- **Daily loss circuit breaker** (`--max-daily-loss-usd <USD>` / `MAX_DAILY_LOSS_USD`): tracks cumulative realised PnL on mirrored closes for the current UTC day. Once daily realised losses reach or exceed the configured USD limit, new mirror entries are paused with a logged reason until 00:00 UTC. Reduce-only closes stay active so open follower positions can still exit when a leader closes. The tally is kept in memory and starts again from zero when the process restarts.

```bash
# Example: mirror BTC and ETH only, skip entries with >25 bps adverse move, pause new entries at -100 USD daily loss
node dist/cli.js mirror \
  --leader 0xYourLeaderAddress \
  --follower-equity 5000 \
  --coins BTC,ETH \
  --max-slippage-bps 25 \
  --max-daily-loss-usd 100 \
  --dry-run
```

### status

```bash
node dist/cli.js status --address 0xYourAccountAddress
node dist/cli.js status --json --testnet
```

## HIP-3 builder markets and symbol resolution

Leader wallets often trade HIP-3 builder deployed perpetuals, whose coin names carry the DEX prefix, for example `xyz:NVDA`. The bot loads those markets with `getPerpDexs()` and `getPerpAssetContexts({ dex })`, reads leader and follower positions on each HIP-3 DEX, and subscribes to each HIP-3 DEX's `allMids` feed so the live slippage guard and the leverage guard see current HIP-3 mids. Mirror orders keep the canonical HIP-3 coin name, which `@siebly/hyperliquid-api` resolves to the HIP-3 asset id when the order is signed.

Coin filters (`--coins`, `--exclude-coins`, and `allow` or `deny` in `wallets.json`) are resolved with `RestClient.resolveAsset()`, which folds letter case and returns the canonical coin name.

```bash
npx tsx examples/hip3-copy-symbols.ts
```

Output from public mainnet data on 28 Dec 2026:

```text
Symbol resolution through resolveAsset()
  BTC        -> BTC        (perp, asset id 0)  coin filter -> BTC
  KPEPE      -> kPEPE      (perp, asset id 15)  coin filter -> kPEPE
  kpepe      -> kPEPE      (perp, asset id 15)  coin filter -> kPEPE
  XYZ:NVDA   -> xyz:NVDA   (hip3, asset id 110002)  coin filter -> xyz:NVDA
  xyz:TSLA   -> xyz:TSLA   (hip3, asset id 110001)  coin filter -> xyz:TSLA
  HYPE/USDC  -> @107       (spot, asset id 10107)  Coin filter: "HYPE/USDC" is the spot market @107. This bot mirrors perpetual fills only, so spot markets cannot be used in a coin filter.
  PURR/USDC  -> PURR/USDC  (spot, asset id 10000)  Coin filter: "PURR/USDC" is the spot market PURR/USDC. This bot mirrors perpetual fills only, so spot markets cannot be used in a coin filter.
  @107       -> @107       (spot, asset id 10107)  Coin filter: "@107" is the spot market @107. This bot mirrors perpetual fills only, so spot markets cannot be used in a coin filter.
  NOPE       -> Unknown Hyperliquid symbol "NOPE". Use a perpetual such as BTC or kPEPE, or a HIP-3 market such as xyz:TSLA.

Active perpetual markets: 177 on the default DEX, 214 HIP-3 across 10 builder DEXs
  xyz    147 active, collateral token 0
  para   34 active, collateral token 0
  mkts   1 active, collateral token 0
  io     32 active, collateral token 0

Leader 0x654086857e1fad6dcf05cf6695cce51ea3984268 open perpetual positions (4 on HIP-3 DEXs)
  BTC            size      -0.1535  value    7538.39 USD  default DEX
  ETH            size      -0.1324  value     208.45 USD  default DEX
  HYPE           size        18.73  value    1301.08 USD  default DEX
  xyz:NVDA       size       52.291  value    7431.60 USD  HIP-3 xyz
  xyz:SKHX       size        1.897  value    1649.78 USD  HIP-3 xyz
  xyz:BRENTOIL   size          1.8  value     157.24 USD  HIP-3 xyz
  xyz:ANT        size        -7.24  value    1128.21 USD  HIP-3 xyz
```

`inspect` lists HIP-3 positions next to default perpetuals (mainnet, 28 Dec 2026):

```text
Leader 0x654086857e1fad6dcf05cf6695cce51ea3984268 (mainnet)
Account value 43,042.06 USD   Position notional 3,383.23 USD   Margin used 338.32 USD   Withdrawable 42,583.29 USD

Open perpetual positions (7, including 4 on HIP-3 builder DEXs)
Coin          Side      Size     Entry  Value (USD)  Leverage   Unrealised PnL
------------  -----  -------  --------  -----------  ---------  --------------
xyz:NVDA      long    66.286   142.121     9,421.23  10x cross            0.56
HYPE          long     25.89   69.4698     1,798.91  10x cross            0.34
xyz:SKHX      long     1.897   870.205     1,649.90  10x cross           -0.88
BTC           long   0.02801  49,130.7     1,375.83  10x cross           -0.32
xyz:ANT       short     7.24  155.7132     1,128.35  10x cross           -0.99
ETH           short   0.1324  1,576.21       208.48  10x cross            0.21
xyz:BRENTOIL  long       1.8   87.4996       157.23  20x cross           -0.27

Recent fills (6 of 2000 returned)
Time                     Coin             Direction      Size     Price  Notional (USD)  Closed PnL
-----------------------  ---------------  ----------  -------  --------  --------------  ----------
2026-12-28 00:10:14 UTC  BTC              Close Long  0.00439  49,120.0          215.64       -0.05
2026-12-28 00:10:13 UTC  BTC              Close Long  0.00061  49,120.0           29.96       -0.01
2026-12-28 00:10:13 UTC  xyz:ANT (HIP-3)  Open Short     5.92     155.7          921.74        0.00
2026-12-28 00:10:13 UTC  xyz:ANT (HIP-3)  Open Short     0.08     155.7           12.46        0.00
2026-12-28 00:10:08 UTC  BTC              Close Long    0.005  49,122.0          245.61       -0.04
2026-12-28 00:10:08 UTC  xyz:ANT (HIP-3)  Open Short     0.08    155.74           12.46        0.00
```

Dry-run replay with a coin filter that mixes default perpetuals and HIP-3 markets. `XYZ:NVDA` and `xyz:skhx` are resolved to `xyz:NVDA` and `xyz:SKHX`:

```bash
node dist/cli.js mirror --leader 0x654086857e1fad6dcf05cf6695cce51ea3984268 --replay 30 --sizing fixed --fixed-usd 100 --max-notional 250 --coins BTC,ETH,XYZ:NVDA,xyz:skhx
```

```text
Leader 0x654086857e1fad6dcf05cf6695cce51ea3984268 (mainnet)
Follower none, simulated from a flat start
Mode: dry-run
Markets: 177 default perpetuals and 214 HIP-3 perpetuals across 10 builder DEXs
Sizing: fixed 100.00 USD per opening order
Guards: max 250.00 USD per trade   allow BTC, ETH, xyz:NVDA, xyz:SKHX   IOC slippage 50 bps

Leader and follower positions at start
Coin          Leader size  Follower size
------------  -----------  -------------
BTC               -0.1585              0
ETH               -0.1324              0
HYPE                18.73              0
xyz:ANT             -7.24              0
xyz:BRENTOIL          1.8              0
xyz:NVDA           52.291              0
xyz:SKHX            1.897              0

Replaying 30 recent fills across 1 leader wallet in dry-run mode.

[00:10:01.047] [0x6540...4268] Close Long: sell 0.00038 BTC at 49,147.0 (18.68 USD) [replay]
  [0x6540...4268] skip close: follower holds no BTC position to reduce
[00:10:03.484] [0x6540...4268] Open Long: buy 7.5 HYPE at 69.507 (521.30 USD) [replay]
  [0x6540...4268] skip open: HYPE is filtered out by the coin allowlist or denylist
[00:10:07.465] [0x6540...4268] Close Long: sell 0.00619 BTC at 49,151.0 (304.24 USD) [replay]
  [0x6540...4268] skip close: follower holds no BTC position to reduce
[00:10:07.465] [0x6540...4268] Close Long: sell 0.005 BTC at 49,151.0 (245.76 USD) [replay]
  [0x6540...4268] skip close: follower holds no BTC position to reduce
[00:10:08.124] [0x6540...4268] Open Long: buy 1.07 xyz:NVDA at 142.12 (152.07 USD) [replay]
  [0x6540...4268] [dry-run] mirror buy 0.703 xyz:NVDA IOC at 142.84 (99.91 USD). fixed 100 USD
[00:10:08.458] [0x6540...4268] Open Short: sell 0.08 xyz:ANT at 155.74 (12.46 USD) [replay]
  [0x6540...4268] skip open: xyz:ANT is filtered out by the coin allowlist or denylist
[00:10:08.724] [0x6540...4268] Close Long: sell 0.005 BTC at 49,122.0 (245.61 USD) [replay]
  [0x6540...4268] skip close: follower holds no BTC position to reduce
[00:10:13.013] [0x6540...4268] Open Short: sell 6 xyz:ANT at 155.7 (934.20 USD) [replay]
  [0x6540...4268] skip open: xyz:ANT is filtered out by the coin allowlist or denylist
[00:10:13.826] [0x6540...4268] Close Long: sell 0.005 BTC at 49,120 (245.60 USD) [replay]
  [0x6540...4268] skip close: follower holds no BTC position to reduce
[00:10:14.936] [0x6540...4268] Close Long: sell 3.515 xyz:NVDA at 142.16 (499.69 USD) [replay]
  [0x6540...4268] skip close: partial close of 5.30 USD is below the 10 USD minimum order value
[00:10:15.343] [0x6540...4268] Close Long: sell 0.00049 BTC at 49,117.0 (24.07 USD) [replay]
  [0x6540...4268] skip close: follower holds no BTC position to reduce
[00:10:16.049] [0x6540...4268] Close Long: sell 0.005 BTC at 49,114 (245.57 USD) [replay]
  [0x6540...4268] skip close: follower holds no BTC position to reduce
[00:10:16.292] [0x6540...4268] Long > Short: sell 0.02764 BTC at 49,114.0 (1,357.51 USD) [replay]
  [0x6540...4268] skip close: follower holds no BTC position to reduce
  [0x6540...4268] [dry-run] mirror sell 0.00203 BTC IOC at 48,868 (99.70 USD). fixed 100 USD
[00:10:16.453] [0x6540...4268] Open Short: sell 0.07941 BTC at 49,114 (3,900.14 USD) [replay]
  [0x6540...4268] [dry-run] mirror sell 0.00203 BTC IOC at 48,868 (99.70 USD). fixed 100 USD
[00:10:17.759] [0x6540...4268] Close Long: sell 10.48 xyz:NVDA at 142.14 (1,489.63 USD) [replay]
  [0x6540...4268] [dry-run] mirror sell 0.117 xyz:NVDA IOC at 141.42 reduce-only (16.63 USD). closes 16.7% of the follower position
[00:10:18.079] [0x6540...4268] Close Long: sell 0.17 HYPE at 69.482 (11.81 USD) [replay]
  [0x6540...4268] skip close: HYPE is filtered out by the coin allowlist or denylist
[00:10:20.987] [0x6540...4268] Open Short: sell 0.06897 BTC at 49,108.0 (3,386.98 USD) [replay]
  [0x6540...4268] [dry-run] mirror sell 0.00203 BTC IOC at 48,862 (99.69 USD). fixed 100 USD
[00:10:20.987] [0x6540...4268] Open Short: sell 0.005 BTC at 49,108.0 (245.54 USD) [replay]
  [0x6540...4268] [dry-run] mirror sell 0.00203 BTC IOC at 48,862 (99.69 USD). fixed 100 USD
[00:10:21.922] [0x6540...4268] Close Long: sell 6.99 HYPE at 69.466 (485.57 USD) [replay]
  [0x6540...4268] skip close: HYPE is filtered out by the coin allowlist or denylist

Summary (dry-run, 1 leader wallet): 19 leader perpetual fills, 6 mirror orders simulated, 14 skipped, 0 rejected.
Follower positions at end: xyz:NVDA 0.586, BTC -0.00812
Dry-run: no orders were submitted. Add --live to place mirror orders.
```

## How mirroring works

### Data sources

- **Live mode** uses WebSockets, with no polling. The bot subscribes to one `userFills` stream per leader wallet and to `allMids` for current mid prices, all on a single `WebsocketClient`. The default `allMids` feed leaves out HIP-3 mids, so the bot also subscribes to `allMids` for each HIP-3 DEX. New leader fills are buffered for 400 ms so partial fills of the same order can be merged, then processed one at a time in fill time order.
- **Replay mode** (`--replay`) reads each leader's recent fills once with `RestClient.getUserFills`.
- **Startup** reads perpetual market metadata for the default DEX and every HIP-3 builder DEX (`getPerpDexs` and `getPerpAssetContexts`), each leader's account summary on every DEX and, when a follower address is known, the follower's account summary on every DEX through `RestClient`. Coin filters are resolved to canonical coin names with `RestClient.resolveAsset`.
- **Discovery** (`leaders`) reads Hyperliquid's public stats feeds for the leaderboard and vaults.

### Which fills are copied

1. Each leader fill is classified from its `startPosition`, side and size as an open, a close or a flip.
2. Partial fills of the same leader order (same order id, coin, side and direction) are merged per wallet, keeping the earliest start position and a size weighted average price.
3. Spot fills are ignored. Perpetual fills on the default DEX and on HIP-3 builder DEXs (names such as `xyz:NVDA`) are mirrored. Delisted perpetuals are skipped.
4. Opening legs are sized by equity ratio, multiplier or fixed USD notional (using per-wallet overrides when configured), then capped by the global per trade, per position and leverage guards. Orders below 10 USD are skipped.
5. Closing legs close the same share of the follower position that the leader closed, as reduce-only orders. A partial close below 10 USD is skipped, and a full close is sent even when it is small. A close is skipped when the follower holds no position in that coin or holds the opposite side.
6. A flip is processed as a full close followed by an open in the new direction.

### Sizing modes

| Mode | Opening order size | Notes |
| --- | --- | --- |
| `equity` | leader fill size x (follower equity / leader equity) x multiplier | Follower equity is read from the follower account, or taken from `--follower-equity` in a dry-run. Leader equity is read at start. |
| `multiplier` | leader fill size x multiplier | Needs no equity data. |
| `fixed` | `fixedUsd` / leader fill price | Every opening order targets the same USD notional, whatever the leader's size. |

Closing orders ignore the sizing mode and use the share of the leader position that was closed.

### Position sync

With `--sync`, once every leader subscription has sent its snapshot (or before a replay), the bot computes a target follower position per coin. For each leader that allows the coin, the target adds the leader position scaled by that leader's sizing: equity ratio times multiplier, the multiplier, or `fixedUsd` divided by the mid price for fixed sizing. The target is capped by `--max-position`, and the bot sends the difference between the target and the current follower position, subject to the other guards and the 10 USD minimum.

### Order format

Mirror orders are IOC limit orders. Sizes are rounded down to the market's `szDecimals`, and prices follow Hyperliquid's tick rules (up to 5 significant figures), rounded up for buys and down for sells so the slippage allowance is kept.

## Troubleshooting and FAQ

**`Equity sizing needs the follower equity`**. Equity sizing needs a follower address (`--follower` or `HYPERLIQUID_ACCOUNT_ADDRESS`) or `--follower-equity <USD>` for a dry-run. Otherwise pass `--sizing multiplier` or `--sizing fixed --fixed-usd <USD>`.

**`--leader must be a 42 character hex address starting with 0x`**. Addresses are `0x` followed by 40 hex characters. Shortened addresses such as `0x6540...4268` are display tags only.

**`Use only one of --leader, --leaders or --config`**. Pick a single way to name the leaders.

**`--replay only runs in dry-run mode`**. Remove `--live`, or drop `--replay` to follow live fills.

**`--live needs the follower account`**. Pass `--follower 0x...` or set `HYPERLIQUID_ACCOUNT_ADDRESS` to the main account address, which is different from the API wallet address.

**`HYPERLIQUID_PRIVATE_KEY is required with --live`**. Set the API wallet key in `.env` or the environment. Dry-runs never need it.

**The mirror prints nothing after subscribing**. Only fills that arrive after the subscription starts are mirrored, so a quiet leader produces no output. Use `--replay <N>` to see how recent fills would have been mirrored, or `inspect` to check when the leader last traded.

**Many lines say `skip close: follower holds no ... position to reduce`**. The follower started flat, so leader closes of positions opened earlier have nothing to reduce. Add `--sync` to open the follower's share of the leaders' current positions at start.

**Orders are skipped as below the 10 USD minimum order value**. Hyperliquid rejects orders under 10 USD. Raise the multiplier, `--fixed-usd` or the follower equity, or accept that small leader fills are skipped.

**`skip: <coin> is not an active HIP-3 perpetual on this network (delisted or unknown builder market)`**. The builder market is delisted or not listed on this network, so there is no market to mirror it on.

**`Coin filter: "PURR/USDC" is the spot market PURR/USDC`**. Coin filters accept perpetuals and HIP-3 markets only, because spot fills are not mirrored. Use names such as `BTC`, `kPEPE` or `xyz:NVDA`.

**`Coin filter: Unknown Hyperliquid symbol "..."`**. The coin filter names a market that does not exist. Check the spelling, for example `kPEPE` or `xyz:TSLA`.

**A live mirror order shows `rejected`**. The exchange response is printed next to the order, for example when an IOC order could not fill within the slippage allowance or margin was insufficient. The bot logs it and continues with the next fill.

**Does the bot need the leader's permission?** No. Leader positions and fills are public on Hyperliquid, and the leader address is only read.

**Can I mirror spot trades?** No. Spot fills are counted in the summary as ignored.

**Can I mirror HIP-3 builder markets?** Yes. Fills and positions on HIP-3 builder DEXs, such as `xyz:NVDA` or `xyz:TSLA`, are mirrored with the same sizing and guards as default perpetuals. Equity sizing and the leverage guard use the default perpetual account value. Use `--coins xyz:NVDA` or `--exclude-coins xyz:NVDA` to filter builder markets.

## Security

- Use a dedicated Hyperliquid API Wallet (Agent Wallet) for `HYPERLIQUID_PRIVATE_KEY`. API wallets can trade on behalf of your account and have no withdrawal permissions, so a leaked API wallet key cannot withdraw funds.
- Set `HYPERLIQUID_ACCOUNT_ADDRESS` to the main account address. The API wallet signs orders, and the main account is the follower whose positions are mirrored.
- Never use your main wallet private key, and never commit `.env` or share private keys. `.gitignore` excludes `.env` and `.env.*` apart from `.env.example`.
- `mirror` is a dry-run by default. Review the dry-run output, including `--replay` and `--sync`, before adding `--live`.
- Use `--testnet` to check that mirror orders are signed and submitted as expected without risking real money. Testnet uses free test funds and its own order books, so fills there differ from mainnet.
- Mirroring repeats other wallets' order flow on your account. Set `--max-notional`, `--max-position` and `--max-leverage`, and consider `--coins`, `--max-slippage-bps` and `--max-daily-loss-usd`, to match the margin you want to commit.

## Development

```bash
npm run typecheck           # strict TypeScript checks
npm run typecheck:examples  # strict checks for examples/
npm run build               # compile to dist/
npm test                    # unit tests with node:test
```

The unit tests cover leaderboard and vault discovery, multi-wallet JSON config parsing, per-wallet sizing overrides, fill classification, flip splitting, partial fill merging, the three sizing modes, the minimum order value, the notional, position and leverage guards, coin filters, the live max slippage guard, the UTC daily loss circuit breaker, reduce-only closes and CLI argument parsing.

## Resources

- [`@siebly/hyperliquid-api` on GitHub](https://github.com/sieblyio/hyperliquid-api)
- [`@siebly/hyperliquid-api` on npm](https://www.npmjs.com/package/@siebly/hyperliquid-api)
- [Hyperliquid TypeScript SDK docs](https://docs.siebly.com/hyperliquid/)
- [Siebly](https://siebly.com/)
- [Siebly SDK overview](https://siebly.io/)
- [Siebly blog](https://blog.siebly.io/)
- Video walkthrough: [Hyperliquid Copy Trading Bot in TypeScript: SDK Tutorial](https://youtu.be/o0TxrzS1SGw)

## Licence

[MIT](LICENSE)
