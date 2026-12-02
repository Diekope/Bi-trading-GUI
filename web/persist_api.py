"""Durable copies of what the page keeps in the browser: the paper account and the log.

    POST /api/persist/save   {key: "paper" | "log", data}   write it to disk
    POST /api/persist/load   {key}                          read it back ({data: null} when there is none)

The browser's own storage can be cleared, differs between browsers and between localhost and 127.0.0.1, and a hot
page can lose the last seconds. These files live in `~/.config/bi-trading/web` (or `BI_TRADING_WEBSTATE`):

    paper.json            the paper account (cash, open positions, closed trades, curve); a stale copy never
                          overwrites a newer one; `paper.prev.json` is the one before, `paper-<day>.json` the
                          first save of each day (the last 14 days are kept)
    log.json              the log, merged with what is already there (up to 20,000 events)
    orders.jsonl          every order, close, discard, rejection and settlement, appended once and never trimmed
"""

from __future__ import annotations

import json
import os
import time
from pathlib import Path

LOG_MAX = 20_000
KEPT_DAYS = 14
AUDIT = {"ORDER", "CLOSE", "DISCARD", "REJECT", "SETTLE", "PAPER", "LIVE", "AUTO"}


def _err(text: str) -> Exception:
    import engine_api

    return engine_api.ApiError(text)


def folder() -> Path:
    return Path(os.environ.get("BI_TRADING_WEBSTATE", "~/.config/bi-trading/web")).expanduser()


def _write(path: Path, text: str) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_name(path.name + ".tmp")
    tmp.write_text(text, encoding="utf-8")
    os.replace(tmp, path)                   # whole file or nothing, never half a write


def _read(path: Path):
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return None


def _save_paper(data) -> dict:
    if not isinstance(data, dict) or not isinstance(data.get("cash"), dict) or not isinstance(data.get("positions"), list):
        raise _err("data: not a paper account")
    path = folder() / "paper.json"
    old = _read(path)
    if isinstance(old, dict) and float(old.get("_ts") or 0) > float(data.get("_ts") or 0):
        return {"saved": False, "newer": True, "at": old.get("_ts")}     # an older page must not clobber a newer one
    if old is not None:
        _write(folder() / "paper.prev.json", json.dumps(old))
    day = folder() / f"paper-{time.strftime('%Y-%m-%d')}.json"
    if not day.exists() and old is not None:
        _write(day, json.dumps(old))
        for stale in sorted(folder().glob("paper-????-??-??.json"))[:-KEPT_DAYS]:
            stale.unlink(missing_ok=True)
    _write(path, json.dumps(data))
    return {"saved": True, "at": data.get("_ts")}


def _save_log(data) -> dict:
    if not isinstance(data, list):
        raise _err("data: not a list of events")
    path = folder() / "log.json"
    have = _read(path)
    have = have if isinstance(have, list) else []
    seen = {(e.get("t"), e.get("message")) for e in have if isinstance(e, dict)}
    fresh = [e for e in data if isinstance(e, dict) and (e.get("t"), e.get("message")) not in seen]
    merged = sorted(have + fresh, key=lambda e: -(e.get("t") or 0))[:LOG_MAX]
    _write(path, json.dumps(merged))
    audit = [e for e in fresh if str(e.get("event", "")).upper() in AUDIT]
    if audit:
        with (folder() / "orders.jsonl").open("a", encoding="utf-8") as f:
            for e in sorted(audit, key=lambda e: e.get("t") or 0):
                f.write(json.dumps(e) + "\n")
    return {"saved": True, "count": len(merged), "new": len(fresh)}


def save(body: dict) -> dict:
    key = body.get("key")
    if key == "paper":
        return _save_paper(body.get("data"))
    if key == "log":
        return _save_log(body.get("data"))
    raise _err("key: paper or log")


def load(body: dict) -> dict:
    key = body.get("key")
    if key not in ("paper", "log"):
        raise _err("key: paper or log")
    return {"data": _read(folder() / f"{key}.json")}


ROUTES = {
    ("POST", "/api/persist/save"): save,
    ("POST", "/api/persist/load"): load,
}
