# Web design sandbox

HTML/CSS/JS replica of every screen. The live screens read the venues' public feeds; Builder, Backtest, ML and the Model builder run the real engine (`src/bi_trading`) through `serve.py`; LIVE mode sends orders through the desktop app's own venue adapters. What is left of the seeded synthetic data (`synth.js`) is a labelled fallback when a feed is down, and four example strategies. No build step.

    uv run python web/serve.py      # then open http://localhost:8000

**Venue context.** The rail's top switch picks Polymarket (PM), Hyperliquid (HL) or both (`Alt+1/2/3`). Each screen adapts: Live (PM bets and edge, or HL book and trade form), Builder (variables and wording), Backtest (bet value or position value), ML, Settings, Logs. Strategy work is per venue: in "general" (both) the Builder, Backtest and ML tabs are hidden (and their routes redirect home), and Home shows a portfolio card instead. The general Live screen trades both venues: a Polymarket bet bar and a Hyperliquid order bar (size, leverage, TP, SL, Buy/Long, Sell/Short) in the footer, with each venue's open paper positions listed under its chart. The PAPER / LIVE switch (top right) chooses which book receives orders; `#portfolio` shows both books side by side, updating every 1.5 s.

Screens (hash routes, rail icons, `Ctrl/Cmd+1..8`): `#home`, `#portfolio`, `#live`, `#builder` (rules / formula / code, results overview and compare), `#backtest` (overview and trades), `#logs`, `#ml`, `#model`, `#settings`.

- `styles.css`: tokens from `src/bi_trading/ui/theme_colors.py` (terminal, builder, backtest) and `palette.py` (hub, logs, ML, settings, via `body.hub`).
- `views.js`: one entry per screen. `chart.js`: canvas drawing. `app.js`: router.
- Controls with `data-set="key=value"` or `data-flip="key"` change shared state and re-render.

Fonts (Inter, JetBrains Mono) are copied from `src/bi_trading/ui/assets/` into `web/assets/`.

## The engine

`serve.py` answers `/api/...` with `engine_api.py`, which calls the same Qt-free code as the desktop app. Run it with `uv run` so `bi_trading` and numpy are importable.

| Route | What it does |
| --- | --- |
| `GET /api/status` | candles and Polymarket prices on disk, and the data folder |
| `GET /api/strategies`, `POST /api/strategies` | the saved strategies, the same file as the desktop app (`~/.config/bi-trading/strategies.json`, or `BI_TRADING_STRATEGIES`) |
| `POST /api/parse` | checks a rule; the Builder shows the verdict as you type |
| `POST /api/backtest` | the Hyperliquid-style run (`formula_eval.backtest`) over Binance 1m candles, resampled to 1m to 4h |
| `POST /api/backtest/polymarket` | the binary run (`engine.binary.run_binary`) over the past five-minute markets, with the always-UP and always-DOWN baselines |

- **Data.** The candle store is `BI_TRADING_DATA`, else this checkout's `data/candles`, else the main checkout's (`../bi-trading/data/candles`). Downloading stays in the desktop app (its downloaders run on Qt).
- **Builder.** The text of each rule (bet UP, bet DOWN, cash out; or entry, exit) belongs to the selected strategy, and the three modes are views of that text (`rule.js`, `builder.js`): an edit in one shows in the others.
  - **Formula:** one line of blocks per variable and one for the condition. Drag a block from the palette into a line (a function brings its brackets and arguments), drag blocks within or between lines, click one to edit, move or remove it, or click a palette block to add it after the selected one.
  - **Rules:** variables as `name = expression` rows, and conditions as rows all joined by AND or all by OR. A rule that mixes the two, or uses `not` or brackets around a comparison, says so and is edited in Formula or Code.
  - **Code:** the text itself.
  - Under Formula and Rules, DESCRIPTION spells the rule out in plain words (`sayRule` in `rule.js`); type the text itself in Code.
  - **Compare** runs the strategy for every take profit × stop loss pair you list (up to 8 each, last 90 days) through `POST /api/sweep`; hover a cell for its trades, win rate and drawdown, the best one is outlined. TP and SL act through the exit rule, so a rule that does not read them gives the same cell everywhere, and the page says so.
  - **Delete strategy** asks, then removes it from the list and from the strategies file (`POST /api/strategies/delete`).
  - The engine checks the rule as you type. **Preview** shows the selected strategy's run, started on its own when you pick a strategy or change a rule (no button).
  - **Create a strategy** starts a blank one; if the current one has unsaved changes it asks first (Save, Discard changes, Cancel).
  - **Run backtest** (footer) opens Backtest and runs the strategy there; an unsaved strategy is saved first, under a name you confirm (a default is offered).
