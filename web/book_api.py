"""Records the live order book of the Polymarket five-minute BTC markets, to replay strategies on real prices later.

    POST /api/book/start    start recording (and resume by itself whenever the server starts)
    POST /api/book/stop     stop it
    GET  /api/book/status   {on, since, lines, bytesToday, slug, error}

The price history Polymarket serves is a handful of last-trade samples a window; it holds no best bid or ask and no
depth. This keeps what is missing: every few seconds, the top three levels of each side of the Up and Down books,
one JSON line each, in `<web state folder>/book/<UTC day>.jsonl`:

    {"t": ms, "s": "btc-updown-5m-...", "u": [[[bid, size]...], [[ask, size]...]], "d": [same for Down]}

About 10 MB a day. Only public endpoints are read; nothing is sent. Using the files in a backtest is a later step.
"""

from __future__ import annotations

import json
import threading
import time
from pathlib import Path

import httpx

INTERVAL = 2.0
LEVELS = 3
GAMMA = "https://gamma-api.polymarket.com"
CLOB = "https://clob.polymarket.com"

S: dict = {"thread": None, "stop": threading.Event(), "since": None, "lines": 0, "slug": "", "error": ""}


def _folder() -> Path:
    import persist_api

    return persist_api.folder()


def _flag_path() -> Path:
    return _folder() / "recorder.json"


def _set_flag(on: bool) -> None:
    p = _flag_path()
    p.parent.mkdir(parents=True, exist_ok=True)
    p.write_text(json.dumps({"on": on}), encoding="utf-8")


def _wanted() -> bool:
    try:
        return bool(json.loads(_flag_path().read_text(encoding="utf-8")).get("on"))
    except (OSError, ValueError):
        return False


def levels(raw, reverse: bool) -> list[list[float]]:
    """The best `LEVELS` levels of one side of a /book answer, as [price, size]."""
    out = []
    for x in raw or []:
        try:
            price, size = float(x["price"]), float(x["size"])
        except (KeyError, TypeError, ValueError):
            continue
        if size > 0:
            out.append([price, size])
    out.sort(key=lambda lv: lv[0], reverse=reverse)
    return out[:LEVELS]


def book_line(now_ms: int, slug: str, up: dict, down: dict) -> str:
    sides = lambda b: [levels(b.get("bids"), True), levels(b.get("asks"), False)]  # noqa: E731
    return json.dumps({"t": now_ms, "s": slug, "u": sides(up), "d": sides(down)}, separators=(",", ":"))


def _tokens(client: httpx.Client, slug: str):
    from bi_trading.data.polymarket_data import parse_market

    r = client.get(f"{GAMMA}/markets", params={"slug": slug})
    r.raise_for_status()
    market = parse_market(r.json())
    if market is None or len(market.outcomes) < 2:
        return None
    by_name = {o.name.lower(): o.token_id for o in market.outcomes}
    return by_name.get("up", market.outcomes[0].token_id), by_name.get("down", market.outcomes[1].token_id)


def _loop(stop: threading.Event) -> None:
    from bi_trading.data.polymarket_data import market_slug

    slug, tokens = "", None
    with httpx.Client(timeout=8.0) as client:
        while not stop.is_set():
            started = time.time()
            try:
                now_slug = market_slug(started)
                if now_slug != slug or tokens is None:
                    tokens = _tokens(client, now_slug)
                    slug = now_slug
                    S["slug"] = slug
                if tokens is not None:
                    books = []
                    for token in tokens:
                        r = client.get(f"{CLOB}/book", params={"token_id": token})
                        r.raise_for_status()
                        books.append(r.json())
                    day = time.strftime("%Y-%m-%d", time.gmtime(started))
                    path = _folder() / "book" / f"{day}.jsonl"
                    path.parent.mkdir(parents=True, exist_ok=True)
                    with path.open("a", encoding="utf-8") as f:
                        f.write(book_line(int(started * 1000), slug, books[0], books[1]) + "\n")
                    S["lines"] += 1
                S["error"] = ""
            except (httpx.HTTPError, OSError, ValueError, KeyError) as exc:
                S["error"] = f"{type(exc).__name__}: {exc}"[:200]
                stop.wait(5.0)
            stop.wait(max(0.2, INTERVAL - (time.time() - started)))


def start(_body: dict | None = None) -> dict:
    if not (S["thread"] and S["thread"].is_alive()):
        S["stop"] = threading.Event()
        S["since"], S["lines"], S["error"] = int(time.time() * 1000), 0, ""
        S["thread"] = threading.Thread(target=_loop, args=(S["stop"],), daemon=True, name="book-recorder")
        S["thread"].start()
    _set_flag(True)
    return status()


def stop(_body: dict | None = None) -> dict:
    S["stop"].set()
    _set_flag(False)
    return status()


def status(_body: dict | None = None) -> dict:
    day = time.strftime("%Y-%m-%d", time.gmtime())
    try:
        size = (_folder() / "book" / f"{day}.jsonl").stat().st_size
    except OSError:
        size = 0
    on = bool(S["thread"] and S["thread"].is_alive() and not S["stop"].is_set())
    return {"on": on, "since": S["since"], "lines": S["lines"], "bytesToday": size, "slug": S["slug"], "error": S["error"], "interval": INTERVAL}


ROUTES = {
    ("POST", "/api/book/start"): start,
    ("POST", "/api/book/stop"): stop,
    ("GET", "/api/book/status"): status,
}

if _wanted():          # recording was on when the server last ran: carry on
    start()
