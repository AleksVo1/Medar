"""Transactional, synthetic Medar inventory. No contact or payment data."""
from collections import Counter
from contextlib import closing
import hashlib
import json
from pathlib import Path
import re
import sqlite3
from uuid import uuid4


# Keep public product IDs and variant order in sync with shared-data.js.
# Each tuple is the exact variant SKU, initial units (None for a kit).
CATALOG = {
    "honey-acacia": (("HON-ACA-200", 24), ("HON-ACA-350", 16), ("HON-ACA-550", 9)),
    "nuts-mix": (("NUT-MIX-350", 11), ("NUT-MIX-200", 14)),
    "cream-seabuck": (("CRM-SBT-200", 22), ("CRM-SBT-350", 15)),
    "set-family": (("SET-FAM-01-BOX", None),),
    "honey-buckwheat": (("HON-BCK-350", 14), ("HON-BCK-550", 3)),
    "cream-berry": (("CRM-BRY-200", 19), ("CRM-BRY-350", 11)),
    "cream-choco": (("CRM-CHK-200", 18), ("CRM-CHK-350", 8)),
    "api-course-joints": (("CRS-JNT-30-BOX", None),),
    "api-extract": (("API-EXT-100", 4),),
    "wax-candle": (("CND-WAX-BOX", 17),),
}
# Prototype BOM only: no separate synthetic component for the carton or tincture.
BOMS = {
    "SET-FAM-01-BOX": (("NUT-MIX-350", 1), ("CRM-SBT-200", 1), ("CND-WAX-BOX", 1)),
    "CRS-JNT-30-BOX": (("API-EXT-100", 1),),
}
SEED = {sku: qty for variants in CATALOG.values() for sku, qty in variants if qty is not None}
APPLICATION_ID = 0x4D445231
SCHEMA_VERSION = 1
MAX_LINES = 50
MAX_QUANTITY = 99
MAX_ORDER_UNITS = 250
REQUEST_ID = re.compile(r"[A-Za-z0-9_-]{8,80}", re.ASCII)


class InvalidRequest(ValueError):
    """The client did not send an inventory-only order command."""


def digest(value):
    return hashlib.sha256(value.encode("utf-8")).hexdigest()


def json_canonical(value):
    return json.dumps(value, ensure_ascii=True, sort_keys=True, separators=(",", ":"))


FIXTURE_VERSION = digest(json_canonical((CATALOG, BOMS)))


def normalize_command(payload):
    if type(payload) is not dict or payload.keys() != {"requestId", "items"}:
        raise InvalidRequest()
    request_id, items = payload["requestId"], payload["items"]
    if type(request_id) is not str or not REQUEST_ID.fullmatch(request_id):
        raise InvalidRequest()
    if type(items) is not list or not 1 <= len(items) <= MAX_LINES:
        raise InvalidRequest()
    requested = Counter()
    units = 0
    for item in items:
        if type(item) is not dict or item.keys() != {"productId", "variantIndex", "quantity"}:
            raise InvalidRequest()
        product_id, idx, qty = item["productId"], item["variantIndex"], item["quantity"]
        if type(product_id) is not str or product_id not in CATALOG:
            raise InvalidRequest()
        variants = CATALOG[product_id]
        if type(idx) is not int or not 0 <= idx < len(variants):
            raise InvalidRequest()
        if type(qty) is not int or not 1 <= qty <= MAX_QUANTITY:
            raise InvalidRequest()
        sku = variants[idx][0]
        requested[sku] += qty
        units += qty
        if requested[sku] > MAX_QUANTITY or units > MAX_ORDER_UNITS:
            raise InvalidRequest()
    return digest(request_id), requested


def allocate(requested):
    needed = Counter()
    for sku, qty in requested.items():
        for component, multiplier in BOMS.get(sku, ((sku, 1),)):
            needed[component] += qty * multiplier
    return needed


_SCHEMA = (
    """CREATE TABLE demo_meta (
        id INTEGER PRIMARY KEY CHECK (id = 1),
        fixture_version TEXT NOT NULL CHECK (length(fixture_version) = 64)
    )""",
    """CREATE TABLE demo_stock (
        sku TEXT PRIMARY KEY NOT NULL,
        quantity INTEGER NOT NULL
            CHECK (typeof(quantity) = 'integer' AND quantity BETWEEN 0 AND 9999)
    )""",
    """CREATE TABLE demo_orders (
        order_id TEXT PRIMARY KEY NOT NULL,
        request_digest TEXT NOT NULL UNIQUE CHECK (length(request_digest) = 64),
        command_digest TEXT NOT NULL CHECK (length(command_digest) = 64),
        created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    )""",
    """CREATE TABLE demo_order_items (
        order_id TEXT NOT NULL REFERENCES demo_orders(order_id),
        sku TEXT NOT NULL,
        quantity INTEGER NOT NULL CHECK (typeof(quantity) = 'integer' AND quantity > 0),
        PRIMARY KEY (order_id, sku)
    )""",
    """CREATE TABLE demo_deductions (
        order_id TEXT NOT NULL REFERENCES demo_orders(order_id),
        sku TEXT NOT NULL REFERENCES demo_stock(sku),
        quantity INTEGER NOT NULL CHECK (typeof(quantity) = 'integer' AND quantity > 0),
        PRIMARY KEY (order_id, sku)
    )""",
)


