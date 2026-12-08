"""The durable copies of the paper account and the log (persist_api)."""
import json
import os
import sys
import tempfile
import unittest
from pathlib import Path
from unittest import mock

# This module's own environment, in place only while it loads and while its tests run: every test file is loaded before
# any test runs, so a variable left set here would be read by all the others.
ENV = mock.patch.dict(os.environ, {"BI_TRADING_WEBSTATE": tempfile.mkdtemp()})
ENV.start()
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

import engine_api  # noqa: E402
import persist_api as P  # noqa: E402
ENV.stop()


def setUpModule() -> None:
    ENV.start()


def tearDownModule() -> None:
    ENV.stop()


def paper(ts, cash=1000):
    return {"cash": {"Polymarket": cash, "Hyperliquid": 10000}, "positions": [], "history": [], "_ts": ts}


class Persist(unittest.TestCase):
    def test_paper_round_trip_and_a_stale_copy_never_overwrites(self):
        self.assertIsNone(P.load({"key": "paper"})["data"])
        self.assertTrue(P.save({"key": "paper", "data": paper(200, 900)})["saved"])
        out = P.save({"key": "paper", "data": paper(100, 1)})            # an older page
        self.assertFalse(out["saved"])
        self.assertEqual(P.load({"key": "paper"})["data"]["cash"]["Polymarket"], 900)
        self.assertTrue(P.save({"key": "paper", "data": paper(300, 800)})["saved"])
        self.assertEqual(json.loads((P.folder() / "paper.prev.json").read_text())["cash"]["Polymarket"], 900)

    def test_log_is_merged_not_replaced_and_orders_are_kept_forever(self):
        a = {"t": 1, "event": "ORDER", "message": "PAPER UP $100"}
        b = {"t": 2, "event": "PRICE", "message": "tick"}
        self.assertEqual(P.save({"key": "log", "data": [a, b]})["new"], 2)
        c = {"t": 3, "event": "CLOSE", "message": "closed"}
        out = P.save({"key": "log", "data": [c]})                       # a page that lost its older events
        self.assertEqual(out["count"], 3)
        self.assertEqual([e["t"] for e in P.load({"key": "log"})["data"]], [3, 2, 1])
        again = P.save({"key": "log", "data": [a, c]})                  # nothing new
        self.assertEqual(again["new"], 0)
        lines = [json.loads(x) for x in (P.folder() / "orders.jsonl").read_text().splitlines()]
        self.assertEqual([x["event"] for x in lines], ["ORDER", "CLOSE"])   # the price tick is not an order

    def test_bad_input_is_refused(self):
        for body in ({"key": "nope", "data": {}}, {"key": "paper", "data": [1]}, {"key": "log", "data": {}}):
            with self.assertRaises(engine_api.ApiError):
                P.save(body)
        with self.assertRaises(engine_api.ApiError):
            P.load({"key": "x"})

    def test_the_routes_are_registered(self):
        self.assertIn(("POST", "/api/persist/save"), engine_api.ROUTES)


if __name__ == "__main__":
    unittest.main()
