"""Saved runs and the candle download, over HTTP, on the desktop app's own stores.

    GET  /api/runs                       the saved runs (candle runs: `state/runs.py`; Polymarket runs: a folder beside it)
    POST /api/runs/save                  {id, name, strategy, ...} keep the run held under `id`
    POST /api/runs/load                  {name, venue} the stored run as a finished snapshot, and the inputs that made it
    POST /api/runs/delete                {name, venue}
    POST /api/runs/rename                {name, to, venue}
    POST /api/data/download              {years} fetch Binance BTC 1m candles into the store (one download at a time)
    GET  /api/data/download/status       progress of the current or last download
    POST /api/data/download/stop

A candle run is the one `runs.json` holds, so a run saved here opens in the desktop app and the other way round.
Polymarket's binary runs have no desktop store; they are kept as JSON in `<runs folder>/web_pm/`.
"""

from __future__ import annotations

import json
import re
import threading
import time
from datetime import UTC, datetime
from pathlib import Path

import numpy as np

from bi_trading.data import candles
from bi_trading.engine.stats import daily_sharpe
from bi_trading.state import runs

MAX_POINTS = 600
MAX_ROWS = 500
WORDS = {"tp": "Take profit", "sl": "Stop loss", "time": "Time", "rule": "Rule", "gap": "Data gap"}


def _err(text: str) -> Exception:
    import engine_api

    return engine_api.ApiError(text)


def _thin(values, n: int = MAX_POINTS) -> list[float]:
    values = list(values)
    if len(values) <= n:
        return [float(v) for v in values]
    step = (len(values) - 1) / (n - 1)
    return [float(values[round(i * step)]) for i in range(n)]


def _iso(ms: int) -> str:
    return datetime.fromtimestamp(ms / 1000, tz=UTC).strftime("%Y-%m-%d %H:%M")


# -- saved runs -------------------------------------------------------------------


def _pm_dir() -> Path:
    return runs.path().parent / "runs_data" / "web_pm"


def _pm_file(name: str) -> Path:
    stem = re.sub(r"[^a-z0-9]+", "-", name.lower()).strip("-") or "run"
    return _pm_dir() / f"{stem}.json"


def _capital(item) -> float:
    return float((item.params or {}).get("initial_capital") or 10_000)


def _row(item) -> dict:
    strategy, _ = runs.read_curves(item.name)
    cap = _capital(item)
    ret = (strategy[-1] / cap - 1) * 100 if strategy and cap else None
    return {"name": item.name, "venue": "Hyperliquid", "strategy": item.strategy or item.rule, "years": item.years,
            "resolution": item.resolution, "trades": item.trade_count, "pct": ret, "model": item.model}


def list_runs(_body: dict | None = None) -> dict:
    out = [_row(i) for i in runs.load()]
    folder = _pm_dir()
    for f in sorted(folder.glob("*.json")) if folder.is_dir() else []:
        try:
            j = json.loads(f.read_text())
            out.append({"name": j["name"], "venue": "Polymarket", "strategy": j.get("strategy", ""), "span": j.get("label", ""),
                        "trades": (j.get("snap", {}).get("stats") or {}).get("bets", 0), "pct": j.get("pct"), "savedAt": j.get("savedAt")})
        except (OSError, ValueError, KeyError):
            continue
    return {"runs": out, "path": str(runs.path())}


def save_run(body: dict) -> dict:
    import engine_api

    name = str(body.get("name") or "").strip()
    if not name:
        raise _err("name: a run needs a name")
    p = engine_api._play(body)
    if p.get("pm"):
        snap = engine_api._pm_snapshot(p, {**body, "rows": MAX_ROWS})
        if not snap.get("done"):
            raise _err("let the run finish (or skip to the end) before saving it")
        stats = snap.get("stats") or {}
        folder = _pm_dir()
        folder.mkdir(parents=True, exist_ok=True)
        _pm_file(name).write_text(json.dumps({
            "name": name, "strategy": str(body.get("strategy") or ""), "label": str(body.get("label") or ""),
            "pct": (stats.get("roi") or 0) * 100, "savedAt": time.time(), "snap": snap, "inputs": body.get("inputs") or {},
        }))
        return {"saved": name, "venue": "Polymarket"}
    s, meta = p["s"], p["meta"]
    with p["lock"]:
        if not s.strategy.done:
            raise _err("let the run finish (or skip to the end) before saving it")
        item = runs.SavedRun(
            name=name, years=list(range(meta["years"][0], meta["years"][1] + 1)), resolution=meta["timeframe"],
            rule="saved", strategy=str(meta.get("strategy") or body.get("strategy") or ""), entry=str(meta.get("entry") or ""),
            exit=str(meta.get("exit") or ""), side=str(meta.get("side") or "long"), short_entry=str(meta.get("short_entry") or ""),
            model=str(meta.get("model") or ""), params=dict(meta.get("params") or {}),
            trades=[list(t) for t in s.strategy.trades_log], strategy_curve=list(s.strategy_curve), random_curve=list(s.random_curve),
        )
        if item.model:
            try:
                from bi_trading.ml.store import model_summary

                item.model_stamp = (model_summary(item.model) or {}).get("trained_at", 0.0)
            except Exception:  # the run is still worth keeping
                pass
        kept = runs.save(item)
    return {"saved": name, "venue": "Hyperliquid", "count": len(kept)}


