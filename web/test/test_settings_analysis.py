"""Settings routes, the key store, walk-forward, trade candles and the Polymarket stake cap, all on temporary files.

    uv run python -m unittest web/test/test_settings_analysis.py
"""

from __future__ import annotations

import math
import os
import sys
import tempfile
import time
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
        ("BI_TRADING_SETTINGS", "settings.json"), ("BI_TRADING_SECRETS", "secrets.json"),
        ("BI_TRADING_RUNS", "runs.json"), ("BI_TRADING_STRATEGIES", "strategies.json"))},
})
ENV.start()

import engine_api  # noqa: E402
import analysis_api  # noqa: E402,I001
import settings_api  # noqa: E402
from bi_trading.data import candles  # noqa: E402
from bi_trading.engine import binary  # noqa: E402

NOW_MS = int(time.time() * 1000) // 60_000 * 60_000


def seed(days: int = 5) -> None:
    rows, price = [], 50_000.0
    for i in range(days * 1440):
        t = NOW_MS - (days * 1440 - i) * 60_000
        o, c = price, price + (40 * math.sin(i / 37) + 15 * math.sin(i / 7)) * 0.1
        rows.append((t, o, max(o, c) + 5, min(o, c) - 5, c, 1.0))
        price = c
    by_year: dict[int, list] = {}
    for r in rows:
        by_year.setdefault(time.gmtime(r[0] / 1000).tm_year, []).append(r)
    for year, part in by_year.items():
        candles.append_rows(candles.candle_file(year), part)


seed()
ENV.stop()


def setUpModule() -> None:
    ENV.start()


def tearDownModule() -> None:
    ENV.stop()


class Settings(unittest.TestCase):
    def test_backtest_roundtrip_clamps_and_resets(self):
        got = settings_api.save_backtest({"tp": 3.5, "sl": 5000, "timeframe": "bogus", "hold": 12})
        self.assertEqual(got["tp"], 3.5)
        self.assertEqual(got["sl"], 100.0)            # clamped to its range
        self.assertEqual(got["timeframe"], "1m")      # not a choice: back to the default
        self.assertEqual(got["hold"], 12)
        self.assertEqual(settings_api.save_backtest({"reset": True})["tp"], 5.0)

    def test_general_start_page(self):
        self.assertEqual(settings_api.save_general({"start_page": "ml"})["start_page"], "ml")
        self.assertEqual(settings_api.save_general({"start_page": "nowhere"})["start_page"], "home")

    def test_keys_are_checked_stored_and_never_returned(self):
        with self.assertRaises(engine_api.ApiError):
            settings_api.save_key({"venue": "hyperliquid", "key": "not a key"})
        key = "0x" + "ab" * 32
        out = settings_api.save_key({"venue": "hyperliquid", "key": key})
        self.assertTrue(out["hyperliquid"]["keySaved"])
        self.assertNotIn(key, repr(out))
        self.assertNotIn(key, repr(settings_api.get_accounts()))
        self.assertFalse(settings_api.save_key({"venue": "hyperliquid", "clear": True})["hyperliquid"]["keySaved"])

    def test_address_is_validated(self):
        with self.assertRaises(engine_api.ApiError):
            settings_api.save_account({"venue": "polymarket", "address": "0x12"})
        ok = settings_api.save_account({"venue": "polymarket", "address": "0x" + "1" * 40, "signature_type": 1})
        self.assertEqual(ok["polymarket"]["signatureType"], 1)

    def test_formula_lists_every_function(self):
        out = settings_api.formula()
        self.assertEqual(len(out["functions"]), 32)
        self.assertIn("macd", out["notes"])
        self.assertIn("close", out["notes"])


