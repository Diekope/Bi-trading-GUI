"""The order book recorder: what is kept of a /book answer, and the on/off flag."""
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
import book_api as B  # noqa: E402
ENV.stop()


def setUpModule() -> None:
    ENV.start()


def tearDownModule() -> None:
    ENV.stop()


class Book(unittest.TestCase):
    def test_levels_keep_the_best_three_of_each_side_and_skip_junk(self):
        bids = [{"price": "0.40", "size": "5"}, {"price": "0.45", "size": "10"}, {"price": "0.30", "size": "1"},
                {"price": "0.20", "size": "9"}, {"price": "x", "size": "1"}, {"price": "0.44", "size": "0"}]
        self.assertEqual(B.levels(bids, True), [[0.45, 10.0], [0.4, 5.0], [0.3, 1.0]])
        asks = [{"price": "0.55", "size": "3"}, {"price": "0.5", "size": "4"}]
        self.assertEqual(B.levels(asks, False), [[0.5, 4.0], [0.55, 3.0]])
        self.assertEqual(B.levels(None, True), [])

    def test_a_line_has_both_books(self):
        up = {"bids": [{"price": "0.45", "size": "10"}], "asks": [{"price": "0.5", "size": "4"}]}
        down = {"bids": [{"price": "0.5", "size": "2"}], "asks": [{"price": "0.55", "size": "6"}]}
        line = json.loads(B.book_line(1700000000000, "btc-updown-5m-1", up, down))
        self.assertEqual(line["u"], [[[0.45, 10.0]], [[0.5, 4.0]]])
        self.assertEqual(line["d"][1], [[0.55, 6.0]])
        self.assertEqual((line["t"], line["s"]), (1700000000000, "btc-updown-5m-1"))

    def test_stop_clears_the_flag_and_the_routes_exist(self):
        B._set_flag(True)
        self.assertTrue(B._wanted())
        B.stop()
        self.assertFalse(B._wanted())
        self.assertFalse(B.status()["on"])
        for route in (("POST", "/api/book/start"), ("POST", "/api/book/stop"), ("GET", "/api/book/status")):
            self.assertIn(route, engine_api.ROUTES)


if __name__ == "__main__":
    unittest.main()
