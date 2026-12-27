# hyperliquid-copy-trading-bot

Copy trade any public Hyperliquid `0x...` wallet, whale address, leaderboard trader or public vault in real time with TypeScript. No leader API key or opt-in is required: Hyperliquid exposes every wallet's positions and live `userFills` WebSocket stream publicly, so any public on-chain address can be inspected and mirrored immediately.

![Hyperliquid Copy Trading Bot Demo](assets/demo.gif)

Built on [`@siebly/hyperliquid-api`](https://www.npmjs.com/package/@siebly/hyperliquid-api), the leading community maintained open-source SDK for Hyperliquid ([Hyperliquid TypeScript SDK docs](https://docs.siebly.com/hyperliquid/)).

Mirror orders run in dry-run mode by default so you can watch how single or multi-wallet mirroring behaves before submitting any order. Add `--live` when you are ready to trade.

## Quick start (3 steps)

### 1. Discover active public wallets or vaults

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
node dist/cli.js inspect --leader 0x81d96d76e102f628fc2a4ce149ddab2c7ceef04d --fills 6
```

### 3. Mirror one or many public wallets (dry-run by default)

```bash
# Single public wallet
node dist/cli.js mirror --leader 0x654086857e1fad6dcf05cf6695cce51ea3984268 --follower-equity 10000 --max-notional 250

# Multiple public wallets in one process
node dist/cli.js mirror --leaders 0x654086857e1fad6dcf05cf6695cce51ea3984268,0x3d21e3d9af7ca1d76305c9eb2fb510b7af920659 --sizing fixed --fixed-usd 100 --max-notional 250

# Multi-wallet watchlist with per-wallet labels, sizing and coin filters
node dist/cli.js mirror --config wallets.example.json --max-notional 250 --max-position 1000
```

Add `--live` (with `HYPERLIQUID_PRIVATE_KEY` and `HYPERLIQUID_ACCOUNT_ADDRESS`) to submit real IOC mirror orders.

## Features

- **Copy any public on-chain address**: pass any Hyperliquid wallet, whale address, leaderboard trader or vault `0x...` address with no leader API key or opt-in.
- **Built-in wallet discovery**: `leaders` queries Hyperliquid's public leaderboard and vaults feeds, filters by `--min-account-value`, sorts by PnL, ROI, volume or account value, and prints ready-to-run `inspect` and `mirror` commands.
- **Multi-wallet mirroring**: watch a comma separated list with `--leaders` or a JSON watchlist with `--config wallets.json` (per-wallet labels, sizing and coin filters) on one `WebsocketClient` with shared global risk guards.
- **Leader inspection**: `inspect` shows any public wallet's account equity, open perpetual positions and recent fills, as a table or as JSON.
- **Partial fills merged**: partial fills of the same leader order are merged per wallet into one mirror order.
- **Opens, closes and flips**: opening fills are mirrored proportionally. Closing fills close the same share of the follower position as the leader closed, as reduce-only orders. A fill that flips the leader position is split into a close and an open.
- **Three sizing modes**: equity ratio (follower equity divided by leader equity), a multiplier of the leader fill size, or a fixed USD notional per opening order.
- **Global risk guards**: maximum notional per trade, maximum position notional per coin, maximum account leverage, per-coin allowlist and denylist (`--coins` / `--exclude-coins`), live mid max slippage guard (`--max-slippage-bps`), UTC daily loss circuit breaker (`--max-daily-loss-usd`), and the 10 USD minimum order value.
- **Position sync and replay**: `--sync` aligns the follower with the combined target positions of all tracked leaders at start. `--replay <N>` runs the last N fills per wallet through the same mirroring logic in dry-run mode.
- **Dry-run by default**: mirror orders are logged with each leader's tag, size, IOC limit price and notional. `--live` places IOC limit orders with `RestClient`.
- **Follower status**: `status` shows the follower account's equity, positions and open orders.
- **Mainnet and testnet**: add `--testnet` to any command.

## Requirements

- Node.js 20 or newer

Run commands with `node dist/cli.js` or run `npm link` once to expose the `hl-copy` command globally.

## Configuration

Copy `.env.example` to `.env` and fill in the values you need. `leaders`, `inspect`, `status` and dry-run `mirror` need no private key.

| Variable | Used by | Description |
| --- | --- | --- |
| `HYPERLIQUID_PRIVATE_KEY` | `mirror --live` | Private key of a dedicated Hyperliquid API Wallet (Agent Wallet). |
| `HYPERLIQUID_ACCOUNT_ADDRESS` | `mirror`, `status` | Public address of the main account the API wallet trades for. This is the follower account. |
| `COPY_COINS` | `mirror` | Optional comma separated coin allowlist (overridden by `--coins` or `--allow`). |
| `EXCLUDE_COINS` | `mirror` | Optional comma separated coin denylist (overridden by `--exclude-coins` or `--deny`). |
| `MAX_SLIPPAGE_BPS` | `mirror` | Optional maximum adverse move in basis points between the leader fill price and the live mid price (overridden by `--max-slippage-bps`). |
| `MAX_DAILY_LOSS_USD` | `mirror` | Optional daily realised loss limit in USD that pauses new mirror entries until 00:00 UTC (overridden by `--max-daily-loss-usd`). |

### Multi-wallet config (`wallets.json`)

Pass `--config wallets.json` to monitor and mirror several public addresses in one process, each with its own label, sizing and coin filters. See [`wallets.example.json`](wallets.example.json):

```json
[
  {
    "address": "0x85ecf584f25db6f146718b86d493e33c5af72052",
    "label": "top-whale",
    "multiplier": 0.5,
    "allow": ["BTC", "ETH", "SOL"]
  },
  {
    "address": "0x010461c14e146ac35fe42271bdc1134ee31c703a",
    "label": "hlp-vault",
    "fixedUsd": 150,
    "deny": ["DOGE", "kPEPE"]
  }
]
```

Each entry accepts `address` (required public `0x...` address) and optional `label`, `sizing` (`equity`, `multiplier` or `fixed`), `multiplier`, `fixedUsd`, `allow` and `deny`. Global CLI risk guards (`--max-notional`, `--max-position`, `--max-leverage`, `--max-slippage-bps`, `--max-daily-loss-usd`, `--slippage-bps`) apply across all tracked wallets.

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

### leaders

```bash
node dist/cli.js leaders --window day --sort volume --limit 5
node dist/cli.js leaders --source vaults --window month --min-account-value 500000 --limit 5
node dist/cli.js leaders --window week --sort roi --min-account-value 100000 --json
```

Example output:

```text
Top Hyperliquid leaderboard wallets (mainnet, window: day, sorted by: volume)

#  Name  Public address                              Account value  PnL (USD)     ROI   Volume
-  ----  ------------------------------------------  -------------  ---------  ------  -------
1  -     0x7839e2f2c375dd2935193f2736167514efff9916         15.75M    101.30K  +0.68%  403.19M
2  -     0x85ecf584f25db6f146718b86d493e33c5af72052         58.92M     59.93K  +0.12%  253.54M
3  -     0x87f9cd15f5050a9283b8896300f7c8cf69ece2cf        101.96M      1.48M  +1.43%  249.80M
4  -     0x399965e15d4e61ec3529cc98b7f7ebb93b733336         21.18M     45.96K  +0.21%  234.46M
5  -     0xecb63caa47c7c4e77f60f1ce858cf28dc2b82b00         78.65M      1.59M  +2.93%  225.30M

Next steps (any public 0x address works, no leader API key needed):
  Inspect: hl-copy inspect --leader 0x7839e2f2c375dd2935193f2736167514efff9916
  Mirror:  hl-copy mirror --leader 0x7839e2f2c375dd2935193f2736167514efff9916 --follower-equity 10000 --max-notional 250
  Multi:   hl-copy mirror --leaders 0x7839e2f2c375dd2935193f2736167514efff9916,0x85ecf584f25db6f146718b86d493e33c5af72052 --follower-equity 10000 --max-notional 250
```

### inspect

```bash
node dist/cli.js inspect --leader 0x81d96d76e102f628fc2a4ce149ddab2c7ceef04d --fills 6
node dist/cli.js inspect --leader 0xYourLeaderAddress --json --testnet
```

Example output:

```text
Leader 0x81d96d76e102f628fc2a4ce149ddab2c7ceef04d (mainnet)
Account value 7,076.41 USD   Position notional 232,502.50 USD   Margin used 7,076.41 USD   Withdrawable 0.00 USD

Open perpetual positions (1)
Coin  Side  Size     Entry  Value (USD)  Leverage      Unrealised PnL
----  ----  ----  --------  -----------  ------------  --------------
BTC   long   5.0  46,624.0   232,502.50  30x isolated         -617.50

Recent fills (6 of 2000 returned)
Time                     Coin  Direction     Size     Price  Notional (USD)  Closed PnL
-----------------------  ----  ---------  -------  --------  --------------  ----------
2026-12-20 08:14:23 UTC  BTC   Open Long  0.76385  46,624.0       35,613.74        0.00
2026-12-20 08:14:23 UTC  BTC   Open Long   0.0003  46,624.0           13.99        0.00
2026-12-20 08:14:23 UTC  BTC   Open Long     0.88  46,624.0       41,029.12        0.00
2026-12-20 08:14:23 UTC  BTC   Open Long  0.71469  46,624.0       33,321.71        0.00
2026-12-20 08:14:23 UTC  BTC   Open Long   1.1582  46,624.0       53,999.92        0.00
2026-12-20 08:14:23 UTC  BTC   Open Long  0.75068  46,624.0       34,999.70        0.00
```

### mirror (multi-wallet dry-run on live mainnet feeds)

```bash
node dist/cli.js mirror --config wallets.json --max-notional 250
```

Example output from live mainnet `userFills` streams across two public wallets:

```text
Leaders (2 public wallets on mainnet, from wallets.json)
Follower none, simulated from a flat start
Mode: dry-run
Guards: max 250.00 USD per trade   IOC slippage 50 bps

Tag       Public address                              Equity (USD)  Sizing            Coins                      Open pos
--------  ------------------------------------------  ------------  ----------------  -------------------------  --------
trader-a  0x654086857e1fad6dcf05cf6695cce51ea3984268     27,553.55  fixed 150.00 USD  allow BTC, ETH, SOL, HYPE         3
trader-b  0x3d21e3d9af7ca1d76305c9eb2fb510b7af920659     34,066.32  fixed 100.00 USD  deny DOGE, kPEPE                 10

Watching 2 public leader wallets on mainnet. Press Ctrl+C to stop.

Subscribed to [trader-a] userFills feed (1/2). Earlier fills in the snapshot are skipped.
Subscribed to [trader-b] userFills feed (2/2). Earlier fills in the snapshot are skipped.

[09:23:03.949] [trader-a] Open Long: buy 0.6792 ETH at 1,548.7 (1,051.88 USD)
  [trader-a] [dry-run] mirror buy 0.0968 ETH IOC at 1,556.5 (149.91 USD). fixed 150 USD
[09:23:08.057] [trader-a] Close Short: buy 0.00248 BTC at 46,448.0 (115.19 USD)
  [trader-a] skip close: follower holds no BTC position to reduce

Stopping the mirror...

Summary (dry-run, 2 leader wallets): 3 leader perpetual fills, 1 mirror order simulated, 2 skipped, 0 rejected.
  [trader-a] 3 fills, 1 mirrored, 2 skipped, 0 rejected
  [trader-b] 0 fills, 0 mirrored, 0 skipped, 0 rejected
Follower positions at end: ETH 0.0968
Dry-run: no orders were submitted. Add --live to place mirror orders.
```

The snapshot sent when each wallet subscription starts lists earlier fills. The bot marks them as seen and mirrors only fills that arrive afterwards. Use `--sync` to align with the tracked leaders' current positions at start.

### mirror (replay with position sync)

```bash
node dist/cli.js mirror --leader 0x81d96d76e102f628fc2a4ce149ddab2c7ceef04d --sizing multiplier --multiplier 0.2 --sync --replay 25
```

`--replay` also works with `--leaders` and `--config`, merging recent fills chronologically across all configured wallets.

### mirror (live)

```bash
# Check mirror order flow on Hyperliquid testnet first
node dist/cli.js mirror --leader 0xYourLeaderAddress --follower 0xYourAccountAddress --sizing multiplier --multiplier 0.1 --max-notional 100 --testnet --live

# Mirror multiple public wallets on mainnet with risk guards
node dist/cli.js mirror --config wallets.json --follower 0xYourAccountAddress --max-notional 250 --max-position 1000 --max-leverage 3 --live
```

Live mode needs `HYPERLIQUID_PRIVATE_KEY` and the follower account. Each mirror order is an IOC limit order priced from the leader fill price plus the slippage allowance (`--slippage-bps`, default 50). Closing orders are reduce-only. The bot tracks follower positions from the account state at start and from its own filled mirror orders.

### Risk controls (v1.1.0)

Three optional risk guards can be set via CLI flags or environment variables (CLI flags take precedence):

- **Coin allowlist and denylist** (`--coins BTC,ETH` / `COPY_COINS`, `--exclude-coins MEME1,MEME2` / `EXCLUDE_COINS`): filter leader fills before mirroring so only chosen liquid perpetuals are followed. When both are set, the denylist takes precedence. Existing `--allow` and `--deny` flags remain supported.
- **Max slippage guard** (`--max-slippage-bps <BPS>` / `MAX_SLIPPAGE_BPS`): subscribes to Hyperliquid's live `allMids` WebSocket feed and compares the current mid price against the leader's fill price before opening a mirror order. If the market has already moved more than `maxSlippageBps` against the follower (higher for buys, lower for sells), the entry is skipped. Favourable moves and reduce-only closes are never blocked.
- **Daily loss circuit breaker** (`--max-daily-loss-usd <USD>` / `MAX_DAILY_LOSS_USD`): tracks cumulative realised PnL on mirrored closes for the current UTC day. Once daily realised losses reach or exceed the configured USD limit, new mirror entries are paused with a logged reason until 00:00 UTC. Reduce-only closes stay active so open follower positions can still exit when a leader closes.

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

## How mirroring works

1. Each leader fill is classified from its `startPosition`, side and size as an open, a close or a flip.
2. Partial fills of the same leader order are merged per wallet, keeping the earliest start position and a size weighted average price.
3. Opening legs are sized by equity ratio, multiplier or fixed USD notional (using per-wallet overrides when configured), then capped by the global per trade, per position and leverage guards. Orders below 10 USD are skipped.
4. Closing legs close the same share of the follower position that the leader closed, as reduce-only orders. A partial close below 10 USD is skipped, and a full close is sent even when it is small.
5. Coins on builder deployed perpetual markets and spot fills are skipped, because the bot mirrors the default perpetual markets.

## Security

- Use a dedicated Hyperliquid API Wallet (Agent Wallet) for `HYPERLIQUID_PRIVATE_KEY`. API wallets can trade on behalf of your account and have no withdrawal permissions.
- Never use your main wallet private key, and never commit `.env` or share private keys.
- `mirror` is a dry-run by default. Review the dry-run output before adding `--live`.
- Use `--testnet` to check that mirror orders are signed and submitted as expected without risking real money. Testnet uses free test funds and its own order books, so fills there differ from mainnet.
- Copy trading follows other wallets' decisions. Set `--max-notional`, `--max-position` and `--max-leverage` to match the margin you want to commit.

## Development

```bash
npm run typecheck   # strict TypeScript checks
npm run build       # compile to dist/
npm test            # unit tests with node:test
```

The unit tests cover leaderboard and vault discovery, multi-wallet JSON config parsing, per-wallet sizing overrides, fill classification, flip splitting, partial fill merging, the three sizing modes, the minimum order value, the notional, position and leverage guards, coin filters, the live max slippage guard, the UTC daily loss circuit breaker, reduce-only closes and CLI argument parsing.

## Resources

- [`@siebly/hyperliquid-api` on npm](https://www.npmjs.com/package/@siebly/hyperliquid-api)
- [Hyperliquid TypeScript SDK docs](https://docs.siebly.com/hyperliquid/)
- [Siebly](https://siebly.com/)
- [Siebly SDK overview](https://siebly.io/)
- [Siebly blog](https://blog.siebly.io/)
- Video walkthrough: [Hyperliquid Copy Trading Bot in TypeScript: SDK Tutorial](https://youtu.be/o0TxrzS1SGw)

## Licence

[MIT](LICENSE)