- **Backtest is a live walk.** Run starts the run in the engine (`POST /api/play/start`) and the page steps it every 50 ms (`/api/play/step`, `/api/play/end` to skip), as the desktop's playback tile does:
  - Hyperliquid uses the desktop's own walk (`BacktestSession` / `Playback` from `ui/strat/playback_session.py`, no Qt): the last candles walked appear with the entries and exits, and the figures, curves and trades grow with each step. The value card carries the walk's settings (sizing, position, max cash).
  - Polymarket runs `engine.binary.run_binary` on a thread paced by the page through its `progress` callback (called after each market), so the equity curve and the bets appear market by market.
  - Speed ×1 to ×64, Pause / Resume, Skip to end. The right column is 340 px wide so the charts get the room.
- **Backtest.** History (Polymarket: a span; Hyperliquid: a start year and an end year, and a timeframe), Strategy and the value card feed the run; the Runs card lists this session's runs (click one to show it again); results, curves, drawdown, how trades end and the trade or bet table come from the engine. An empty Hyperliquid exit rule means `pnl >= tp or pnl <= -sl`, since TP and SL only act through the exit rule.
- **Compare** has three views: Overview, Compare (the TP × SL sweep) and **Walk-forward** (`POST /api/walkforward`: the span cut in 2 to 24 consecutive periods, each run on its own, with trades, win rate and return per period).
- **Hyperliquid value card** carries the desktop's walk settings: Slippage, Hold max, Warm-up, Dynamic TP and Reverse %, defaulting to the desktop's Backtest defaults. The Polymarket card has **Max stake per bet** (default $500, 0 = none) so a winning run cannot compound past what a market could fill, and the result shows the **Brier score** (mean squared gap between the price paid and the outcome; 0 is perfect, 0.25 a coin) with wins and losses.
- **A trade's candles:** click a row of the Trades table to open the bars around it with its entry and exit marked (`POST /api/trade/candles`).
- **Not wired yet.** Downloading Polymarket prices (the desktop app does it; candles download here), a comparison of a Polymarket run against the model's own calls.

## ML, saved runs, downloads, LIVE

Five more modules sit behind `engine_api.ROUTES` (each loads on its own; a failure to import one leaves the rest running and prints why):

| Module | Routes | What it does |
| --- | --- | --- |
| `ml_api.py` | `GET /api/ml/options`, `POST /api/ml/train`, `/train/status`, `/train/stop`, `/rule`, `/save`, `/model`, `/models/delete`, `/holdout`, `/check`, `/architecture`, `/architectures/delete`, `/live` | the ML builder and the Model builder on `bi_trading.ml`: train in a thread (progress polled), move the rule's thresholds on the test set, save to the desktop's models folder, score the locked hold-out once, validate a layer stack and show its code, and call a saved model on the live window |
| `data_api.py` | `GET /api/runs`, `POST /api/runs/save`, `/load`, `/delete`, `/rename`, `GET /api/data/download/status`, `POST /api/data/download`, `/stop` | the desktop's runs store (`state/runs.py`, so a run saved here opens there; Polymarket runs are JSON beside it) and a Binance BTC 1m candle download that resumes from the last stored candle |
| `live_api.py` | `GET /api/live/status`, `/settings`, `POST /api/live/settings`, `/balance`, `/order`, `/close`, `/sell` | real orders, see below |
| `settings_api.py` | `GET /api/settings/backtest`, `/general`, `/accounts`, `/api/formula`, `POST /api/settings/backtest`, `/general`, `/api/live/account`, `/api/live/key` | Settings on `settings.json` and the Keychain (keys never returned), and the engine's function list |
| `analysis_api.py` | `POST /api/walkforward`, `/api/trade/candles`, `/api/rule/now` | walk-forward periods, the candles around a trade, and a rule read on the newest bar |

