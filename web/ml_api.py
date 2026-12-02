"""The ML builder and Model builder, over HTTP: the same Qt-free code the desktop app trains with.

    GET  /api/ml/options         kinds, features, layers, saved models and architectures, what is installed
    POST /api/ml/train           start a training job {name, config, years} -> {id}
    POST /api/ml/train/status    {id} -> progress, then the result when done
    POST /api/ml/train/stop      {id}
    POST /api/ml/rule            {id, up, down, ...} the rule's test-set figures with new thresholds
    POST /api/ml/save            {id, name} keep a trained model (weights and figures) in the models folder
    POST /api/ml/models/delete   {name}
    POST /api/ml/models/rename   {name, to} rename a saved model; strategies that read it follow
    POST /api/ml/holdout         {name, years} score the locked hold-out, once
    POST /api/ml/check           {layers, training, features, classes} the Model builder's validator and code view
    POST /api/ml/architecture    {name, layers, training} save a custom architecture
    POST /api/ml/architectures/delete {name}
    POST /api/ml/live            {model, candles, now, upAsk, downAsk, windowStart} the model's call on the live chart

scikit-learn and torch are optional extras (`uv sync --extra ml`); without them a route says so.
"""

from __future__ import annotations

import threading
import time
import uuid

from bi_trading.data import candles


JOBS: dict[str, dict] = {}
MAX_JOBS = 6
MAX_POINTS = 400


def _api_error(text: str) -> Exception:
    import engine_api

    return engine_api.ApiError(text)


def _backend() -> dict:
    out = {}
    for name in ("sklearn", "torch"):
        try:
            __import__(name)
            out[name] = True
        except Exception:  # not installed, or a broken install
            out[name] = False
    return out


def _thin(values, n: int = MAX_POINTS) -> list[float]:
    values = list(values)
    if len(values) <= n:
        return [float(v) for v in values]
    step = (len(values) - 1) / (n - 1)
    return [float(values[round(i * step)]) for i in range(n)]


def _years() -> list[int]:
    out = []
    for path in candles.candles_dir().glob("BTC-*-1m.parquet"):
        try:
            out.append(int(path.stem.split("-")[1]))
        except (IndexError, ValueError):
            continue
    return sorted(out)


def load_columns(years: list[int], timeframe: str):
    """(columns, stamps) of a span, as the desktop's training worker reads it."""
    from bi_trading.ml.features import ordered_mask
    from bi_trading.ui.strat.playback_data import load_span

    span = load_span(years, timeframe) if years else None
    if span is None or span.length == 0:
        return None
    columns = {"open": span.opens, "high": span.highs, "low": span.lows, "close": span.closes, "volume": span.volumes}
    stamps = span.stamps
    keep = ordered_mask(stamps)
    if not keep.all():
        columns = {k: v[keep] for k, v in columns.items()}
        stamps = stamps[keep]
    return columns, stamps


# -- what the screens offer -------------------------------------------------------


def _param(p) -> dict:
    return {"key": p.key, "label": p.label, "default": p.default, "low": p.low, "high": p.high, "integer": p.integer}


def _model_row(name: str) -> dict:
    from bi_trading.ml.store import load_model, model_summary

    row = {"name": name, **(model_summary(name) or {})}
    try:
        t = load_model(name)
        c = t.config
        row.update(kind=c.spec.label, custom=c.spec.is_custom, horizon=c.horizon, up=c.up, down=c.down,
                   minEdge=c.min_edge, accuracy=(t.metrics.get("test") or {}).get("accuracy"),
                   holdout=bool(t.holdout_start), testEnd=t.test_end)
    except Exception as exc:  # a model that cannot load is still listed, with why
        row["error"] = f"{type(exc).__name__}: {exc}"[:160]
    return row


def options(_body: dict | None = None) -> dict:
    from bi_trading.ml import features as F
    from bi_trading.ml import spec as S
    from bi_trading.ml import store

    return {
        "backend": _backend(),
        "years": _years(),
        "kinds": [{"key": k, "label": v[0], "tag": v[1], "params": [_param(p) for p in v[2]]} for k, v in S.KINDS.items()],
        "features": [{"key": f.key, "label": f.label, "default": f.default} for f in F.FEATURES],
        "targets": [{"key": k, "label": v[0]} for k, v in F.TARGETS.items()],
        "layers": {k: {"group": g, "params": [_param(p) for p in ps], "activation": k in S.ACTIVATION_LAYERS}
                   for k, (g, ps) in S.LAYER_KINDS.items()},
        "activations": list(S.ACTIVATIONS), "losses": list(S.LOSSES), "optimizers": list(S.OPTIMIZERS),
        "presets": S.ARCHITECTURE_PRESETS,
        "inputBars": S.INPUT_BARS,
        "guide": {k: {"group": v[0], "what": v[1], "setting": v[2], "watch": v[3]} for k, v in S.LAYER_GUIDE.items()},
        "defaultTraining": S.default_training(),
        "models": [_model_row(n) for n in store.model_names()],
        "architectures": [a.as_dict() for a in store.architectures()],
    }


