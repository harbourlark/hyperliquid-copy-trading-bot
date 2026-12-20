# hyperliquid-copy-trading-bot

A TypeScript copy trading bot for Hyperliquid perpetuals, powered by [`@siebly/hyperliquid-api`](https://www.npmjs.com/package/@siebly/hyperliquid-api), the leading community maintained open-source SDK for Hyperliquid.

It inspects a leader wallet, follows the leader's `userFills` WebSocket feed, and mirrors each leader trade on a follower account with proportional sizing and risk guards. Mirror orders run in dry-run mode by default, so you can watch how the bot would trade before any order is sent. Add `--live` to place the mirror orders.

## Features

- **Leader inspection**: `inspect` shows a leader wallet's account equity, open perpetual positions and recent fills, as a table or as JSON.
- **Live mirroring**: `mirror` subscribes to the leader's `userFills` feed with `WebsocketClient` and turns each leader trade into a follower order.
- **Partial fills merged**: partial fills of the same leader order are merged into one mirror order.
- **Opens, closes and flips**: opening fills are mirrored proportionally. Closing fills close the same share of the follower position as the leader closed, as reduce-only orders. A fill that flips the leader position is split into a close and an open.
- **Three sizing modes**: equity ratio (follower equity divided by leader equity), a multiplier of the leader fill size, or a fixed USD notional per opening order.
- **Risk guards**: maximum notional per trade, maximum position notional per coin, maximum account leverage, coin allowlist or denylist, and the 10 USD minimum order value.
- **Position sync**: `--sync` aligns the follower with the leader's current positions when mirroring starts.
- **Replay**: `--replay <N>` runs the last N leader fills through the same mirroring logic in dry-run mode.
- **Dry-run by default**: mirror orders are logged with their size, IOC limit price and notional. `--live` places IOC limit orders with `RestClient`.
- **Follower status**: `status` shows the follower account's equity, positions and open orders.
- **Mainnet and testnet**: add `--testnet` to any command.

## Requirements

- Node.js 20 or newer

## Installation

```bash
git clone https://github.com/harbourlark/hyperliquid-copy-trading-bot.git
cd hyperliquid-copy-trading-bot
npm install
npm run build
npm link   # optional, makes the "hl-copy" command available globally
```

Run commands with `node dist/cli.js` or, after `npm link`, with `hl-copy`.

## Configuration

Copy `.env.example` to `.env` and fill in the values you need. `inspect`, `status` and dry-run `mirror` need no private key.

| Variable | Used by | Description |
| --- | --- | --- |
| `HYPERLIQUID_PRIVATE_KEY` | `mirror --live` | Private key of a dedicated Hyperliquid API Wallet (Agent Wallet). |
| `HYPERLIQUID_ACCOUNT_ADDRESS` | `mirror`, `status` | Public address of the main account the API wallet trades for. This is the follower account. |

## Commands

```text
hl-copy inspect --leader <0x...> [--fills <N>] [--json] [--testnet]
hl-copy mirror  --leader <0x...> [--sizing equity|multiplier|fixed] [--multiplier <X>] [--fixed-usd <USD>]
                [--follower <0x...>] [--follower-equity <USD>] [--max-notional <USD>] [--max-position <USD>]
                [--max-leverage <X>] [--allow <COINS>] [--deny <COINS>] [--slippage-bps <BPS>] [--sync]
                [--replay <N>] [--duration <SECONDS>] [--live] [--testnet]
hl-copy status  [--address <0x...>] [--json] [--testnet]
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

### mirror (dry-run on the live feed)

```bash
node dist/cli.js mirror --leader 0xYourLeaderAddress --follower-equity 50000 --max-notional 400
```

When no follower address is given, the dry-run starts from a flat follower and uses `--follower-equity` for equity sizing. Sizing defaults to the equity ratio when a follower address or `--follower-equity` is given, and to a multiplier of 1 otherwise.

Example output from the live mainnet `userFills` feed:

```text
Watching leader fills on mainnet. Press Ctrl+C to stop.

Subscribed to the leader userFills feed. Earlier fills in the snapshot are skipped.

[08:23:35.331] leader Open Long: buy 1.4545 ETH at 1,546.8 (2,249.82 USD)
  [dry-run] mirror buy 0.1758 ETH IOC at 1,554.6 (271.93 USD). equity ratio 0.1209 x multiplier 1
[08:23:55.546] leader Open Short: sell 54.23 VVV at 29.542 (1,602.06 USD)
  [dry-run] mirror sell 6.55 VVV IOC at 29.394 (193.50 USD). equity ratio 0.1209 x multiplier 1
[08:24:11.002] leader Close Short: buy 0.07 ZEC at 669.78 (46.88 USD)
  skip close: follower holds no ZEC position to reduce
[08:25:00.965] leader Close Short: buy 0.56 ZEC at 669.89 (375.14 USD) (2 partial fills merged)
  skip close: follower holds no ZEC position to reduce
[08:25:30.026] leader Open Long: buy 0.0131 ETH at 1,548.5 (20.29 USD)
  skip open: order of 2.45 USD is below the 10 USD minimum order value

Stopping the mirror...

Summary (dry-run): 11 leader perpetual fills, 2 mirror orders simulated, 9 skipped, 0 rejected.
Follower positions at end: ETH 0.1758, VVV -6.55
Dry-run: no orders were submitted. Add --live to place mirror orders.
```

The snapshot sent when the subscription starts lists earlier fills. The bot marks them as seen and mirrors only fills that arrive afterwards. Use `--sync` to align with the leader's current positions at start.

### mirror (replay with position sync)

```bash
node dist/cli.js mirror --leader 0x81d96d76e102f628fc2a4ce149ddab2c7ceef04d --sizing multiplier --multiplier 0.2 --sync --replay 25
```

Example output:

```text
Syncing follower positions with the leader
  [dry-run] mirror buy 0.2 BTC IOC at 46,710 (9,295.50 USD). multiplier 0.2

[07:52:03.638] leader Close Long: sell 3.18124 BTC at 46,547.933 (148,080.15 USD) [replay]
  [dry-run] mirror sell 0.12724 BTC IOC at 46,315 reduce-only (5,922.76 USD). closes 63.6% of the follower position
[08:14:23.173] leader Open Long: buy 5 BTC at 46,624 (233,120.00 USD) [replay]
  [dry-run] mirror buy 1 BTC IOC at 46,858 (46,624.00 USD). multiplier 0.2

Summary (dry-run): 2 leader perpetual fills, 3 mirror orders simulated, 0 skipped, 0 rejected.
Follower positions at end: BTC 1.07276
Dry-run: no orders were submitted. Add --live to place mirror orders.
```

The 25 recent fills belong to two leader orders, so they merge into two leader trades.

### mirror (live)

```bash
# Mirror on testnet first
node dist/cli.js mirror --leader 0xYourLeaderAddress --follower 0xYourAccountAddress --sizing multiplier --multiplier 0.1 --max-notional 100 --testnet --live

# Mirror on mainnet with risk guards
node dist/cli.js mirror --leader 0xYourLeaderAddress --follower 0xYourAccountAddress --max-notional 250 --max-position 1000 --max-leverage 3 --deny DOGE,kPEPE --live
```

Live mode needs `HYPERLIQUID_PRIVATE_KEY` and the follower account. Each mirror order is an IOC limit order priced from the leader fill price plus the slippage allowance (`--slippage-bps`, default 50). Closing orders are reduce-only. The bot tracks follower positions from the account state at start and from its own filled mirror orders.

### status

```bash
node dist/cli.js status --address 0xYourAccountAddress
node dist/cli.js status --json --testnet
```

## How mirroring works

1. Each leader fill is classified from its `startPosition`, side and size as an open, a close or a flip.
2. Partial fills of the same leader order are merged, keeping the earliest start position and a size weighted average price.
3. Opening legs are sized by equity ratio, multiplier or fixed USD notional, then capped by the per trade, per position and leverage guards. Orders below 10 USD are skipped.
4. Closing legs close the same share of the follower position that the leader closed, as reduce-only orders. A partial close below 10 USD is skipped, and a full close is sent even when it is small.
5. Coins on builder deployed perpetual markets and spot fills are skipped, because the bot mirrors the default perpetual markets.

## Security

- Use a dedicated Hyperliquid API Wallet (Agent Wallet) for `HYPERLIQUID_PRIVATE_KEY`. API wallets can trade on behalf of your account and have no withdrawal permissions.
- Never use your main wallet private key, and never commit `.env` or share private keys.
- `mirror` is a dry-run by default. Review the dry-run output before adding `--live`.
- Start on testnet with `--testnet` and small sizes before mirroring on mainnet.
- Copy trading follows another wallet's decisions. Set `--max-notional`, `--max-position` and `--max-leverage` to match the margin you want to commit.

## Development

```bash
npm run typecheck   # strict TypeScript checks
npm run build       # compile to dist/
npm test            # unit tests with node:test
```

The unit tests cover fill classification, flip splitting, partial fill merging, the three sizing modes, the minimum order value, the notional, position and leverage guards, coin filters, reduce-only closes and CLI argument parsing.

## Resources

- [`@siebly/hyperliquid-api` on npm](https://www.npmjs.com/package/@siebly/hyperliquid-api)
- [Hyperliquid TypeScript SDK docs](https://docs.siebly.com/hyperliquid/)
- [Siebly](https://siebly.com/)
- [Siebly SDK overview](https://siebly.io/)
- [Siebly blog](https://blog.siebly.io/)

## Licence

[MIT](LICENSE)