- **ML builder** (`#ml`, per venue): candles timeframe and years, the ten features, target, horizon, minimum move, the four built-in models (and your saved custom architectures) with their settings, auto-tune, walk-forward, the rule's thresholds, take profit, stop loss, fee and hold. **Train** shows progress; the results are the figures of the desktop app (accuracy, AUC, log loss for train, valid and test; feature importance; the strategy against buy and hold on the test period). Thresholds re-trade the test set live. **Save model** writes the weights to the desktop's models folder; **Score hold-out** reads the locked hold-out once and says how many models were tried against it. **Save strategy** (Hyperliquid) saves `model_p >= up` / `model_p <= down` with the model; **Run full backtest** walks it over the model's test years. scikit-learn and torch are the `ml` extra (`uv sync --extra ml`); the page says when they are missing.
- **Model builder** (`#model`): add layers, move them with the arrows, edit their numbers, pick the training settings; the engine's validator, the parameter count and the PyTorch code view (Visual / Code) update as you edit. Save to my models, or Use in strategy (back to the ML builder with it picked).
- **Polymarket Live**: pick a saved model (one that looks five minutes ahead) and the screen shows its P(up), the market ask and the edge, refreshed every 5 s from Binance's candles for the model's timeframe, with the reason when there is no bet (between the thresholds, below the minimum edge, the call is not for this window).
- **Save and load** (Backtest, right column): **Save run** keeps a finished run; the list loads one back whole (its trades and curves, and the inputs that made it), or deletes it. A run saved by the desktop app loads here.
- **Download** (Backtest, History): Binance BTC/USDT 1m from 2017, years from / to; Stop keeps what arrived.
- **Settings, Trading defaults** are the desktop app's own (`settings.json`): leverage, margin mode, size, Polymarket stake, max stake, daily loss limit, confirm, auto-bet, **Place real orders**.

### LIVE mode (real orders)

The PAPER / LIVE switch picks the book. In LIVE, Buy / Sell and the bet buttons call `/api/live/order`, which uses the same adapters, sizing and caps as the desktop app (`venues/`, `state/orders.py`). **Nothing goes out unless all of these hold, checked on the server**: Place real orders is on in Settings (off by default; turning it on asks you); the venue is connected in the desktop app (its key is in the Keychain and its address is in settings: the page never sees a key); the order was confirmed in the dialog (mandatory while Confirm before placing an order is on); the request comes from this page itself (an `Origin` and `Host` of this server, which also closes DNS rebinding). A Polymarket bet is at least $1 and is cut to the max stake; its buy pays at most 3 cents over the ask. A Hyperliquid order is BTC only, fill-or-cancel within 0.2% of the mid, with the leverage set first; take profit and stop loss are not sent (set them on the venue). **Close** on a live BTC position closes the whole thing, reduce-only. A testnet account says so in every confirm. With Place real orders off the page says "dry run" and refuses, as the desktop app does.
- Tests: `node --test test/rule.test.mjs` (the rule model).
- **Safety.** POSTs from another origin are refused. Orders exist only under `/api/live/` and only behind the guards listed under LIVE mode.
- Tests: `uv run python -m unittest web/test/test_engine_api.py web/test/test_live_api.py web/test/test_settings_analysis.py` (run one file at a time: each sets its own temporary store at import) (a throwaway candle store, strategies, settings and runs; the live tests replace the venue call with a recorder, so nothing is sent).

## Live feeds and paper trading

`feeds.js` connects to the public endpoints the Qt app uses (Hyperliquid `info` + WebSocket: candles, `l2Book`, `allMids`, `bbo`; Polymarket Gamma + the market WebSocket for the current 5-minute BTC window). `paper.js` fills paper orders against those live books: Polymarket bets walk the ask side and settle on Gamma's resolved outcome (falling back to BTC vs the window-open price after 30 s, flagged "est."); Hyperliquid perps walk the book, charge 0.06% per side, and close on TP, SL or at 90% of margin lost. The paper account (PM $1,000, HL $10,000) is saved in `localStorage`; **Reset paper account** is on the Portfolio.