# -- training ---------------------------------------------------------------------


def _config(body: dict):
    from bi_trading.ml.train import TrainConfig

    raw = body.get("config")
    if not isinstance(raw, dict):
        raise _api_error("config: send the training settings")
    try:
        config = TrainConfig.from_dict(raw)
    except (TypeError, ValueError, KeyError) as exc:
        raise _api_error(f"config: {exc}") from exc
    if not config.features:
        raise _api_error("features: pick at least one")
    return config


def _summary(t) -> dict:
    c = t.config
    s = t.stats
    return {
        "name": t.name, "kind": c.spec.label, "custom": c.spec.is_custom, "timeframe": c.timeframe,
        "horizon": c.horizon, "up": c.up, "down": c.down, "minEdge": c.min_edge,
        "metrics": t.metrics, "samples": t.samples, "balance": t.balance,
        "importance": [[k, float(v)] for k, v in t.importance],
        "rule": {"signals": s.signals, "hitRate": s.hit_rate, "strategyReturn": s.strategy_return, "holdReturn": s.hold_return,
                 "strategy": _thin(s.strategy), "hold": _thin(s.hold)},
        "testStart": t.test_start, "testEnd": t.test_end, "holdoutStart": t.holdout_start, "holdoutEnd": t.holdout_end,
        "trials": t.trials, "tuned": t.tuned, "seconds": round(t.seconds, 1), "gap": t.gap,
        "walkForward": c.walk_forward, "holdout": c.holdout,
    }


def train_start(body: dict) -> dict:
    be = _backend()
    if not be["sklearn"]:
        raise _api_error("scikit-learn is not installed: run `uv sync --extra ml`")
    config = _config(body)
    if config.spec.is_custom and not be["torch"]:
        raise _api_error("torch is not installed: run `uv sync --extra ml`")
    name = str(body.get("name") or "").strip() or config.spec.name or config.spec.label
    years = [int(y) for y in body.get("years") or []] or _years()
    have = set(_years())
    years = [y for y in years if y in have]
    if not years:
        raise _api_error(f"no candles on disk (looked in {candles.candles_dir()}): download some first")
    if config.timeframe not in ("1m", "3m", "5m", "15m", "30m", "1h"):
        raise _api_error("timeframe: 1m, 3m, 5m, 15m, 30m or 1h")
    while len(JOBS) >= MAX_JOBS:
        JOBS.pop(min(JOBS, key=lambda k: JOBS[k]["started"]))
    if any(j["state"] == "running" for j in JOBS.values()):
        raise _api_error("a model is already training: wait for it or stop it")
    jid = uuid.uuid4().hex[:12]
    job = {"state": "running", "fraction": 0.0, "text": "reading candles", "started": time.time(), "stop": False,
           "name": name, "config": config, "years": years, "result": None, "error": "", "trained": None}
    JOBS[jid] = job

    def run() -> None:
        from bi_trading.ml.train import MLError, Stopped, train

        try:
            loaded = load_columns(years, config.timeframe)
            if loaded is None:
                raise MLError("no candles on disk: download history first")
            columns, stamps = loaded

            def progress(fraction: float, text: str) -> None:
                job["fraction"], job["text"] = float(fraction), str(text)

            t = train(columns, stamps, config, name, progress=progress, cancelled=lambda: job["stop"])
            job["trained"], job["result"], job["state"] = t, _summary(t), "done"
        except Stopped:
            job["state"], job["error"] = "stopped", "stopped"
        except MLError as exc:
            job["state"], job["error"] = "failed", str(exc)
        except Exception as exc:  # a broken run must reach the page, not die with the thread
            job["state"], job["error"] = "failed", f"{type(exc).__name__}: {exc}"

    threading.Thread(target=run, daemon=True, name="ml-train").start()
    return {"id": jid, "years": years}


def _job(body: dict) -> dict:
    j = JOBS.get(str(body.get("id") or ""))
    if j is None:
        raise _api_error("this training is no longer held: train again")
    return j


def train_status(body: dict) -> dict:
    j = _job(body)
    return {"state": j["state"], "fraction": j["fraction"], "text": j["text"], "error": j["error"],
            "seconds": round(time.time() - j["started"], 1), "result": j["result"]}


def train_stop(body: dict) -> dict:
    j = _job(body)
    j["stop"] = True
    return {"ok": True}


