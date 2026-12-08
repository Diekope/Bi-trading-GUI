"""The /api bridge to the engine, on a throwaway candle store and strategies file.

    uv run python -m unittest web/test/test_engine_api.py
"""

from __future__ import annotations

import json
import math
import os
import sys
import tempfile
import threading
import time
import unittest
import urllib.error
import urllib.request
from pathlib import Path
from unittest import mock

WEB = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(WEB))

TMP = tempfile.TemporaryDirectory()
# This module's own environment, in place only while it loads and while its tests run: every test file is loaded before
# any test runs, so a variable left set here would be read by all the others.
ENV = mock.patch.dict(os.environ, {"BI_TRADING_DATA": TMP.name, "BI_TRADING_STRATEGIES": str(Path(TMP.name) / "strategies.json")})
ENV.start()

import engine_api  # noqa: E402
import serve  # noqa: E402
from bi_trading.data import candles  # noqa: E402

NOW_MS = int(time.time() * 1000) // 60_000 * 60_000


def _seed_candles(days: int = 3) -> None:
    rows, price = [], 50_000.0
    for i in range(days * 1440):
        t = NOW_MS - (days * 1440 - i) * 60_000
        move = 40 * math.sin(i / 37) + 15 * math.sin(i / 7)
        o, c = price, price + move * 0.1
        rows.append((t, o, max(o, c) + 5, min(o, c) - 5, c, 1.0 + (i % 50 == 0) * 10))
        price = c
    by_year: dict[int, list] = {}
    for r in rows:
        by_year.setdefault(time.gmtime(r[0] / 1000).tm_year, []).append(r)
    for year, part in by_year.items():
        candles.append_rows(candles.candle_file(year), part)


_seed_candles()
ENV.stop()


def setUpModule() -> None:
    ENV.start()


def tearDownModule() -> None:
    ENV.stop()


class EngineApi(unittest.TestCase):
    def test_parse(self):
        self.assertTrue(engine_api.check_rule({"text": "close > sma(close, 20)"})["ok"])
        bad = engine_api.check_rule({"text": "close >"})
        self.assertFalse(bad["ok"])
        self.assertIn("line 1", bad["error"])
        # Polymarket words only read on Polymarket
        self.assertFalse(engine_api.check_rule({"text": "up_price < 0.4"})["ok"])
        self.assertTrue(engine_api.check_rule({"text": "up_price < 0.4", "venue": "Polymarket"})["ok"])
        self.assertTrue(engine_api.check_rule({"text": "pnl >= tp", "kind": "exit"})["ok"])

    def test_resample(self):
        c = engine_api.load_candles(NOW_MS - 3 * 86_400_000, NOW_MS)
        r = engine_api.resample(c, 15)
        self.assertLess(len(r["timestamp"]), len(c["timestamp"]) / 14)
        self.assertTrue((r["timestamp"] % (15 * 60_000) == 0).all())
        self.assertAlmostEqual(r["volume"].sum(), c["volume"].sum())
        self.assertTrue((r["high"] >= r["low"]).all())

    def test_hyperliquid_run(self):
        out = engine_api.run_hyperliquid({"entry": "close > sma(close, 20)", "timeframe": "5m", "days": 3, "tp": 0.05, "sl": 0.05})
        self.assertGreater(out["bars"], 100)
        self.assertGreater(out["trades"], 0)
        self.assertEqual(out["exit"], engine_api.DEFAULT_EXIT)     # empty exit = TP or SL
        self.assertLessEqual(len(out["curves"]["strategy"]), engine_api.MAX_POINTS)
        self.assertNotIn("End of data", [r["label"] for r in out["reasons"]][:1])
        json.dumps(out)                                             # the page gets JSON

    def test_year_span(self):
        first, last = engine_api._span({"year": 2021})
        self.assertEqual(engine_api._iso(first), "2021-01-01 00:00")
        self.assertEqual(engine_api._iso(last), "2021-12-31 23:59")
        with self.assertRaises(engine_api.ApiError):
            engine_api._span({"year": "abc"})

    def test_year_range_and_sweep(self):
        first, last = engine_api._span({"year_from": 2019, "year_to": 2020})
        self.assertEqual(engine_api._iso(first)[:4], "2019")
        self.assertEqual(engine_api._iso(last)[:10], "2020-12-31")
        with self.assertRaises(engine_api.ApiError):
            engine_api._span({"year_from": 2021, "year_to": 2020})
        out = engine_api.sweep({"entry": "close > sma(close, 20)", "timeframe": "5m", "days": 3, "tps": "0.05, 0.1", "sls": [0.05]})
        self.assertEqual(len(out["cells"]), 2)
        self.assertTrue(out["usesTpSl"])                      # the empty exit is pnl >= tp or pnl <= -sl
        self.assertNotEqual(out["cells"][0]["trades"], 0)
        with self.assertRaises(engine_api.ApiError):
            engine_api.sweep({"entry": "close > open", "tps": "a, b"})

    def test_delete(self):
        engine_api.save_strategy({"name": "gone", "entry": "close > open"})
        engine_api.delete_strategy({"name": "gone"})
        self.assertNotIn("gone", [s["name"] for s in engine_api.list_strategies()["strategies"]])

    def test_live_walk(self):
        out = engine_api.play_start({"entry": "close > sma(close, 20)", "timeframe": "5m", "year_from": time.gmtime().tm_year,
                                     "year_to": time.gmtime().tm_year, "tp": 0.05, "sl": 0.05})
        self.assertEqual(out["index"], 0)
        self.assertGreater(out["total"], 100)
        step = engine_api.play_step({"id": out["id"], "ticks": 30})
        self.assertGreater(step["index"], 0)
        self.assertLessEqual(len(step["candles"]), 160)
        end = engine_api.play_end({"id": out["id"]})
        self.assertTrue(end["done"])
        self.assertEqual(end["index"], end["total"])
        self.assertLessEqual(end["stats"]["maxDD"], 0)
        with self.assertRaises(engine_api.ApiError):
            engine_api.play_step({"id": "nope"})

    def test_errors(self):
        with self.assertRaises(engine_api.ApiError):
            engine_api.run_hyperliquid({"entry": "", "timeframe": "5m"})
        with self.assertRaises(engine_api.ApiError):
            engine_api.run_hyperliquid({"entry": "close > open", "timeframe": "7m"})
        with self.assertRaises(engine_api.ApiError):
            engine_api.run_hyperliquid({"entry": "close > open", "tp": "abc"})
        with self.assertRaises(engine_api.ApiError):
            engine_api.run_polymarket({})

    def test_save_and_list(self):
        engine_api.save_strategy({"name": "t1", "entry": "close > open", "exit": "pnl >= tp"})
        engine_api.save_strategy({"name": "pm1", "entry": "up_price < 0.3", "venue": "Polymarket"})
        got = {s["name"]: s for s in engine_api.list_strategies()["strategies"]}
        self.assertEqual(got["t1"]["venue"], "Hyperliquid")
        self.assertEqual(got["pm1"]["venue"], "Polymarket")
        with self.assertRaises(engine_api.ApiError):
            engine_api.save_strategy({"name": "bad", "entry": "close >"})


