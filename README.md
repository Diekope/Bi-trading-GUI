# bi-trading

Dark trading terminal and backtester. Hyperliquid candles are live on the
right; the left column tracks the current Polymarket five-minute BTC up/down
market. A strategy builder and a backtest engine live in the same app, and the
Polymarket side backtests bets on the real past five-minute markets.

![The terminal: the Polymarket BTC up/down column on the left, live Hyperliquid candles on the right](docs/images/terminal.png)

## Quick start

```sh
uv sync                  # PySide6, httpx, websockets, numpy, pyarrow
uv run bi-trading        # the whole app, the hub: Home, Live, Builder, Backtest, Settings
```

The GUI opens with no credentials, network access or wallet keys. Optional
extras:

```sh
uv sync --extra venues                  # Hyperliquid / Polymarket SDKs, to place orders
uv sync --extra native                  # the Rust backtest walk (needs a Rust toolchain)
uv sync --extra ml                      # scikit-learn + torch, to train models in the ML builder
uv sync --extra venues --extra native --extra ml   # all; `uv sync` is exact, so name every extra
```

### The web version

```sh
uv run bi-trading --web             # then open http://localhost:8000  (--port 8080 to change it)
```

The same screens run in a browser, on the real engine, through a small local server (127.0.0.1 only, Ctrl+C stops it). Open the address it prints, not a file. Backtests read the candles of the desktop app's data folder (Settings -> Data folder, or `BI_TRADING_DATA=/path/to/candles`). The ML screens need `uv sync --extra ml`. `uv run python web/serve.py` does the same. Details and every screen: [web/README.md](web/README.md).

What the web version adds:

- **Backtest figures:** daily annualised Sharpe, average profit per position, and on Polymarket the current, best winning and worst losing streaks. Hover a figure for its meaning.
- **Max equity** (10,000 by default): stakes are sized on `min(equity, cap)` and the profit above it is set aside, so gains do not compound into sizes no market would fill.
- **Polymarket max buy price:** no bet when the fill would be dearer.
- **Live:** the armed strategy's signal (UP, DOWN, none) beside the fair price; paper Auto-bet fills after a random 100 to 400 ms.
- **A reload carries on:** settings, Auto-bet and a running backtest are kept. It always comes back in PAPER.

A backtest is not a forecast: the Polymarket price history holds a few last-trade samples per market, not the order book, so check a rule in paper trading before trusting its figures.

The app launches as a whole with one command, `bi-trading` (also `python -m bi_trading`). Its views are Home, Live, Builder, Backtest, ML, Logs and Settings.

## Orders are dry-run by default

Buy / Sell and the Polymarket bet buttons only keep a paper position until you
turn on **Place real orders** in Settings → Trading defaults *and* the venue is
connected. Even then an order waits for a confirm dialog and is capped by the
max stake. Private keys live in the macOS Keychain, never in `settings.json`.
Details: [docs/configuration.md](docs/configuration.md).

## What's inside

| Area | What it is | Details |
| --- | --- | --- |
| Terminal | Live candle cards, overlays, search over 377 markets, the Polymarket 5m column | [docs/terminal.md](docs/terminal.md) |
| Strategy builder | Drag-and-drop formula builder, rules, code view, saved strategies; on Polymarket three rules (bet UP, bet DOWN, cash out) | [docs/strategy-builder.md](docs/strategy-builder.md) |
| Formulas | The entry/exit formula language and its evaluator | [docs/formulas.md](docs/formulas.md) |
| Backtest | Candle store and download, run controls, results, playback; a trade is never held through a data gap, coarse bars sit on the clock, entries fill at the next open and gapped stops at the open, the random baseline is 100 runs through the same walk, and the results say how far to trust them (t-stat, yearly Sharpe, costs at 2x, by year, venue check) | [docs/backtest.md](docs/backtest.md) |
| Backtest audit | What still keeps the backtest from being viable, by importance, with what is fixed | [docs/backtest-audit.md](docs/backtest-audit.md), [html](docs/backtest-audit.html) |
| ML strategies | Train a model (boosting, forest, MLP or your own network), trade its P(up) as `model_p`; a locked final hold-out scored once, with the models tried counted | [docs/ml.md](docs/ml.md) |
| Polymarket backtest | The Backtest view on the Polymarket venue: bet UP or DOWN on past five-minute markets with real downloaded prices (a simulated fair price where none exists), cash out early or settle; rules mix Binance candles with `up_price`, `down_price`, `minute`, `seconds_left` | [docs/polymarket-backtest.md](docs/polymarket-backtest.md) |
| Logs | The trading record: orders, fills, signals, warnings, with the why | [docs/logs.md](docs/logs.md) |
| Configuration | Settings, trading safety, saved state, logging | [docs/configuration.md](docs/configuration.md) |
| Architecture | Why Python, source layout, data sources | [docs/architecture.md](docs/architecture.md) |

The Hyperliquid backtest simulates a spot-style BTC position on Binance candles, not a
perp (see [What this backtest is not](docs/backtest.md#what-this-backtest-is-not)).
Polymarket's binary payoffs have their own backtest.

Open work is tracked in [TODO.md](TODO.md).

## Develop

```sh
uv run ruff check src tests
uv run mypy                         # the whole tree, Qt modules included
uv run pytest -q -n auto            # headless: no network, no sockets
UPDATE_GOLDEN=1 uv run pytest tests/test_visual.py   # redraw the screenshot goldens
uv run python tools/screenshots.py  # regenerate docs/images offscreen
```

Layout in one line: `src/bi_trading/` holds `data/` (feeds and candle store),
`engine/` (the Qt-free backtest), `state/` (settings, orders, runs),
`ui/` (everything Qt) and `venues/` (order adapters); `rust/bi_trading_core/`
is the optional native walk.
