"""Analyses over the engine: walk-forward, the candles of one trade, and a rule read on the live bar.

    POST /api/walkforward    {the /api/backtest body, folds} the strategy on successive periods, one after the other
    POST /api/trade/candles  {timeframe, inMs, outMs, pad} the candles around one trade
    POST /api/rule/now       {venue, entry, short_entry, timeframe, model, ...} what a rule reads on the newest bar, and whether it holds
"""

from __future__ import annotations

import time

import numpy as np

import engine_api as E
from bi_trading.data import polymarket_history
from bi_trading.engine import binary
from bi_trading.engine.formula import ENTRY_FIELDS, PM_ENTRY_FIELDS
from bi_trading.engine.formula_eval import backtest, watch_values


def _fold_edges(first: int, last: int, folds: int) -> list[tuple[int, int]]:
    step = (last - first) / folds
    return [(int(first + k * step), int(first + (k + 1) * step) - 1 if k < folds - 1 else last) for k in range(folds)]


def walkforward(body: dict) -> dict:
    folds = int(E._num(body, "folds", 6, 2, 24))
    pm = body.get("venue") == "Polymarket"
    out = []
    if pm:
        entry = E._rule(body.get("entry"), PM_ENTRY_FIELDS, what="bet UP rule")
        down = E._rule(body.get("short_entry"), PM_ENTRY_FIELDS, what="bet DOWN rule")
        _, _, _, exit_, params, _ = E.run_polymarket_inputs({**body, "entry": body.get("entry") or body.get("short_entry")})
        first, last = E._span(body, polymarket_history.HISTORY_START_MS)
        if entry is None and down is None:
            raise E.ApiError("write a bet UP or a bet DOWN rule first")
        for a, b in _fold_edges(first, last, folds):
            bars = E.load_candles(a, b)
            if not len(bars["timestamp"]):
                continue
            r = binary.run_binary(bars, polymarket_history.load_rows(a, b), entry or down, exit_, params, down if entry else None)
            staked = sum(t.stake for t in r.trades)
            out.append({"from": E._iso(a), "to": E._iso(b), "trades": len(r.trades), "winRate": (sum(t.won for t in r.trades) / len(r.trades)) if r.trades else 0.0,
                        "pnlPct": (r.pnl / params.capital * 100) if params.capital else 0.0, "roiPct": (r.pnl / staked * 100) if staked else 0.0})
    else:
        tf, entry, _, exit_, short_entry, short, tp, sl, capital, fee, c, n, bars = E._hl_setup(body)
        edges = np.linspace(0, n, folds + 1).astype(int)
        for k in range(folds):
            part = bars[edges[k]:edges[k + 1]]
            if len(part) < 20:
                continue
            rep = backtest(part, entry, exit_, tp=tp, sl=sl, capital=capital, fee=fee, short=short, short_entry=short_entry, equity_cap=E.equity_cap(body))
            final = rep.strategy[-1] if rep.strategy else capital
            out.append({"from": E._iso(part[0]["timestamp"]), "to": E._iso(part[-1]["timestamp"]), "trades": rep.trades,
                        "winRate": rep.wins / rep.trades if rep.trades else 0.0, "pnlPct": (final / capital - 1) * 100,
                        "holdPct": (rep.hold[-1] / capital - 1) * 100 if rep.hold else 0.0})
    if not out:
        raise E.ApiError("no data for that span")
    pos = sum(1 for f in out if f["pnlPct"] > 0)
    return {"folds": out, "positive": pos, "mean": sum(f["pnlPct"] for f in out) / len(out), "venue": "Polymarket" if pm else "Hyperliquid"}


def trade_candles(body: dict) -> dict:
    tf = str(body.get("timeframe") or "1m")
    if tf not in E.TF_MINUTES:
        raise E.ApiError(f"timeframe: one of {', '.join(E.TF_MINUTES)}")
    step = E.TF_MINUTES[tf] * 60_000
    a, b = int(E._num(body, "inMs", 0, 0)), int(E._num(body, "outMs", 0, 0))
    pad = int(E._num(body, "pad", 30, 5, 300))
    c = E.resample(E.load_candles(a - (pad + 1) * step, b + pad * step), E.TF_MINUTES[tf])
    ts = c["timestamp"]
    if not len(ts):
        raise E.ApiError("no candles on disk around that trade")
    i0, i1 = int(np.searchsorted(ts, a)), int(np.searchsorted(ts, b))
    return {"timeframe": tf, "candles": [[int(ts[i]), float(c["open"][i]), float(c["high"][i]), float(c["low"][i]), float(c["close"][i]), float(c["volume"][i])] for i in range(len(ts))],
            "in": i0, "out": min(i1, len(ts) - 1)}