def _stats_from(item, trades: list, strategy: list[float], random: list[float]) -> dict:
    cap = _capital(item)
    eq = np.asarray(strategy or [cap], dtype=float)
    peak = np.maximum.accumulate(eq)
    dd = (eq / peak - 1) * 100
    sharpe = daily_sharpe([int(t[3]) for t in trades], [float(t[8]) for t in trades], int(trades[0][0]), int(trades[-1][3]), cap, 10_000) if trades else None
    results = [float(t[6]) for t in trades]
    streak = 0
    for r in reversed(results):
        if streak == 0:
            streak = 1 if r > 0 else -1
        elif (r > 0) == (streak > 0):
            streak += 1 if streak > 0 else -1
        else:
            break
    wins = sum(1 for r in results if r > 0)
    return {
        "equity": float(eq[-1]), "pnlPct": float((eq[-1] / cap - 1) * 100), "drawdown": float(dd[-1]), "maxDD": float(dd.min()),
        "maxGain": float(max(results) * 100) if results else 0.0, "trades": len(trades), "winRate": wins / len(trades) if trades else 0.0,
        "fees": float(sum(float(t[10]) for t in trades)), "sharpe": sharpe,
        "avg": float(sum(float(t[8]) for t in trades)) / len(trades) if trades else None, "exposure": 0.0, "streak": streak,
        "bestWin": max(results) if results else 0.0, "worstLoss": min(results) if results else 0.0,
        "randomPct": float((random[-1] / cap - 1) * 100) if random else 0.0, "holdPct": 0.0,
    }


def load_run(body: dict) -> dict:
    name = str(body.get("name") or "")
    if body.get("venue") == "Polymarket":
        f = _pm_file(name)
        try:
            j = json.loads(f.read_text())
        except (OSError, ValueError) as exc:
            raise _err(f"{name}: no such saved run") from exc
        return {"venue": "Polymarket", "name": name, "snapshot": j["snap"], "inputs": j.get("inputs") or {}, "strategy": j.get("strategy", ""),
                "label": j.get("label", "")}
    item = runs.get(name)
    if item is None:
        raise _err(f"{name}: no such saved run")
    trades = runs.read_trades(name)
    strategy, random = runs.read_curves(name)
    cap = _capital(item)
    pct = lambda c: _thin((np.asarray(c, dtype=float) / cap - 1) * 100) if len(c) else []  # noqa: E731
    reasons: dict[str, int] = {}
    for t in trades:
        reasons[str(t[9])] = reasons.get(str(t[9]), 0) + 1
    eq = np.asarray(strategy, dtype=float)
    dd = (eq / np.maximum.accumulate(eq) - 1) * 100 if len(eq) else np.zeros(0)
    note = ""
    if item.model:
        try:
            from bi_trading.ml.store import model_summary

            now = (model_summary(item.model) or {}).get("trained_at", 0.0)
            if item.model_stamp and now != item.model_stamp:
                note = f"{item.model} was retrained since this run: its trades are the old model's"
        except Exception:
            pass
    snap = {
        "index": len(strategy), "total": len(strategy), "stride": 1, "done": True, "years": [item.years[0], item.years[-1]] if item.years else [],
        "timeframe": item.resolution, "exit": item.exit, "capital": cap, "candles": [], "markers": [],
        "stats": _stats_from(item, trades, list(strategy), list(random)),
        "curves": {"strategy": pct(strategy), "random": pct(random), "hold": []},
        "reasons": sorted(({"label": WORDS.get(k, k), "count": v, "share": v / (len(trades) or 1)} for k, v in reasons.items()), key=lambda x: -x["count"]),
        "tradeRows": [{"n": len(trades) - k, "in": _iso(int(t[0])), "out": _iso(int(t[3])), "side": t[12], "inPx": t[2], "outPx": t[5],
                       "pnl": round(float(t[6]) * 100, 3), "usd": round(float(t[8]), 2), "reason": WORDS.get(str(t[9]), str(t[9]))}
                      for k, t in enumerate(reversed(trades[-MAX_ROWS:]))],
        "drawdown": _thin(dd),
    }
    p = item.params or {}
    return {"venue": "Hyperliquid", "name": name, "snapshot": snap, "note": note, "strategy": item.strategy or item.name,
            "inputs": {"entry": item.entry, "exit": item.exit, "short_entry": item.short_entry, "side": item.side, "model": item.model,
                       "years": [item.years[0], item.years[-1]] if item.years else [], "timeframe": item.resolution,
                       "capital": p.get("initial_capital"), "tp": p.get("tp"), "sl": p.get("sl"), "position": p.get("position"),
                       "sizing": p.get("sizing"), "max_cash": p.get("cash"), "fee_pct": p.get("fee")}}