- **Run `web/serve.py`** (not `file://`, not `http.server`). Browsers cannot call Polymarket's Gamma API directly (it allows only its own origin, so the market is never found and prices stay on demo data). `serve.py` serves the page and relays, server-side and read-only, Gamma `/markets`, CLOB `/time` and `/book`, Hyperliquid `/info`, and the Polymarket market socket (`ws://localhost:8001/pm`). It binds to 127.0.0.1, only forwards an allowlist of paths, and forwards none of the browser's headers. Hyperliquid's own socket is still reached directly.
- A feed that is not delivering shows a chip in the top bar (`PM STALE`, `HL CONNECTING`, ...) and the screen says `demo data`; the cause is in Logs. Without the relay, the page falls back to calling the venues directly.
- If a feed cannot connect (offline, or the browser blocks a cross-origin call), the screen says so in its status chip and falls back to synthetic data.
- `test/mock.html` runs the same app against fake endpoints, for working offline: open `http://localhost:8000/test/mock.html`.
- `uv run python -m unittest web/test/test_serve.py` tests the relay against local fake upstreams.
- `node --test test/feeds.test.mjs` checks the parsers, dispatchers, subscriptions and paper fills.
- **Balances** sit in the top bar of every screen and follow the mode: PAPER shows the paper account (cash plus open positions, marked live, with PnL since start); LIVE shows the live book instead. The live figure is the connected account's own balance (keys in the desktop app's Keychain, `POST /api/live/balance`, refreshed every 20 s), or, without a key, the public value of a wallet address (Hyperliquid `clearinghouseState`; Polymarket positions value from the Data API). With the Polymarket key saved the Portfolio shows the USDC cash too. The live equity is sampled every 15 s into the browser, which draws the live curve and the live **Day PnL** (first sample of the day to the last).
- **Polymarket Live, right column:** live Hyperliquid BTC candles with the same timeframes as Hyperliquid (1m to 1h), then the model and edge figures; the footer keeps the strategy and the bet buttons only.
- **Live candles:** drag to move back in time, scroll to zoom around the pointer, double-click (or `⇥ latest`) to return to the newest candle; Volume and Bollinger sit in the chart's tile. 1,000 candles are kept per coin and timeframe.
- **Leverage:** the order's amount is the margin; the position is margin × leverage (shown under the form).
- **Rail:** the venue switch shows the Polymarket and Hyperliquid logos with each feed's delay under it; each screen has an icon drawn for it and a short label.
- **Scale:** below 1280 × 860 the whole app shrinks evenly (CSS `zoom`) instead of cutting cards off.
- **Prices from Binance:** BTC, ETH and SOL come from Binance's public market-data WebSocket (`data-stream.binance.vision`, no account, no KYC; `bookTicker` pushes every change of the best bid and ask, `kline` streams the candles). It drives the Polymarket chart (BTC/USDT candles with the timeframe pills), the BTC line on the left and the window's target (Binance's 1m open). Hyperliquid stays the source for the Hyperliquid screen, since its orders fill on its own book. If Binance stops answering, the page falls back to Hyperliquid's BTC.
- **Logs are kept:** the log is saved in the browser (2,000 rows), so past orders and fills survive a reload; on the first load, the closed paper trades are added to it. Logs is a general screen: opening it switches to both venues, and picking Polymarket or Hyperliquid from it goes back to Home.
- **No stale code:** `serve.py` sends `Cache-Control: no-cache` for every file, so a reload never mixes an old module with a new one.
- **Portfolio:** only the book of the selected mode (PAPER or LIVE, top right), each with its own equity curve.
- **Logs:** source, origin, level, strategy and search filters all apply; Pause freezes the list, Clear empties it, Export downloads it as CSV. Details has **Copy** (the row to the clipboard), **Open in Live** (the row's venue) and the order's **Latency**; **Auto-scroll** keeps the list at the newest row.
- **Strategy (Live footer):** a list of the venue's strategies; the one picked is the selected strategy everywhere. A tile's return survives a reload (kept per venue and name in the browser). Renaming a saved strategy removes the old name from the file. The Formula and Rules editors have **Undo** (button and Cmd/Ctrl+Z); Code mode lists all 17 functions.
- **Rule variables:** an entry rule reads the bar (`open` to `volume`), `price` and `model_p`; an exit rule reads the open trade (`price`, `entry`, `pnl`, `tp`, `sl`, `bars`) on both venues. 15 signal measures (MACD, ROC, ATR, stochastic, Williams %R, Donchian, VWAP, volume ratio, %B, bandwidth) are rewritten into the base functions by the engine (see `docs/formulas.md`). In Code mode, click a variable or a function to see what it is and how to write it.
- **Paper settlement:** a bet whose Polymarket market is not marked resolved 30 s after its end settles from Binance (the window's open against the next window's open), even if the bet carries no stored target (it is read again), and the check repeats until it succeeds; a bet left open by a closed page settles on the next load. Real LIVE bets settle on the venue.
- **Settings** save to the desktop app's `settings.json` and Keychain: Backtest defaults, General (start page, data folder), Trading defaults, wallet addresses and **private keys** (`POST /api/live/key`: a key goes from the field to the Keychain and is never returned; the page only learns "saved"). **Save** writes the edited sections, **Cancel** drops the edits, **Reset to defaults** restores the Backtest defaults. There is no Show button (a saved key cannot be read back), no builder key (the web page does not use it) and no Browse (a web page cannot pick a folder: type the path).
- **Engine offline:** the page asks the engine every 8 s; when it stops answering a red **ENGINE OFFLINE** chip appears in the top bar with a message, and the page reconnects and reloads the strategies by itself when it returns.
- **Runs:** the Runs card is this session's scratch list; **Save run** / **Load run** (right column) are what survives a reload.
- **Builder time window:** Hyperliquid picks the strategy's bar from a list (1m to 4h); Polymarket has none (its markets are five minutes).
- **Hyperliquid order book:** fills what the positions leave (at least 160 px; 20 levels a side, the nearest kept when space runs out): it shrinks as positions open and grows back as they close. In LIVE mode the positions tile reads the account's own positions (public address, read-only).
- **Paper fill delay:** a paper order waits `Paper fill delay` ms (Settings → Trading defaults, 400 by default), or the venue's measured latency when that box is ticked, and then fills against the book as it is then. The wait is kept as the order's latency in Logs.
- **Paper order types (Hyperliquid):** a **Limit** price rests until the book reaches it (listed in the Portfolio with a Cancel button, kept across reloads), and **Trail %** turns the take profit into a trailing one: once TP is reached the position closes on a pull-back of that many %. Without them an order is a market order with a fixed TP and SL.
- **Max stake and Daily loss limit** (Settings → Trading defaults) are applied to every paper order, manual or automatic: a Polymarket stake is cut to the max stake, and once the day's paper PnL is at the loss limit no new order goes through.
- **Auto-bet / Auto-trade** (Live footer) run the armed strategy in **PAPER only**: `POST /api/rule/now` reads the rule on the newest Binance bars (with the market's prices on Polymarket and the model's P(up) when the strategy has a model) every 5 s. Polymarket places at most one bet per five-minute market; Hyperliquid acts when a rule turns true and no position is open. In LIVE mode they refuse and say so; nothing is sent. The footer shows whether the rule is true now.
- **Polymarket chart:** `btcchart.js` animates the BTC line like the Qt `PriceChart` (rolling 15-minute axis, smoothed curve, eased range, pulsing tip, target growing from the window start). The axis is a rolling minute; the animation never restarts at a market rollover (earlier windows keep their dashed target and scroll left); the line is backfilled from 1-minute candles so it spans the whole plot. The screen is patched in place on each live update (`morph` in `app.js`), so hover, focus and scroll survive. Click the UP or DOWN tile to select it: spread, return and per-$100 follow the selected side. Volume and Bollinger toggles are hidden on Polymarket.
- **PnL %** appears next to every cash PnL: on a position it is the return on margin (perp) or on stake (bet); on the account and the day it is a share of start equity; on a book it is the total over the margin and stakes at risk.
- LIVE mode: see above. The balances in the top bar still read public wallet addresses.

Edit here to try a layout, then port the result to the Qt code.

`synth.js` audit (what it still feeds): the BTC candles and line drawn, labelled `demo`, only while a feed is down; four example strategies listed as `(demo)` until a saved one replaces them (their rules are checked by the engine: all valid); the Builder's variable lists. Removed because nothing read them: the equity, stats, logs, features, layers, heat, trades, histogram and Polymarket run samples. Home's Backtest card, the Live footers, the Code view's values and the offline Polymarket market no longer show invented figures.