class Streaks(unittest.TestCase):
    def test_current_best_and_worst(self):
        won = [True, True, False, False, False, True, True, True, False]
        self.assertEqual(engine_api._streaks(won), {"streak": -1, "bestWin": 3, "worstLoss": 3})
        self.assertEqual(engine_api._streaks([True, True]), {"streak": 2, "bestWin": 2, "worstLoss": 0})
        self.assertEqual(engine_api._streaks([]), {"streak": 0, "bestWin": 0, "worstLoss": 0})


class Routes(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.httpd = serve.make_http(0)
        cls.port = cls.httpd.server_port
        threading.Thread(target=cls.httpd.serve_forever, daemon=True).start()

    @classmethod
    def tearDownClass(cls):
        cls.httpd.shutdown()

    def call(self, path, body=None, headers=None):
        req = urllib.request.Request(f"http://127.0.0.1:{self.port}{path}", method="POST" if body is not None else "GET",
                                     data=json.dumps(body).encode() if body is not None else None, headers=headers or {})
        try:
            with urllib.request.urlopen(req, timeout=30) as r:
                return r.status, json.loads(r.read())
        except urllib.error.HTTPError as e:
            return e.code, json.loads(e.read())

    def test_status_and_run(self):
        code, out = self.call("/api/status")
        self.assertEqual(code, 200)
        self.assertTrue(out["candles"])
        code, out = self.call("/api/backtest", {"entry": "close > open", "timeframe": "15m", "days": 3})
        self.assertEqual(code, 200, out)

    def test_bad_request_is_400(self):
        code, out = self.call("/api/backtest", {"entry": "close >"})
        self.assertEqual(code, 400)
        self.assertIn("entry", out["error"])

    def test_unknown_route_and_cross_origin(self):
        self.assertEqual(self.call("/api/nope")[0], 404)
        code, _ = self.call("/api/strategies", {"name": "x"}, {"Origin": "http://evil.example"})
        self.assertEqual(code, 403)


if __name__ == "__main__":
    unittest.main()
