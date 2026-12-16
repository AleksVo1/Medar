"""Unit and loopback smoke tests; each test uses synthetic, disposable state."""
from concurrent.futures import ThreadPoolExecutor
from contextlib import contextmanager, closing
from http.client import HTTPConnection
import json
import os
from pathlib import Path
import sqlite3
import subprocess
import sys
from tempfile import TemporaryDirectory
from threading import Barrier
import unittest
from unittest.mock import patch
from urllib.parse import urlsplit

from demo_stock import InvalidRequest, StockDatabase
from serve import ROOT


def item(product_id, quantity=1, index=0):
    return {"productId": product_id, "variantIndex": index, "quantity": quantity}


def command(key, *items):
    return {"requestId": key, "items": list(items)}


class DemoStockTests(unittest.TestCase):
    def setUp(self):
        self.directory = TemporaryDirectory(prefix="medar-test-")
        self.addCleanup(self.directory.cleanup)
        self.path = Path(self.directory.name) / "fixture.sqlite3"
        self.db = StockDatabase(self.path)

    def scalar(self, query):
        with closing(sqlite3.connect(self.path)) as db:
            return db.execute(query).fetchone()[0]

    def test_seed_and_variant_order(self):
        stock = self.db.stock()
        self.assertEqual(stock, {
            "honey-acacia": [24, 16, 9], "nuts-mix": [11, 14], "cream-seabuck": [22, 15],
            "set-family": [11], "honey-buckwheat": [14, 3], "cream-berry": [19, 11],
            "cream-choco": [18, 8], "api-course-joints": [4], "api-extract": [4],
            "wax-candle": [17],
        })
        self.assertEqual(self.scalar("SELECT COUNT(*) FROM demo_stock"), 15)

    def test_purchase_deducts_exact_sku_and_recipe(self):
        status, result = self.db.place_order(command(
            "known-key-001", item("set-family", 2), item("nuts-mix", 1),
            item("api-course-joints"), item("api-extract"),
        ))
        self.assertEqual(status, 201)
        stock = result["stock"]
        self.assertEqual(stock["set-family"], [8])
        self.assertEqual(stock["nuts-mix"], [8, 14])
        self.assertEqual(stock["cream-seabuck"], [20, 15])
        self.assertEqual(stock["wax-candle"], [15])
        self.assertEqual(stock["api-course-joints"], [2])
        self.assertEqual(stock["api-extract"], [2])
        with closing(sqlite3.connect(self.path)) as db:
            self.assertEqual(dict(db.execute(
                "SELECT sku, quantity FROM demo_deductions WHERE order_id = ?", (result["orderId"],)
            )), {"NUT-MIX-350": 3, "CRM-SBT-200": 2, "CND-WAX-BOX": 2, "API-EXT-100": 2})

    def test_combined_bom_shortage_rolls_back_entire_order(self):
        initial = self.db.stock()
        status, result = self.db.place_order(command(
            "known-key-002", item("set-family", 10), item("nuts-mix", 2),
        ))
        self.assertEqual((status, result), (409, {"error": "OUT_OF_STOCK", "stock": initial}))
        self.assertEqual(self.db.stock(), initial)
        self.assertEqual(self.scalar("SELECT COUNT(*) FROM demo_orders"), 0)
        self.assertEqual(self.scalar("SELECT COUNT(*) FROM demo_deductions"), 0)

    def test_reordered_and_grouped_same_cart_is_replay_with_current_stock(self):
        status1, first = self.db.place_order(command(
            "known-key-003", item("honey-acacia", index=1), item("wax-candle", 2),
        ))
        self.db.place_order(command("other-key-003", item("wax-candle")))
        status2, replay = self.db.place_order(command(
            "known-key-003", item("wax-candle"), item("wax-candle"), item("honey-acacia", index=1),
        ))
        self.assertEqual((status1, status2), (201, 200))
        self.assertEqual(first["orderId"], replay["orderId"])
        self.assertEqual(replay["stock"]["wax-candle"], [14])
        self.assertEqual(replay["stock"]["honey-acacia"], [24, 15, 9])
        status3, mismatch = self.db.place_order(command("known-key-003", item("wax-candle")))
        self.assertEqual((status3, mismatch["error"]), (409, "IDEMPOTENCY_CONFLICT"))
        self.assertEqual(self.scalar("SELECT COUNT(*) FROM demo_orders"), 2)

    def test_invalid_commands_do_not_write(self):
        for invalid in [
            {**command("known-key-004", item("wax-candle")), "phone": "synthetic-unused"},
            command("too", item("wax-candle")),
            command("known-key-004", item("unknown")),
            command("known-key-004", item("wax-candle", index=-1)),
            command("known-key-004", item("wax-candle", index=True)),
            command("known-key-004", item("wax-candle", True)),
            command("known-key-004", item("wax-candle", 0)),
            command("known-key-004", item("wax-candle", 1.5)),
            command("known-key-004", item("wax-candle", 100)),
            command("known-key-004", item("wax-candle", 51), item("wax-candle", 49)),
            command("known-key-004", item("wax-candle", 99), item("api-extract", 99),
                    item("nuts-mix", 53)),
            command("known-key-004", *[item("wax-candle")] * 51),
            command("known-key-004"),
        ]:
            with self.subTest(invalid=invalid), self.assertRaises(InvalidRequest):
                self.db.place_order(invalid)
        self.assertEqual(self.scalar("SELECT COUNT(*) FROM demo_orders"), 0)

    def parallel(self, jobs):
        bar = Barrier(len(jobs), timeout=5)
        def one(payload):
            bar.wait()
            return self.db.place_order(payload)
        with ThreadPoolExecutor(max_workers=len(jobs)) as pool:
            return list(pool.map(one, jobs))

    def test_concurrent_last_single_unit_commits_once(self):
        self.db.place_order(command("prime-race-01", item("honey-buckwheat", 2, 1)))
        statuses = self.parallel([
            command("race-key-one", item("honey-buckwheat", 1, 1)),
            command("race-key-two", item("honey-buckwheat", 1, 1)),
        ])
        self.assertEqual(sorted(status for status, _ in statuses), [201, 409])
        self.assertEqual(self.db.stock()["honey-buckwheat"], [14, 0])
        self.assertEqual(self.scalar("SELECT COUNT(*) FROM demo_orders"), 2)
        self.assertEqual(self.scalar("SELECT SUM(quantity) FROM demo_deductions"), 3)

    def test_concurrent_last_component_between_kit_and_standalone(self):
        self.db.place_order(command("prime-race-02", item("nuts-mix", 10)))
        results = self.parallel([
            command("race-kit-one", item("set-family")),
            command("race-unit-two", item("nuts-mix")),
        ])
        self.assertEqual(sorted(status for status, _ in results), [201, 409])
        self.assertEqual(self.db.stock()["set-family"], [0])
        kit_won = results[0][0] == 201
        self.assertEqual(self.db.stock()["wax-candle"], [16 if kit_won else 17])
        self.assertEqual(self.db.stock()["cream-seabuck"], [21 if kit_won else 22, 15])

    def test_concurrent_same_id_commits_once(self):
        payload = command("same-race-key", item("honey-buckwheat", 1, 1))
        results = self.parallel([payload, payload])
        self.assertEqual(sorted(status for status, _ in results), [200, 201])
        self.assertEqual(results[0][1], results[1][1])
        self.assertEqual(self.db.stock()["honey-buckwheat"], [14, 2])
        self.assertEqual(self.scalar("SELECT COUNT(*) FROM demo_orders"), 1)

    def test_failure_before_commit_does_not_create_receipt_or_deduct(self):
        payload = command("key-before-commit", item("wax-candle", 2))
        with patch.object(self.db, "_snapshot", side_effect=sqlite3.OperationalError("fixture")):
            with self.assertRaises(sqlite3.OperationalError):
                self.db.place_order(payload)
        self.assertEqual(self.db.stock()["wax-candle"], [17])
        self.assertEqual(self.scalar("SELECT COUNT(*) FROM demo_orders"), 0)
        self.assertEqual(self.db.place_order(payload)[0], 201)

    def test_restart_reads_existing_state_and_keeps_raw_key_out_of_database(self):
        raw_key = "test-order-private-key"
        payload = command(raw_key, item("api-extract"))
        status1, first = self.db.place_order(payload)
        reloaded = StockDatabase(self.path)
        status2, second = reloaded.place_order(payload)
        self.assertEqual((status1, status2), (201, 200))
        self.assertEqual(first["orderId"], second["orderId"])
        self.assertEqual(second["stock"]["api-extract"], [3])
        for db_file in Path(self.directory.name).glob("fixture.sqlite3*"):
            self.assertNotIn(raw_key.encode(), db_file.read_bytes())

    def test_accidental_existing_sqlite_file_is_not_modified(self):
        unrelated = Path(self.directory.name) / "unrelated.sqlite3"
        with closing(sqlite3.connect(unrelated)) as db:
            db.execute("CREATE TABLE original (name TEXT)")
        before = unrelated.read_bytes()
        with self.assertRaises(RuntimeError):
            StockDatabase(unrelated)
        self.assertEqual(unrelated.read_bytes(), before)


