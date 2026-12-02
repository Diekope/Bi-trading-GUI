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
            rep = backtest(part, entry, exit_, tp=tp, sl=sl, capital=capital, fee=fee, short=short, short_entry=short_entry)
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
        rows = ml_api._binance(tf)
    except Exception as exc:
        raise E.ApiError(f"no candles from Binance: {type(exc).__name__}") from exc
    bars = [{"timestamp": r["t"], "open": float(r["o"]), "high": float(r["h"]), "low": float(r["l"]), "close": float(r["c"]), "volume": float(r["v"])} for r in rows]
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
            for bar in bars:
                bar["fair"], bar["move"] = fair, (closes[-1] / opened - 1.0) * 100.0
        else:
            for bar in bars:
                bar["fair"] = bar["move"] = float("nan")
    model = str(body.get("model") or "").strip()
    note = ""
    if model:
        got = ml_api.live({"model": model, "windowStart": body.get("windowStart") if pm else None, "now": int(time.time() * 1000)})
        if got.get("p") is None:
            note = got.get("reason") or "the model has no call yet"
        else:
            bars[-1]["model_p"] = float(got["p"])
    fields = PM_ENTRY_FIELDS if pm else ENTRY_FIELDS
    out = {"note": note, "price": bars[-1]["close"]}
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
