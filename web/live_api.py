"""LIVE mode: real orders through the desktop app's own venue adapters, behind the desktop app's own guards.

    GET  /api/live/status     armed or not, which venues have keys (never the keys), the stake cap, the network
    POST /api/live/balance    {venue} the venue's free collateral
    POST /api/live/order      {venue, ...} one order (Hyperliquid BTC perp by dollars, or a Polymarket dollar bet)
    POST /api/live/close      {venue: hyperliquid, price} close the whole BTC position, reduce-only
    POST /api/live/sell       {venue: polymarket, token, shares, bid, tick} sell shares of an outcome
    GET  /api/live/settings   the Trading defaults card of settings.json (leverage, stakes, limits, confirm, Place real orders)
    POST /api/live/settings   save it; turning Place real orders ON needs `confirmed: true`, the page's confirm dialog

Nothing goes out unless every one of these holds, checked here and not by the page:
  * **Place real orders** is on in Settings -> Trading defaults (`state.orders.armed`), off by default;
  * the venue is connected: its key is in the Keychain and its address is in settings (`config_for`);
  * the request says `confirmed: true`, which the page sets only after its confirm dialog (a dialog the
    setting `confirm_orders` makes mandatory: with it on, a request without `confirmed` is refused);
  * a Polymarket bet is at least $1 and is cut to the max stake, as the desktop's bet bar does.
The keys stay in `state.accounts` (macOS Keychain); they are read here to build the adapter and never returned.
Orders are sized and priced exactly as the desktop's trade form and Polymarket column do.
"""

from __future__ import annotations

import contextlib
import threading

from bi_trading.state.orders import HL_BTC, armed, config_for
from bi_trading.state.settings import Settings
from bi_trading.venues import get_venue
from bi_trading.venues.base import Instrument, OrderRequest, VenueError, friendly_message
from bi_trading.venues.runner import AsyncRunner

BET_ROOM = 0.03        # how far above the ask a bet may pay (desktop: ui/main_window.py)
MIN_STAKE = 1.0
TIMEOUT = 30.0

_runner: AsyncRunner | None = None
_adapters: dict[str, tuple[str, object]] = {}      # venue -> (config key, connected adapter); touched on the runner's loop
_lock = threading.Lock()


def _err(text: str) -> Exception:
    import engine_api

    return engine_api.ApiError(text)


def _loop() -> AsyncRunner:
    global _runner
    with _lock:
        if _runner is None:
            _runner = AsyncRunner("web-orders").start()
        return _runner


async def _adapter(venue: str, config: dict):
    key = repr(sorted(config.items(), key=lambda kv: kv[0]))
    cached = _adapters.get(venue)
    if cached is not None and cached[0] == key:
        return cached[1]
    if cached is not None:
        with contextlib.suppress(Exception):
            await cached[1].close()
        _adapters.pop(venue, None)
    adapter = get_venue(venue, **config)
    await adapter.connect()
    _adapters[venue] = (key, adapter)
    return adapter


async def _drop(venue: str) -> None:
    cached = _adapters.pop(venue, None)
    if cached is not None:
        with contextlib.suppress(Exception):
            await cached[1].close()


def _run(venue: str, config: dict, action):
    """Run `action(adapter)` on the venues' loop; a failure drops the client so the next call rebuilds it."""
    async def go():
        try:
            return await action(await _adapter(venue, config))
        except Exception:
            await _drop(venue)
            raise

    return _loop().submit(go()).result(timeout=TIMEOUT)


def _venue(body: dict) -> str:
    v = str(body.get("venue") or "").lower()
    if v not in ("hyperliquid", "polymarket"):
        raise _err("venue: hyperliquid or polymarket")
    return v


def _gate(venue: str, body: dict) -> dict:
    """The adapter config, or the reason an order must not go out. The one place the guards live."""
    s = Settings.load().trading
    if not armed():
        raise _err("dry run: turn on Place real orders in Settings (Trading defaults) to send real orders")
    config = config_for(venue)
    if config is None:
        raise _err(f"{venue} is not connected: add its key and address in the desktop app's Settings")
    if s.confirm_orders and body.get("confirmed") is not True:
        raise _err("this order was not confirmed")
    return config


def _num(body: dict, key: str, lo: float, hi: float = 1e12) -> float:
    try:
        v = float(body.get(key))
    except (TypeError, ValueError):
        raise _err(f"{key}: a number is needed") from None
    if not (lo <= v <= hi) or v != v:
        raise _err(f"{key}: between {lo:g} and {hi:g}")
    return v


def _tick_round(value: float, tick: float) -> float:
    tick = tick if tick and tick > 0 else 0.01
    return round(round(value / tick) * tick, 4)


def status(_body: dict | None = None) -> dict:
    s = Settings.load().trading
    hl, pm = config_for("hyperliquid"), config_for("polymarket")
    return {
        "armed": armed(), "confirm": s.confirm_orders, "maxStake": s.max_stake, "dailyLossLimit": s.daily_loss_limit,
        "venues": {"hyperliquid": {"connected": hl is not None, "testnet": bool(hl and hl.get("testnet"))},
                   "polymarket": {"connected": pm is not None}},
        "minStake": MIN_STAKE,
    }