class DemoHttpTests(unittest.TestCase):
    @contextmanager
    def server(self, database):
        with subprocess.Popen(
            [sys.executable, "-B", "scripts/serve.py", "--port", "0", "--db", str(database)],
            cwd=ROOT, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True,
            env={**os.environ, "PYTHONDONTWRITEBYTECODE": "1"},
        ) as child:
            try:
                line = child.stdout.readline().strip()
                self.assertTrue(line.startswith("Medar demo: http://127.0.0.1:"),
                                line or child.stderr.read())
                yield urlsplit(line.split(" ", 2)[2]).port
            finally:
                child.terminate()
                child.wait(timeout=8)

    def request(self, port, path, method="GET", payload=None, headers=None):
        body = None if payload is None else json.dumps(payload).encode()
        fields = {}
        if payload is not None:
            fields["Content-Type"] = "application/json"
        fields.update(headers or {})
        with closing(HTTPConnection("127.0.0.1", port, timeout=8)) as client:
            client.request(method, path, body=body, headers=fields)
            response = client.getresponse()
            raw = response.read()
            return response.status, dict(response.getheaders()), raw

    def test_http_cli_restart_and_idempotent_response(self):
        payload = command("key-http-restart", item("api-extract"))
        with TemporaryDirectory(prefix="medar-http-") as base:
            database = Path(base) / "server.sqlite3"
            with self.server(database) as port:
                status, headers, raw = self.request(port, "/api/demo/stock")
                self.assertEqual((status, headers["Cache-Control"]), (200, "no-store"))
                self.assertEqual(json.loads(raw)["stock"]["api-extract"], [4])
                status, _, raw = self.request(port, "/api/demo/orders", "POST", payload)
                self.assertEqual(status, 201)
                first = json.loads(raw)
            with self.server(database) as port:
                status, _, raw = self.request(port, "/api/demo/orders", "POST", payload)
                self.assertEqual(status, 200)
                self.assertEqual(json.loads(raw), first)
                self.assertEqual(first["stock"]["api-extract"], [3])

    def test_http_validation_and_local_static_boundary(self):
        payload = command("key-http-guarded", item("wax-candle"))
        with TemporaryDirectory(prefix="medar-http-") as base:
            with self.server(Path(base) / "server.sqlite3") as port:
                self.assertEqual(self.request(port, "/catalog/")[0], 200)
                self.assertEqual(self.request(port, "/scripts/demo_stock.py")[0], 404)
                self.assertEqual(self.request(port, "/api/demo/orders", "POST", payload,
                                              {"Origin": "http://example.test"})[0], 403)
                self.assertEqual(self.request(port, "/api/demo/orders", "POST",
                                              {**payload, "buyer": "unused fixture"})[0], 400)
                self.assertEqual(self.request(port, "/api/demo/orders", "POST", payload,
                                              {"Content-Type": "text/plain"})[0], 415)
                self.assertEqual(self.request(port, "/api/demo/stock", "HEAD")[0], 200)
                self.assertEqual(self.request(port, "/api/demo/orders")[0], 405)
                status, _, raw = self.request(port, "/api/demo/orders", "POST", payload,
                                               {"Origin": f"http://127.0.0.1:{port}"})
                self.assertEqual(status, 201)
                self.assertEqual(json.loads(raw)["stock"]["wax-candle"], [16])


if __name__ == "__main__":
    unittest.main()

