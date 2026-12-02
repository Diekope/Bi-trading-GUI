"""The Settings screen, on the desktop app's own settings.json and key store.

    GET  /api/settings/backtest      the Backtest defaults card
    POST /api/settings/backtest      save it ({reset: true} restores the defaults)
    GET  /api/settings/general       start page and data folder
    POST /api/settings/general       save it
    GET  /api/settings/accounts      the addresses, the network and whether a key is stored (never the key)
    POST /api/live/account           {venue, address, testnet, signature_type} save an address
    POST /api/live/key               {venue, key} store a private key in the Keychain; {venue, clear: true} removes it
    GET  /api/formula                the functions a rule may call, with their argument counts

The key routes sit under /api/live/ so `serve.py` only takes them from this page itself. A key goes from the
page to the Keychain and is never returned: the page only learns whether one is stored.
"""

from __future__ import annotations

from dataclasses import asdict

from bi_trading.engine.formula import EXIT_FUNCTIONS, FIELD_NOTES, FUNCTION_NOTES, FUNCTIONS
from bi_trading.state import accounts as A
from bi_trading.state import settings as S


def _err(text: str) -> Exception:
    import engine_api

    return engine_api.ApiError(text)


def _backtest() -> dict:
    d = asdict(S.Settings.load().backtest)
    d.pop("venues", None)
    return d


def get_backtest(_body: dict | None = None) -> dict:
    return _backtest()


def save_backtest(body: dict) -> dict:
    cur = S.Settings.load().backtest
    if body.get("reset"):
        merged = {}
    else:
        merged = {**asdict(cur), **{k: body[k] for k in _backtest() if k in body}}
    # `load` clamps every number to its range and drops what is not a choice.
    S.save_backtest_defaults(S.BacktestDefaults.load(merged, environment={}))
    return _backtest()


def get_general(_body: dict | None = None) -> dict:
    g = S.Settings.load().general
    return {"start_page": g.start_page, "data_folder": g.data_folder, "start_pages": list(S.START_PAGES)}


def save_general(body: dict) -> dict:
    g = S.Settings.load().general
    merged = {"start_page": body.get("start_page", g.start_page), "data_folder": body.get("data_folder", g.data_folder)}
    S.save_general(S.GeneralSettings.load(merged, environment={}))
    return get_general()


def get_accounts(_body: dict | None = None) -> dict:
    a = A.load_accounts()
    return {
        "hyperliquid": {"address": a.hyperliquid.address, "testnet": a.hyperliquid.testnet, "keySaved": bool(A.get_secret(A.HL_KEY))},
        "polymarket": {"address": a.polymarket.address, "signatureType": a.polymarket.signature_type, "keySaved": bool(A.get_secret(A.PM_KEY))},
    }


def save_account(body: dict) -> dict:
    v = str(body.get("venue") or "").lower()
    a = A.load_accounts()
    address = str(body.get("address", "")).strip()
    if address and not A.valid_address(address):
        raise _err("address: 0x followed by 40 hex characters")
    if v == "hyperliquid":
        a = A.Accounts(A.HyperliquidAccount(address, bool(body.get("testnet", a.hyperliquid.testnet))), a.polymarket)
    elif v == "polymarket":
        sig = int(body.get("signature_type", a.polymarket.signature_type) or 0)
        a = A.Accounts(a.hyperliquid, A.PolymarketAccount(address, sig if sig in (0, 1, 2) else 0))
    else:
        raise _err("venue: hyperliquid or polymarket")
    A.save_accounts(a)
    return get_accounts()


def save_key(body: dict) -> dict:
    v = str(body.get("venue") or "").lower()
    name = {"hyperliquid": A.HL_KEY, "polymarket": A.PM_KEY}.get(v)
    if name is None:
        raise _err("venue: hyperliquid or polymarket")
    if body.get("clear"):
        A.set_secret(name, "")
    else:
        key = str(body.get("key") or "").strip()
        if not A.valid_private_key(key):
            raise _err("key: 0x followed by 64 hex characters")
        A.set_secret(name, key)
    return get_accounts()


def formula(_body: dict | None = None) -> dict:
    return {"functions": {k: list(v) for k, v in FUNCTIONS.items()}, "exitFunctions": sorted(EXIT_FUNCTIONS), "notes": {**FIELD_NOTES, **FUNCTION_NOTES}}


ROUTES = {
    ("GET", "/api/settings/backtest"): get_backtest,
    ("POST", "/api/settings/backtest"): save_backtest,
    ("GET", "/api/settings/general"): get_general,
    ("POST", "/api/settings/general"): save_general,
    ("GET", "/api/settings/accounts"): get_accounts,
    ("POST", "/api/live/account"): save_account,
    ("POST", "/api/live/key"): save_key,
    ("GET", "/api/formula"): formula,
}