def rule(body: dict) -> dict:
    """The rule over the test bars with new thresholds, costs or fills (the job's model is still in memory)."""
    from dataclasses import replace

    from bi_trading.ml.train import trade_test

    j = _job(body)
    t = j["trained"]
    if t is None:
        raise _api_error("the model is not trained yet")
    c = t.config
    num = lambda k, d: float(body[k]) if body.get(k) not in (None, "") else d  # noqa: E731
    c2 = replace(c, up=num("up", c.up), down=num("down", c.down), tp=num("tp", c.tp), sl=num("sl", c.sl),
                 hold=int(num("hold", c.hold)), min_edge=num("minEdge", c.min_edge))
    if not (0 < c2.down < c2.up < 1):
        raise _api_error("thresholds: 0 < DOWN < UP < 1")
    s = trade_test(t, c2)
    return {"signals": s.signals, "hitRate": s.hit_rate, "strategyReturn": s.strategy_return, "holdReturn": s.hold_return,
            "strategy": _thin(s.strategy), "hold": _thin(s.hold)}


def save(body: dict) -> dict:
    from bi_trading.ml.store import save_model

    j = _job(body)
    t = j["trained"]
    if t is None:
        raise _api_error("train a model first")
    c = t.config
    num = lambda k, d: float(body[k]) if body.get(k) not in (None, "") else d  # noqa: E731
    from dataclasses import replace

    t.config = replace(c, up=num("up", c.up), down=num("down", c.down), min_edge=num("minEdge", c.min_edge),
                       tp=num("tp", c.tp), sl=num("sl", c.sl), hold=int(num("hold", c.hold)))
    name = str(body.get("name") or t.name).strip()
    if not name:
        raise _api_error("name: a model needs a name")
    try:
        saved = save_model(t, name)
    except ValueError as exc:
        raise _api_error(str(exc)) from exc
    return {"saved": saved, "model": _model_row(saved)}


def model_detail(body: dict) -> dict:
    """A saved model's figures, to open it in the builder again."""
    from bi_trading.ml.store import load_model
    from bi_trading.ml.train import MLError

    try:
        return {"result": _summary(load_model(str(body.get("name") or "")))}
    except (MLError, OSError, ValueError) as exc:
        raise _api_error(str(exc)) from exc


def delete_model(body: dict) -> dict:
    from bi_trading.ml.store import remove_model

    name = str(body.get("name") or "")
    if not name:
        raise _api_error("name: which model?")
    remove_model(name)
    return {"deleted": name}


def rename_model(body: dict) -> dict:
    """Rename a saved model; the saved strategies that read it follow the new name."""
    from bi_trading.ml import store
    from bi_trading.state import strategies

    old, new = str(body.get("name") or "").strip(), str(body.get("to") or "").strip()
    try:
        new = store.rename_model(old, new)
    except (ValueError, OSError) as exc:
        raise _api_error(str(exc)) from exc
    from dataclasses import replace

    moved = 0
    for s in strategies.load():
        if s.model == old and old != new:
            strategies.save(replace(s, model=new))
            moved += 1
    return {"renamed": new, "strategies": moved}


def holdout(body: dict) -> dict:
    from bi_trading.ml.holdout import score_holdout
    from bi_trading.ml.store import load_model
    from bi_trading.ml.train import MLError

    name = str(body.get("name") or "")
    try:
        c = load_model(name).config
        years = [int(y) for y in body.get("years") or []] or _years()
        loaded = load_columns([y for y in years if y in set(_years())], c.timeframe)
        if loaded is None:
            raise MLError("no candles on disk")
        return score_holdout(name, *loaded).as_dict()
    except MLError as exc:
        raise _api_error(str(exc)) from exc


# -- the Model builder ------------------------------------------------------------


def check(body: dict) -> dict:
    from bi_trading.ml import spec as S

    layers = [dict(x) for x in body.get("layers") or [] if isinstance(x, dict)]
    training = {**S.default_training(), **(body.get("training") or {})}
    features = int(body.get("features") or 0)
    classes = 3 if int(body.get("classes") or 2) == 3 else 2
    samples = int(body["samples"]) if body.get("samples") else None
    issues = S.check_layers(layers, training, features, samples, S.INPUT_BARS, classes)
    trace = S.shape_trace(layers, features, S.INPUT_BARS, classes)
    return {
        "issues": [{"level": i.level, "text": i.text} for i in issues],
        "trace": [{"label": lab, "shape": sh.text() if sh else None, "params": p} for lab, sh, p in trace],
        "params": S.parameter_count(layers, features, S.INPUT_BARS, classes),
        "code": S.layer_stack_code(layers, features, S.INPUT_BARS, classes),
    }