def balance(body: dict) -> dict:
    venue = _venue(body)
    config = config_for(venue)
    if config is None:
        raise _err(f"{venue} is not connected")
    try:
        got = _run(venue, config, lambda a: a.balances())
    except Exception as exc:
        raise _err(f"{type(exc).__name__}: {friendly_message(exc)}"[:240]) from exc
    return {"venue": venue, "free": float(got[0].free) if got else 0.0, "locked": float(got[0].locked) if got else 0.0}


def _ack(ack, order: OrderRequest) -> dict:
    return {"accepted": bool(ack.accepted), "reason": ack.reason, "detail": ack.detail, "shares": ack.shares, "dollars": ack.dollars,
            "id": ack.venue_order_id, "side": order.side, "price": order.price, "size": order.size}


def order(body: dict) -> dict:
    venue = _venue(body)
    config = _gate(venue, body)
    s = Settings.load().trading
    if venue == "hyperliquid":
        side = str(body.get("side") or "").lower()
        if side not in ("long", "short"):
            raise _err("side: long or short")
        usd = _num(body, "usd", 1.0)
        ref = _num(body, "price", 1.0)
        lev = int(_num(body, "leverage", 1, 50))
        buy = side == "long"
        req = OrderRequest(instrument=HL_BTC, side="buy" if buy else "sell", price=round(ref * (1.002 if buy else 0.998), 1),
                           size=round(usd / ref, 5), market=True, leverage=lev)
    else:
        stake = _num(body, "stake", 0.0)
        if s.max_stake > 0 and stake > s.max_stake:
            stake = s.max_stake
        if stake < MIN_STAKE:
            raise _err(f"the smallest bet is ${MIN_STAKE:g}")
        token = str(body.get("token") or "")
        if not token:
            raise _err("token: which outcome?")
        tick = float(body.get("tick") or 0.01)
        ask = _num(body, "price", 0.001, 0.999)
        cap = min(0.99, _tick_round(ask + BET_ROOM, tick))
        req = OrderRequest(instrument=Instrument(venue="polymarket", symbol=token, tick=tick, size_step=0.01), side="buy", price=cap,
                           size=0.0, notional=stake)
    try:
        ack = _run(venue, config, lambda a: a.submit(req))
    except Exception as exc:
        text = friendly_message(exc)
        raise _err(text if isinstance(exc, VenueError) else f"{type(exc).__name__}: {text}"[:240]) from exc
    return {"venue": venue, "testnet": bool(config.get("testnet")), **_ack(ack, req)}


def close(body: dict) -> dict:
    venue = _venue(body)
    if venue != "hyperliquid":
        raise _err("only Hyperliquid closes a whole position; sell a Polymarket outcome instead")
    config = _gate(venue, body)
    price = body.get("price")
    try:
        ack, req = _run(venue, config, lambda a: a.close_position(HL_BTC, float(price) if price else None))
    except Exception as exc:
        text = friendly_message(exc)
        raise _err(text if isinstance(exc, VenueError) else f"{type(exc).__name__}: {text}"[:240]) from exc
    return {"venue": venue, "testnet": bool(config.get("testnet")), **_ack(ack, req)}


def sell(body: dict) -> dict:
    venue = _venue(body)
    if venue != "polymarket":
        raise _err("sell is for Polymarket outcomes")
    config = _gate(venue, body)
    token = str(body.get("token") or "")
    if not token:
        raise _err("token: which outcome?")
    shares = round(_num(body, "shares", 0.01), 2)
    tick = float(body.get("tick") or 0.01)
    bid = _num(body, "bid", 0.0, 0.999)
    floor = _tick_round(max(tick, bid - BET_ROOM), tick)
    req = OrderRequest(instrument=Instrument(venue="polymarket", symbol=token, tick=tick, size_step=0.01), side="sell", price=floor,
                       size=shares, market=True)
    try:
        ack = _run(venue, config, lambda a: a.submit(req))
    except Exception as exc:
        text = friendly_message(exc)
        raise _err(text if isinstance(exc, VenueError) else f"{type(exc).__name__}: {text}"[:240]) from exc
    return {"venue": venue, **_ack(ack, req)}


def _trading() -> dict:
    t = Settings.load().trading
    return {k: getattr(t, k) for k in ("leverage", "margin_mode", "size", "polymarket_stake", "max_stake", "daily_loss_limit",
                                       "confirm_orders", "auto_bet", "live_orders")}


def get_settings(_body: dict | None = None) -> dict:
    return _trading()


def save_settings(body: dict) -> dict:
    from bi_trading.state.settings import TradingDefaults, save_trading_defaults

    now = _trading()
    merged = {**now, **{k: body[k] for k in now if k in body}}
    if merged["live_orders"] and not now["live_orders"] and body.get("confirmed") is not True:
        raise _err("turning on real orders needs the confirm dialog")
    # `load` clamps every number to its range, so a bad value cannot slip through.
    clean = TradingDefaults.load(merged, environment={})
    save_trading_defaults(clean)
    return _trading()


ROUTES = {
    ("GET", "/api/live/settings"): get_settings,
    ("POST", "/api/live/settings"): save_settings,
    ("GET", "/api/live/status"): status,
    ("POST", "/api/live/balance"): balance,
    ("POST", "/api/live/order"): order,
    ("POST", "/api/live/close"): close,
    ("POST", "/api/live/sell"): sell,
}