class StockDatabase:
    def __init__(self, path):
        self.path = Path(path)
        with closing(self._connect()) as db:
            db.execute("BEGIN IMMEDIATE")
            app_id = db.execute("PRAGMA application_id").fetchone()[0]
            version = db.execute("PRAGMA user_version").fetchone()[0]
            if app_id == version == 0:
                if db.execute("SELECT 1 FROM sqlite_master LIMIT 1").fetchone() is not None:
                    raise RuntimeError("Existing database is not a Medar demo database")
                for statement in _SCHEMA:
                    db.execute(statement)
                db.execute("INSERT INTO demo_meta VALUES (1, ?)", (FIXTURE_VERSION,))
                db.executemany("INSERT INTO demo_stock VALUES (?, ?)", sorted(SEED.items()))
                db.execute(f"PRAGMA application_id = {APPLICATION_ID}")
                db.execute(f"PRAGMA user_version = {SCHEMA_VERSION}")
            elif (app_id, version) != (APPLICATION_ID, SCHEMA_VERSION):
                raise RuntimeError("Existing database is not a compatible Medar demo database")
            elif db.execute("SELECT fixture_version FROM demo_meta WHERE id=1").fetchone() != (FIXTURE_VERSION,):
                raise RuntimeError("The demo fixture changed; choose a new database path")
            db.commit()
            db.execute("PRAGMA journal_mode = WAL")
            self._snapshot(db)

    def _connect(self):
        db = sqlite3.connect(self.path, isolation_level=None, timeout=4)
        db.execute("PRAGMA foreign_keys = ON")
        db.execute("PRAGMA synchronous = FULL")
        return db

    @staticmethod
    def _snapshot(db):
        physical = dict(db.execute("SELECT sku, quantity FROM demo_stock"))
        if physical.keys() != SEED.keys():
            raise RuntimeError("Incomplete demo inventory")
        return {
            product_id: [
                physical[sku] if seed is not None else min(
                    physical[component] // multiplier for component, multiplier in BOMS[sku]
                )
                for sku, seed in variants
            ]
            for product_id, variants in CATALOG.items()
        }

    def stock(self):
        with closing(self._connect()) as db:
            return self._snapshot(db)

    def place_order(self, payload):
        request_digest, requested = normalize_command(payload)
        command_digest = digest(json_canonical(requested))
        needed = allocate(requested)

        # The short transaction is the entire reservation: no hold or payment exists.
        # BEGIN IMMEDIATE serializes competing writers even in different processes.
        with closing(self._connect()) as db:
            db.execute("BEGIN IMMEDIATE")
            prior = db.execute(
                "SELECT order_id, command_digest FROM demo_orders WHERE request_digest = ?",
                (request_digest,),
            ).fetchone()
            if prior is not None:
                order_id, prior_digest = prior
                current = self._snapshot(db)
                db.rollback()
                if prior_digest != command_digest:
                    return 409, {"error": "IDEMPOTENCY_CONFLICT", "stock": current}
                return 200, {"orderId": order_id, "stock": current}

            for sku, qty in sorted(needed.items()):
                changed = db.execute(
                    "UPDATE demo_stock SET quantity = quantity - ? WHERE sku = ? AND quantity >= ?",
                    (qty, sku, qty),
                ).rowcount
                if changed != 1:
                    db.rollback()
                    return 409, {"error": "OUT_OF_STOCK", "stock": self._snapshot(db)}

            order_id = str(uuid4())
            db.execute("INSERT INTO demo_orders(order_id, request_digest, command_digest) VALUES (?, ?, ?)",
                       (order_id, request_digest, command_digest))
            db.executemany("INSERT INTO demo_order_items VALUES (?, ?, ?)",
                           ((order_id, sku, qty) for sku, qty in sorted(requested.items())))
            db.executemany("INSERT INTO demo_deductions VALUES (?, ?, ?)",
                           ((order_id, sku, qty) for sku, qty in sorted(needed.items())))
            current = self._snapshot(db)
            db.commit()
        # Reaching this line establishes a durable order and every deduction.
        return 201, {"orderId": order_id, "stock": current}