def delete_run(body: dict) -> dict:
    name = str(body.get("name") or "")
    if body.get("venue") == "Polymarket":
        _pm_file(name).unlink(missing_ok=True)
    else:
        runs.remove(name)
    return {"deleted": name}


def rename_run(body: dict) -> dict:
    name, to = str(body.get("name") or ""), str(body.get("to") or "").strip()
    if not to:
        raise _err("to: the new name is empty")
    if body.get("venue") == "Polymarket":
        f = _pm_file(name)
        try:
            j = json.loads(f.read_text())
        except (OSError, ValueError) as exc:
            raise _err(f"{name}: no such saved run") from exc
        j["name"] = to
        _pm_file(to).write_text(json.dumps(j))
        if _pm_file(to) != f:
            f.unlink(missing_ok=True)
    else:
        runs.rename(name, to)
    return {"renamed": to}


# -- the candle download ----------------------------------------------------------

DL: dict = {"state": "idle", "years": [], "year": 0, "rows": {}, "error": "", "stop": False, "id": ""}
API = "https://api.binance.com/api/v3/klines"
FLUSH_ROWS = 50_000


def _now_ms() -> int:
    return int(time.time() * 1000)


def _clean(raw) -> tuple | None:
    if not isinstance(raw, list) or len(raw) < 6:
        return None
    try:
        stamp = int(raw[0])
        o, h, lo, c, v = (float(x) for x in raw[1:6])
    except (TypeError, ValueError):
        return None
    if stamp + candles.MINUTE_MS > _now_ms():      # a bar that has not closed
        return None
    return stamp, o, h, lo, c, v


def _download(years: list[int]) -> None:
    import httpx

    try:
        with httpx.Client(timeout=30.0) as client:
            for year in years:
                path = candles.candle_file(year)
                start = candles._stamp(year, 1, 1)
                end = min(candles._stamp(year + 1, 1, 1) - 1, _now_ms())
                cursor = start
                resume = candles.last_timestamp(path)
                if resume is not None and resume >= start:
                    cursor = resume + candles.MINUTE_MS
                total, pending = candles.row_count(path), []
                DL.update(year=year)
                try:
                    while cursor <= end:
                        if DL["stop"]:
                            raise InterruptedError
                        batch = _klines(client, cursor, end)
                        rows = [r for r in (_clean(k) for k in batch) if r is not None]
                        if not rows:
                            break
                        pending.extend(rows)
                        cursor = rows[-1][0] + candles.MINUTE_MS
                        if len(pending) >= FLUSH_ROWS:
                            total = candles.row_count(path) + candles.append_rows(path, pending)
                            pending = []
                        DL["rows"][year] = total + len(pending)
                        time.sleep(0.25)
                finally:
                    if pending:  # an interrupted or failed page run keeps what it got
                        DL["rows"][year] = candles.row_count(path) + candles.append_rows(path, pending)
        DL["state"] = "done"
    except InterruptedError:
        # keep what arrived: the rows buffered so far are written on the way out
        DL["state"], DL["error"] = "stopped", "stopped"
    except Exception as exc:  # network, rate limit, a full disk: all the same here
        DL["state"], DL["error"] = "failed", f"{type(exc).__name__}: {exc}"[:240]