class Analysis(unittest.TestCase):
    def test_walkforward_cuts_consecutive_periods(self):
        out = analysis_api.walkforward({"entry": "close > sma(close, 20)", "timeframe": "5m", "days": 4, "folds": 4})
        self.assertEqual(len(out["folds"]), 4)
        self.assertEqual([f["from"] for f in out["folds"]], sorted(f["from"] for f in out["folds"]))

    def test_trade_candles(self):
        d = analysis_api.trade_candles({"timeframe": "5m", "inMs": NOW_MS - 3 * 3_600_000, "outMs": NOW_MS - 2 * 3_600_000, "pad": 10})
        self.assertLess(d["in"], d["out"])
        self.assertGreater(len(d["candles"]), 20)

    def test_polymarket_stake_is_capped(self):
        bars = engine_api.load_candles(NOW_MS - 3 * 86_400_000, NOW_MS)
        big = binary.always_side(bars, [], "up", binary.BinaryParams(capital=1000, stake_pct=50, max_stake=0.0))
        capped = binary.always_side(bars, [], "up", binary.BinaryParams(capital=1000, stake_pct=50, max_stake=25.0))
        self.assertTrue(big.trades)
        self.assertLessEqual(max(t.stake for t in capped.trades), 25.0 + 1e-9)
        self.assertGreater(max(t.stake for t in big.trades), 25.0)

    def test_fill_delay_moves_the_entry_to_a_later_minute(self):
        bars = engine_api.load_candles(NOW_MS - 3 * 86_400_000, NOW_MS)
        same = binary.always_side(bars, [], "up", binary.BinaryParams(capital=1000, stake_pct=5, fill_delay=0))
        later = binary.always_side(bars, [], "up", binary.BinaryParams(capital=1000, stake_pct=5, fill_delay=1))
        self.assertTrue(same.trades and later.trades)
        self.assertEqual({t.entry_minute for t in same.trades}, {1})
        self.assertEqual({t.entry_minute for t in later.trades}, {2})
        deep = binary.always_side(bars, [], "up", binary.BinaryParams(capital=1000, stake_pct=5, fill_delay=9), minute=4)
        self.assertEqual(deep.trades, [])             # no minute left to fill in

    def test_robustness_runs_every_case_and_gives_a_verdict(self):
        out = analysis_api.robustness({"entry": "minute == 2", "days": 4, "stake_pct": 1})
        labels = [r["label"] for r in out["rows"]]
        self.assertEqual(len(labels), 8)
        self.assertEqual(labels[0], "As set")
        self.assertTrue(labels[1].startswith("Only decisions on prices younger"))
        self.assertTrue(labels[-1].startswith("Null benchmark"))
        self.assertIsInstance(out["verdict"], str)
        for r in out["rows"]:
            self.assertGreaterEqual(r["bets"], 0)
        self.assertIn(("POST", "/api/robustness"), engine_api.ROUTES)

    def test_a_polymarket_rule_reads_the_last_closed_minute_not_the_one_still_open(self):
        import ml_api

        now = int(time.time() * 1000)
        open_min = now - now % 60_000
        rows = [{"t": open_min - (5 - i) * 60_000, "o": 100.0 + i, "h": 101.0 + i, "l": 99.0 + i, "c": 100.5 + i, "v": 10.0} for i in range(5)]
        rows.append({"t": open_min, "o": 105.0, "h": 105.1, "l": 105.0, "c": 105.05, "v": 0.2})     # a few seconds of the minute in progress
        real = ml_api._binance
        ml_api._binance = lambda tf, ttl=4.0: rows
        try:
            body = {"venue": "Polymarket", "entry": "volume >= 5", "up_price": 0.5, "down_price": 0.5, "minute": 1, "seconds_left": 200,
                    "windowStart": open_min - 60_000}
            out = analysis_api.rule_now(body)
            self.assertTrue(out["entry"]["truth"])               # the closed minute has volume 10, the open one 0.2
            self.assertAlmostEqual(out["price"], rows[-2]["c"])
            self.assertEqual(out["read"], "closed")
            # asked to read every second, the same call takes the candle in formation: its own few seconds of volume
            live = analysis_api.rule_now({**body, "forming": True})
            self.assertFalse(live["entry"]["truth"])
            self.assertEqual(live["read"], "forming")
            self.assertAlmostEqual(live["price"], rows[-1]["c"])
            self.assertAlmostEqual(live["barVolume"], 0.2)
        finally:
            ml_api._binance = real


if __name__ == "__main__":
    unittest.main()
