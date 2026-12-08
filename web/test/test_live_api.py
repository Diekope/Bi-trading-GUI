"""LIVE mode's guards, the saved-runs store and the ML validator, with nothing sent anywhere.

The venue call is replaced by a function that records the request, so no adapter, key or network is touched.

    uv run python -m unittest web/test/test_live_api.py
"""

from __future__ import annotations

import json
import os
import sys
import tempfile
import unittest
from pathlib import Path
from unittest import mock

WEB = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(WEB))

TMP = tempfile.TemporaryDirectory()
# This module's own environment, in place only while it loads and while its tests run: every test file is loaded before
# any test runs, so a variable left set here would be read by all the others.
ENV = mock.patch.dict(os.environ, {
    "BI_TRADING_DATA": TMP.name,
    **{key: str(Path(TMP.name) / name) for key, name in (
        ("BI_TRADING_SETTINGS", "settings.json"), ("BI_TRADING_RUNS", "runs.json"), ("BI_TRADING_ARCHITECTURES", "arch.json"),
        ("BI_TRADING_SECRETS", "secrets.json"), ("BI_TRADING_MODELS", "models"))},
})
ENV.start()

import engine_api  # noqa: E402
import live_api  # noqa: E402
import ml_api  # noqa: E402
from bi_trading.state.settings import TradingDefaults, save_trading_defaults  # noqa: E402
ENV.stop()


def setUpModule() -> None:
    ENV.start()


def tearDownModule() -> None:
    ENV.stop()

CONFIG = {"private_key": "k", "account_address": "0x" + "1" * 40, "testnet": True}


def settings(**kw) -> None:
    save_trading_defaults(TradingDefaults.load({"live_orders": True, "confirm_orders": True, "max_stake": 50, **kw}, environment={}))


class Recorder:
    """Stands in for `_run`: keeps the request instead of sending it."""

    def __init__(self):
        self.sent = []

    def __call__(self, venue, config, action):
        class Adapter:
            async def submit(_, req):
                self.sent.append(req)
                return mock.Mock(accepted=True, reason=None, detail="matched", shares=1.0, dollars=1.0, venue_order_id="x")

            async def close_position(_, inst, price):
                return mock.Mock(accepted=True, reason=None, detail="", shares=0, dollars=0, venue_order_id="x"), mock.Mock(side="sell", price=1, size=1)
        import asyncio
        out = asyncio.run(action(Adapter()))
        return out