def _klines(client, start_ms: int, end_ms: int) -> list:
    params = {"symbol": "BTCUSDT", "interval": "1m", "startTime": start_ms, "endTime": end_ms, "limit": 1000}
    for _ in range(5):
        r = client.get(API, params=params)
        if r.status_code in (429, 418):
            time.sleep(min(float(r.headers.get("Retry-After", "5")), 30.0))
            continue
        r.raise_for_status()
        j = r.json()
        return j if isinstance(j, list) else []
    raise RuntimeError("binance kept rate limiting")


def download_start(body: dict) -> dict:
    if DL["state"] == "running":
        raise _err("a download is already running")
    now = datetime.now(UTC).year
    years = sorted({int(y) for y in body.get("years") or []})
    if not years:
        raise _err("years: pick at least one")
    if any(y < 2017 or y > now for y in years):
        raise _err(f"years: Binance BTCUSDT 1m starts in 2017; the last is {now}")
    DL.update(state="running", years=years, year=years[0], rows={}, error="", stop=False)
    threading.Thread(target=_download, args=(years,), daemon=True, name="candle-download").start()
    return download_status()


def download_status(_body: dict | None = None) -> dict:
    return {k: DL[k] for k in ("state", "years", "year", "rows", "error")} | {"dir": str(candles.candles_dir())}


def download_stop(_body: dict | None = None) -> dict:
    DL["stop"] = True
    return {"ok": True}


# -- the Polymarket price history download ------------------------------------------------------
# The desktop's downloader is a Qt object; this runs its own fetch (`fetch_windows`) and store (`append_rows`) on a thread.

PM_DL: dict = {"state": "idle", "done": 0, "total": 0, "error": "", "stop": False}


def _pm_download() -> None:
    import asyncio
    import time
    from datetime import UTC, datetime

    import httpx
    from bi_trading.data import polymarket_history as H

    async def run() -> None:
        newest = int(time.time() * 1000) // H.WINDOW_MS * H.WINDOW_MS - 2 * H.WINDOW_MS   # only windows that have settled
        todo = H.PolymarketHistoryDownloader.missing(H.HISTORY_START_MS, newest)
        PM_DL.update(total=len(todo), done=0)
        pending: dict = {}
        async with httpx.AsyncClient(timeout=30.0) as client:
            for at in range(0, len(todo), H.GAMMA_BATCH):
                if PM_DL["stop"]:
                    break
                rows = await H.fetch_windows(client, todo[at : at + H.GAMMA_BATCH])
                for row in rows:
                    pending.setdefault(H.history_file(datetime.fromtimestamp(row.start_ms / 1000, UTC).year), []).append(row)
                PM_DL["done"] += len(rows)
                if sum(len(v) for v in pending.values()) >= H.FLUSH_ROWS:
                    H.PolymarketHistoryDownloader._flush(pending)
        H.PolymarketHistoryDownloader._flush(pending)   # what arrived is kept, also on stop or failure

    try:
        asyncio.run(run())
        PM_DL["state"] = "stopped" if PM_DL["stop"] else "done"
    except Exception as exc:  # noqa: BLE001 - the page shows the reason
        PM_DL["state"], PM_DL["error"] = "failed", f"{type(exc).__name__}: {exc}"[:240]


def pm_download_start(_body: dict | None = None) -> dict:
    if PM_DL["state"] == "running":
        return pm_download_status()
    PM_DL.update(state="running", done=0, total=0, error="", stop=False)
    threading.Thread(target=_pm_download, name="web-pm-history", daemon=True).start()
    return pm_download_status()


def pm_download_status(_body: dict | None = None) -> dict:
    from bi_trading.data import polymarket_history as H

    have, missing, newest = H.coverage()
    return {k: PM_DL[k] for k in ("state", "done", "total", "error")} | {"have": have, "missing": missing, "newest": newest}


def pm_download_stop(_body: dict | None = None) -> dict:
    PM_DL["stop"] = True
    return {"ok": True}


ROUTES = {
    ("GET", "/api/runs"): list_runs,
    ("POST", "/api/runs/save"): save_run,
    ("POST", "/api/runs/load"): load_run,
    ("POST", "/api/runs/delete"): delete_run,
    ("POST", "/api/runs/rename"): rename_run,
    ("POST", "/api/data/polymarket"): pm_download_start,
    ("GET", "/api/data/polymarket/status"): pm_download_status,
    ("POST", "/api/data/polymarket/stop"): pm_download_stop,
    ("POST", "/api/data/download"): download_start,
    ("GET", "/api/data/download/status"): download_status,
    ("POST", "/api/data/download/stop"): download_stop,
}