def rule_now(body: dict) -> dict:
    import ml_api

    pm = body.get("venue") == "Polymarket"
    tf = "1m" if pm else str(body.get("timeframe") or "1m")
    if tf not in ("1m", "3m", "5m", "15m", "30m", "1h"):
        raise E.ApiError("timeframe: 1m, 3m, 5m, 15m, 30m or 1h")
    try:
        rows = ml_api._binance(tf, 0.8 if body.get("forming") else 4.0)    # reading every second needs a fresh candle
    except Exception as exc:
        raise E.ApiError(f"no candles from Binance: {type(exc).__name__}") from exc
    bars = [{"timestamp": r["t"], "open": float(r["o"]), "high": float(r["h"]), "low": float(r["l"]), "close": float(r["c"]), "volume": float(r["v"])} for r in rows]
    in_progress = bars[-1]["timestamp"] + 60_000 > time.time() * 1000 if bars else False
    read = "forming" if (pm and body.get("forming") and in_progress) or (not pm and in_progress) else "closed"
    if pm and len(bars) > 1 and in_progress and not body.get("forming"):
        # The backtest decides on a finished minute (`minute == 1` reads the first minute's closed candle). The
        # newest Binance row is the minute still open: a few seconds of volume and body, which makes any rule on
        # `volume_ratio` or the candle's body false almost all the time. Unless the caller asks for the forming
        # candle (`forming`, the page reading every second), read the last closed minute instead.
        bars = bars[:-1]
    fair_now = None                    # Polymarket only: sent back so the Live card can draw it
    if pm:
        for k in ("up_price", "down_price", "minute", "seconds_left"):
            v = body.get(k)
            if v is None:
                raise E.ApiError(f"{k}: the market has no value yet")
            for bar in bars:
                bar[k] = float(v)
        # the price Bitcoin's move since the window opened implies, as the backtest computes it
        start = body.get("windowStart")
        opened = next((b["open"] for b in bars if start is not None and b["timestamp"] >= int(start)), None)
        if opened:
            import numpy as np
            from bi_trading.engine import binary_price

            closes = np.array([b["close"] for b in bars])
            sigma = binary_price.minute_sigma(closes)[-1]
            fair = float(binary_price.fair_up(np.array([opened]), closes[-1:], np.array([sigma]), np.array([float(body["seconds_left"])]))[0])
            fair_now = fair if fair == fair else None
            for bar in bars:
                bar["fair"], bar["move"] = fair, (closes[-1] / opened - 1.0) * 100.0
        else:
            for bar in bars:
                bar["fair"] = bar["move"] = float("nan")
        for bar in bars:
            bar["price_age"] = 0.0        # the live price is current
    model = str(body.get("model") or "").strip()
    note = ""
    if not model and body.get("modelP") is not None:      # a value typed in the Builder to see what the rule does with it
        bars[-1]["model_p"] = min(1.0, max(0.0, float(body["modelP"])))
    if model:
        got = ml_api.live({"model": model, "windowStart": body.get("windowStart") if pm else None, "now": int(time.time() * 1000)})
        if got.get("p") is None:
            note = got.get("reason") or "the model has no call yet"
        else:
            bars[-1]["model_p"] = float(got["p"])
    fields = PM_ENTRY_FIELDS if pm else ENTRY_FIELDS
    out = {"note": note, "price": bars[-1]["close"], "read": read, "barAt": bars[-1]["timestamp"], "barVolume": bars[-1]["volume"]}
    if fair_now is not None:
        out["fair"] = fair_now
    for key in ("entry", "short_entry"):
        text = str(body.get(key) or "").strip()
        if not text:
            continue
        f = E._rule(text, fields, what=key)
        values, truth = watch_values(f, bars, fields)
        out[key] = {"truth": truth, "values": {k: v for k, v in values.items() if v == v}}
    return out