class LiveGuards(unittest.TestCase):
    def call(self, fn, body, connected=True):
        rec = Recorder()
        with mock.patch.object(live_api, "config_for", lambda v: dict(CONFIG) if connected else None), mock.patch.object(live_api, "_run", rec):
            try:
                return fn(body), rec
            except engine_api.ApiError as e:
                return str(e), rec

    def test_dry_run_refuses_everything(self):
        settings(live_orders=False)
        out, rec = self.call(live_api.order, {"venue": "hyperliquid", "side": "long", "usd": 10, "price": 70000, "leverage": 2, "confirmed": True})
        self.assertIn("dry run", out)
        self.assertEqual(rec.sent, [])

    def test_not_connected_refuses(self):
        settings()
        out, rec = self.call(live_api.order, {"venue": "polymarket", "token": "t", "stake": 5, "price": 0.5, "confirmed": True}, connected=False)
        self.assertIn("not connected", out)
        self.assertEqual(rec.sent, [])

    def test_unconfirmed_refused_when_confirm_is_on(self):
        settings(confirm_orders=True)
        out, rec = self.call(live_api.order, {"venue": "hyperliquid", "side": "long", "usd": 10, "price": 70000, "leverage": 2})
        self.assertIn("not confirmed", out)
        self.assertEqual(rec.sent, [])

    def test_hyperliquid_order_is_sized_like_the_desktop_form(self):
        settings()
        out, rec = self.call(live_api.order, {"venue": "hyperliquid", "side": "long", "usd": 700, "price": 70000, "leverage": 5, "confirmed": True})
        self.assertTrue(out["accepted"])
        req = rec.sent[0]
        self.assertEqual((req.side, req.price, req.size, req.market, req.leverage), ("buy", 70140.0, 0.01, True, 5))
        self.assertTrue(out["testnet"])

    def test_polymarket_stake_is_cut_to_the_cap_and_the_price_has_room(self):
        settings(max_stake=50)
        out, rec = self.call(live_api.order, {"venue": "polymarket", "token": "tok", "stake": 500, "price": 0.62, "tick": 0.01, "confirmed": True})
        self.assertTrue(out["accepted"])
        req = rec.sent[0]
        self.assertEqual(req.notional, 50)
        self.assertAlmostEqual(req.price, 0.65)
        self.assertEqual(req.instrument.symbol, "tok")

    def test_polymarket_minimum_bet(self):
        settings()
        out, rec = self.call(live_api.order, {"venue": "polymarket", "token": "tok", "stake": 0.5, "price": 0.5, "confirmed": True})
        self.assertIn("smallest bet", out)
        self.assertEqual(rec.sent, [])

    def test_bad_numbers_are_refused(self):
        settings()
        for body in ({"venue": "hyperliquid", "side": "long", "usd": -5, "price": 7e4, "leverage": 2},
                     {"venue": "hyperliquid", "side": "sideways", "usd": 5, "price": 7e4, "leverage": 2},
                     {"venue": "hyperliquid", "side": "long", "usd": 5, "price": 7e4, "leverage": 500}):
            out, rec = self.call(live_api.order, {**body, "confirmed": True})
            self.assertIsInstance(out, str, body)
            self.assertEqual(rec.sent, [])

    def test_turning_real_orders_on_needs_the_dialog(self):
        settings(live_orders=False)
        with self.assertRaises(engine_api.ApiError):
            live_api.save_settings({"live_orders": True})
        self.assertFalse(live_api.get_settings()["live_orders"])
        self.assertTrue(live_api.save_settings({"live_orders": True, "confirmed": True})["live_orders"])

    def test_settings_numbers_are_clamped(self):
        out = live_api.save_settings({"leverage": 9999, "max_stake": -4})
        self.assertEqual((out["leverage"], out["max_stake"]), (20, 0.0))

    def test_status_never_carries_a_key(self):
        settings()
        with mock.patch.object(live_api, "config_for", lambda v: dict(CONFIG)):
            self.assertNotIn("private_key", json.dumps(live_api.status()))


class MlValidator(unittest.TestCase):
    def test_options_and_check(self):
        o = ml_api.options()
        self.assertEqual([k["key"] for k in o["kinds"]], ["gbm", "forest", "logistic", "mlp"])
        self.assertIn("Input", o["guide"])
        ok = ml_api.check({"layers": [{"kind": "Dense", "units": 16, "activation": "ReLU"}], "features": 6})
        self.assertFalse([i for i in ok["issues"] if i["level"] == "error"])
        bad = ml_api.check({"layers": [{"kind": "Dense", "units": 16}, {"kind": "LSTM", "units": 8}], "features": 6})
        self.assertTrue([i for i in bad["issues"] if i["level"] == "error"])

    def test_architecture_round_trip_and_refusal(self):
        layers = [{"kind": "LSTM", "units": 8}, {"kind": "Dense", "units": 4, "activation": "ReLU"}]
        self.assertEqual(ml_api.save_architecture({"name": "a1", "layers": layers, "features": 5})["saved"], "a1")
        self.assertEqual([a["name"] for a in ml_api.options()["architectures"]], ["a1"])
        with self.assertRaises(engine_api.ApiError):
            ml_api.save_architecture({"name": "bad", "layers": [{"kind": "Dense", "units": 4}, {"kind": "LSTM", "units": 4}], "features": 5})
        self.assertEqual(ml_api.delete_architecture({"name": "a1"})["architectures"], [])

    def test_train_without_candles_says_so(self):
        cfg = {"spec": {"name": "x", "kind": "gbm"}, "features": ["ret1"], "timeframe": "5m"}
        with self.assertRaises(engine_api.ApiError) as ctx:
            ml_api.train_start({"config": cfg})
        self.assertIn("no candles", str(ctx.exception))


if __name__ == "__main__":
    unittest.main()