def save_architecture(body: dict) -> dict:
    from bi_trading.ml import spec as S
    from bi_trading.ml import store

    name = str(body.get("name") or "").strip()
    if not name:
        raise _api_error("name: a model needs a name")
    layers = [dict(x) for x in body.get("layers") or [] if isinstance(x, dict)]
    training = {**S.default_training(), **(body.get("training") or {})}
    errors = [i.text for i in S.check_layers(layers, training, int(body.get("features") or 1)) if i.level == "error"]
    if errors:
        raise _api_error(errors[0])
    kept = store.save_architecture(S.ModelSpec(name, "custom", {}, layers, training))
    return {"saved": name, "architectures": [a.as_dict() for a in kept]}


def delete_architecture(body: dict) -> dict:
    from bi_trading.ml import store

    kept = store.remove_architecture(str(body.get("name") or ""))
    return {"architectures": [a.as_dict() for a in kept]}


# -- the live call ----------------------------------------------------------------


_BN: dict[str, tuple[float, list]] = {}


def _binance(tf: str, ttl: float = 4.0) -> list[dict]:
    """The latest 500 Binance BTCUSDT candles of a timeframe (the training store's own source), kept `ttl` seconds."""
    import httpx

    hit = _BN.get(tf)
    if hit and time.time() - hit[0] < ttl:
        return hit[1]
    r = httpx.get("https://api.binance.com/api/v3/klines", params={"symbol": "BTCUSDT", "interval": tf, "limit": 500}, timeout=8)
    r.raise_for_status()
    rows = [{"t": k[0], "o": k[1], "h": k[2], "l": k[3], "c": k[4], "v": k[5]} for k in r.json()]
    _BN[tf] = (time.time(), rows)
    return rows


def live(body: dict) -> dict:
    """A saved model's P(up) on the newest closed bar, and the bet it implies on the current window."""
    from types import SimpleNamespace

    from bi_trading.ml import live as L
    from bi_trading.ml.store import load_model
    from bi_trading.ml.train import MLError

    name = str(body.get("model") or "")
    if not name:
        return {"p": None, "reason": "no model chosen"}
    try:
        t = load_model(name)
    except (MLError, OSError, ValueError) as exc:
        return {"p": None, "reason": str(exc)[:200]}
    except Exception as exc:  # missing backend and the like
        return {"p": None, "reason": f"{type(exc).__name__}: {exc}"[:200]}
    now = int(body.get("now") or time.time() * 1000)
    rows = body.get("candles")
    if not rows:                      # the page need not hold the model's timeframe: read it from Binance, as the store was
        try:
            rows = _binance(t.config.timeframe)
        except Exception as exc:
            return {"p": None, "reason": f"no candles for {t.config.timeframe}: {type(exc).__name__}"}
    bars = [SimpleNamespace(t=int(b["t"]), o=float(b["o"]), h=float(b["h"]), l=float(b["l"]), c=float(b["c"]), v=float(b["v"]))
            for b in rows]
    try:
        call = L.live_call(t, bars, now)
    except MLError as exc:
        return {"p": None, "reason": str(exc)[:200]}
    out = {"p": call.p, "stamp": call.stamp, "reason": call.reason, "timeframe": t.config.timeframe, "horizon": t.config.horizon,
           "up": t.config.up, "down": t.config.down, "minEdge": t.config.min_edge, "side": None, "edge": None, "why": ""}
    if call.p is None:
        return out
    ask = lambda k: (float(body[k]) if body.get(k) not in (None, "") else None)  # noqa: E731
    d = L.decide(call.p, t.config.up, t.config.down, t.config.min_edge, ask("upAsk"), ask("downAsk"))
    out.update(side=d.side, edge=d.edge, why=d.reason)
    if body.get("windowStart"):
        w = L.window_reason(t, call.stamp, int(body["windowStart"]))
        if w:
            out.update(side=None, why=w)
    return out


ROUTES = {
    ("GET", "/api/ml/options"): options,
    ("POST", "/api/ml/train"): train_start,
    ("POST", "/api/ml/train/status"): train_status,
    ("POST", "/api/ml/train/stop"): train_stop,
    ("POST", "/api/ml/rule"): rule,
    ("POST", "/api/ml/save"): save,
    ("POST", "/api/ml/model"): model_detail,
    ("POST", "/api/ml/models/delete"): delete_model,
    ("POST", "/api/ml/models/rename"): rename_model,
    ("POST", "/api/ml/holdout"): holdout,
    ("POST", "/api/ml/check"): check,
    ("POST", "/api/ml/architecture"): save_architecture,
    ("POST", "/api/ml/architectures/delete"): delete_architecture,
    ("POST", "/api/ml/live"): live,
}