ROUTES = {
    ("POST", "/api/walkforward"): walkforward,
    ("POST", "/api/trade/candles"): trade_candles,
    ("POST", "/api/rule/now"): rule_now,
}


# -- robustness of a Polymarket strategy ---------------------------------------------------------------

def robustness(body: dict) -> dict:
    """The same strategy under harsher or kinder assumptions, to tell a real edge from an artifact of the data.

    The price history is a few last-trade samples a window (about 47 s old at a decision), so a rule can profit
    from that staleness alone. Rows: the strategy as set; only the bets decided on a price younger than 30 s (a
    price that was still current); wider spreads; the fill at the decision minute (optimistic) and a minute later;
    and a null benchmark where every price is the one Bitcoin's own move implies (an efficient market), which
    should earn about zero: well above zero means the rule predicts Bitcoin itself.
    """
    from dataclasses import replace

    body = {**body, "days": body.get("days", 120)}
    bars, history, entry, exit_, params, down = E.run_polymarket_inputs(body)
    by_start = {r.start_ms: r for r in history if r.prices}

    def figures(label, trades, capital, final=None, dd=0.0) -> dict:
        pnl = sum(t.pnl for t in trades)
        # the average return of a bet: a compounding run stakes more late, which would weigh the later bets more
        each = [t.pnl / t.stake for t in trades if t.stake > 0]
        return {"label": label, "bets": len(trades), "winRate": (sum(t.won for t in trades) / len(trades)) if trades else 0.0,
                "roi": sum(each) / len(each) if each else 0.0, "x": (final if final is not None else capital + pnl) / capital, "maxDD": dd}

    def run(label, hist, **change):
        p = replace(params, **change)
        r = binary.run_binary(bars, hist, entry, exit_, p, down)
        return figures(label, r.trades, p.capital, r.final_equity, r.max_drawdown), r

    def age(trade, delay) -> float | None:
        row = by_start.get(trade.start_ms)
        k = trade.entry_minute - 1 - delay           # the row the decision was read on
        if row is None or k < 0:
            return None
        seen = [o for o in row.offsets if o <= 60 * (k + 1)]
        return 60 * (k + 1) - seen[-1] if seen else None

    s = params.half_spread
    base, base_run = run("As set", history)
    fresh_trades = [t for t in base_run.trades if (a := age(t, params.fill_delay)) is not None and a <= 30]
    fresh = figures("Only decisions on prices younger than 30 s", fresh_trades, params.capital)
    rows = [base, fresh,
            run("Spread +1 cent", history, half_spread=s + 0.01)[0],
            run("Spread +2 cents", history, half_spread=s + 0.02)[0],
            run("Spread +4 cents", history, half_spread=s + 0.04)[0],
            run("Fill at the decision minute (optimistic)", history, fill_delay=0)[0],
            run("Fill a minute later than set", history, fill_delay=min(3, params.fill_delay + 1))[0],
            run("Null benchmark: efficient prices (about zero expected)", [])[0]]
    wide, null = rows[3], rows[7]
    if base["bets"] < 30:
        verdict = "Too few bets to judge."
    elif base["roi"] <= 0:
        verdict = "It does not profit as set: nothing to test."
    elif fresh["bets"] < 30:
        verdict = "Too few bets on current prices to tell whether the profit is real."
    elif fresh["roi"] <= 0:
        verdict = "The profit comes from stale prices: on prices still current it earns nothing. Treat it as an artifact until live prices say otherwise."
    elif wide["roi"] <= 0:
        verdict = "It earns on current prices but not with a 2 cent wider spread: a thin edge that real costs may take."
    else:
        verdict = "It earns on current prices and survives a 2 cent wider spread."
    if null["bets"] >= 30 and null["roi"] > 0.02:
        verdict += " It also profits on efficient prices, so it predicts Bitcoin itself."
    return {"rows": rows, "verdict": verdict, "days": body["days"]}


ROUTES[("POST", "/api/robustness")] = robustness
