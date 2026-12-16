#!/usr/bin/env python3
"""Loopback-only Medar comments preview. No production deployment or real data."""
from argparse import ArgumentParser
from collections import deque
from contextlib import closing
from datetime import datetime, timezone
from hashlib import sha256
from hmac import compare_digest, digest as hmac_digest
from http import HTTPStatus
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
import json
import os
from pathlib import Path
import re
import secrets
import shutil
import sqlite3
from threading import Lock
import time
import unicodedata
from urllib.parse import parse_qsl, unquote, urlsplit
from uuid import uuid4

DEFAULT_PRODUCTS = frozenset({
    "honey-acacia", "nuts-mix", "cream-seabuck", "set-family", "honey-buckwheat",
    "cream-berry", "cream-choco", "api-course-joints", "api-extract", "wax-candle",
})
PRODUCT_ID = re.compile(r"[a-z0-9][a-z0-9-]{0,63}", re.ASCII)
COMMENT_ID = re.compile(r"[0-9a-f]{32}", re.ASCII)
TOKEN = re.compile(r"[a-zA-Z0-9._~-]{32,200}", re.ASCII)
PUBLIC_API = re.compile(r"/api/products/([a-z0-9][a-z0-9-]{0,63})/comments", re.ASCII)
ADMIN_DETAIL = re.compile(r"/api/admin/comments/([a-z0-9-]{1,64})", re.ASCII)
ADMIN_LIST = "/api/admin/comments"
STATUSES = frozenset({"pending", "approved", "rejected", "hidden"})
TRANSITIONS = {
    "pending": {"approved", "rejected"},
    "approved": {"hidden"},
    "hidden": {"approved"},
    "rejected": set(),
}
MAX_BODY = 32 * 1024
NAME_LIMIT = 80
TEXT_LIMIT = 2000
GUEST = "Гість"
# Publicly visible reviews should never solicit contact details. These checks
# catch ordinary accidental sharing, but are not a substitute for moderation.
EMAIL = re.compile(r"(?i)[^\s@]+@[^\s@]+\.[^\s@]+")
PHONE = re.compile(r"(?<!\d)(?:\+\d{1,3}[\s().-]*)?\d(?:[\d\s().-]{7,21})\d(?!\d)")
IP = re.compile(r"(?<![\d.])(?:\d{1,3}\.){3}\d{1,3}(?![\d.])")
ASSET_SUFFIXES = frozenset({".avif", ".webp", ".png", ".jpg", ".jpeg", ".svg", ".woff2", ".ico"})
PUBLIC_FILES = frozenset({
    "index.html", "admin.html", "404.html", "robots.txt", "sitemap.xml",
    "tailwind.css", "shared-data.js", "storefront.js", "storefront.css",
    "routing.js", "storefront-fixtures.js", "blog.html", "blog.js", "blog.css",
    "blog-editor.css", "blog-editor.js",
    "comments/comments.js", "comments/comments.css",
    "admin-preview/integrated.js", "admin-preview/products.xlsx", "admin-preview/stock.xlsx",
})


class ApiError(Exception):
    def __init__(self, status, code, *, allow=None, retry_after=None):
        super().__init__(code)
        self.status = status
        self.code = code
        self.allow = allow
        self.retry_after = retry_after


def invalid(code="INVALID_REQUEST"):
    return ApiError(400, code)


def unique_object(pairs):
    obj = dict(pairs)
    if len(obj) != len(pairs):
        raise invalid()
    return obj


def normalized(value, *, max_width, multiline=False):
    if not isinstance(value, str):
        raise invalid()
    value = unicodedata.normalize("NFC", value.replace("\r\n", "\n").replace("\r", "\n")).strip()
    if len(value) > max_width:
        raise invalid()
    for char in value:
        if multiline and char in "\n\t":
            continue
        # Keep joiners in valid words/emoji but not directional control marks.
        if (unicodedata.category(char) in {"Cc", "Cs"} or
                unicodedata.bidirectional(char) in {"LRE", "RLE", "LRO", "RLO", "PDF", "LRI", "RLI", "FSI", "PDI"}):
            raise invalid()
    if EMAIL.search(value) or IP.search(value):
        raise invalid("CONTACT_DETAILS_NOT_ALLOWED")
    if any(sum(c.isdecimal() for c in match.group()) >= (8 if match.group().startswith("+") else 10)
           for match in PHONE.finditer(value)):
        raise invalid("CONTACT_DETAILS_NOT_ALLOWED")
    return value


def checked_comment(payload):
    if not isinstance(payload, dict) or "text" not in payload or set(payload) - {"text", "displayName"}:
        raise invalid()
    name = normalized(payload.get("displayName", ""), max_width=NAME_LIMIT)
    text = normalized(payload["text"], max_width=TEXT_LIMIT, multiline=True)
    if not text:
        raise invalid()
    return name or GUEST, text


def json_comment(row):
    return {
        "id": row["id"],
        "productId": row["product_id"],
        "displayName": row["display_name"],
        "text": row["body"],
        "createdAt": row["created_at"],
        "status": row["status"],
    }


class CommentDatabase:
    def __init__(self, path):
        self.path = path
        with closing(self.connect()) as conn:
            conn.execute("PRAGMA journal_mode = WAL")
            conn.executescript("""
                CREATE TABLE IF NOT EXISTS comments (
                    id TEXT PRIMARY KEY NOT NULL CHECK(length(id) = 32),
                    product_id TEXT NOT NULL CHECK(length(product_id) BETWEEN 1 AND 64),
                    display_name TEXT NOT NULL CHECK(length(display_name) BETWEEN 1 AND 80),
                    body TEXT NOT NULL CHECK(length(body) BETWEEN 1 AND 2000),
                    created_at TEXT NOT NULL,
                    status TEXT NOT NULL CHECK(status IN ('pending','approved','rejected','hidden'))
                );
                CREATE INDEX IF NOT EXISTS by_product_status
                    ON comments(product_id, status, created_at DESC, id DESC);
                CREATE INDEX IF NOT EXISTS by_status
                    ON comments(status, created_at DESC, id DESC);
            """)

    def connect(self):
        conn = sqlite3.connect(self.path, timeout=4.0)
        conn.row_factory = sqlite3.Row
        return conn

    def create(self, product, name, text):
        row = {
            "id": uuid4().hex,
            "product_id": product,
            "display_name": name,
            "body": text,
            "created_at": datetime.now(timezone.utc).isoformat(timespec="milliseconds").replace("+00:00", "Z"),
            "status": "pending",
        }
        with closing(self.connect()) as conn, conn:
            conn.execute(
                """INSERT INTO comments(id,product_id,display_name,body,created_at,status)
                   VALUES(:id,:product_id,:display_name,:body,:created_at,:status)""",
                row,
            )
        return json_comment(row)

    def list_page(self, status, product, cursor, limit):
        where = ["status = ?"]
        params = [status]
        if product is not None:
            where.append("product_id = ?")
            params.append(product)
        with closing(self.connect()) as conn, conn:
            conn.execute("BEGIN")  # read cursor and page from the same snapshot
            if cursor:
                anchor = conn.execute(
                    "SELECT created_at, id FROM comments WHERE " + " AND ".join(where) + " AND id = ?",
                    [*params, cursor],
                ).fetchone()
                if anchor is None:
                    raise invalid("INVALID_CURSOR")
                where.append("(created_at, id) < (?, ?)")
                params.extend((anchor["created_at"], anchor["id"]))
            rows = conn.execute(
                "SELECT * FROM comments WHERE " + " AND ".join(where) + " ORDER BY created_at DESC,id DESC LIMIT ?",
                [*params, limit + 1],
            ).fetchall()
        out = {"comments": [json_comment(row) for row in rows[:limit]]}
        if len(rows) > limit:
            out["nextCursor"] = rows[limit - 1]["id"]
        return out

    def moderate(self, comment_id, status):
        with closing(self.connect()) as conn, conn:
            conn.execute("BEGIN IMMEDIATE")
            row = conn.execute("SELECT * FROM comments WHERE id = ?", (comment_id,)).fetchone()
            if row is None:
                raise ApiError(404, "NOT_FOUND")
            old = row["status"]
            if status != old:
                if status not in TRANSITIONS[old]:
                    raise ApiError(409, "INVALID_STATUS_TRANSITION")
                conn.execute("UPDATE comments SET status = ? WHERE id = ?", (status, comment_id))
        return json_comment({**dict(row), "status": status})


class SubmissionLimit:
    """Process-private, bounded sliding-window limit; no raw client identifiers saved."""
    def __init__(self, *, peer_limit=8, global_limit=100, seconds=600, clock=time.monotonic):
        self.peer_limit = peer_limit
        self.global_limit = global_limit
        self.seconds = seconds
        self.clock = clock
        self.events = deque()
        self.peers = {}
        self.key = secrets.token_bytes(32)
        self.lock = Lock()

    def check(self, peer):
        ident = hmac_digest(self.key, peer.encode("ascii"), sha256)
        with self.lock:
            now = self.clock()
            cutoff = now - self.seconds
            while self.events and self.events[0][0] <= cutoff:
                _, expired = self.events.popleft()
                times = self.peers[expired]
                times.popleft()
                if not times:
                    del self.peers[expired]
            times = self.peers.get(ident)
            waits = []
            if len(self.events) >= self.global_limit:
                waits.append(self.events[0][0])
            if times is not None and len(times) >= self.peer_limit:
                waits.append(times[0])
            if waits:
                retry_after = max(1, int(max(waits) - cutoff + 1))
                raise ApiError(429, "RATE_LIMITED", retry_after=retry_after)
            self.events.append((now, ident))
            self.peers.setdefault(ident, deque()).append(now)


class PreviewServer(ThreadingHTTPServer):
    def __init__(self, port, database, *, webroot=None, products=DEFAULT_PRODUCTS,
                 admin_token="", limiter=None, public_files=PUBLIC_FILES):
        if admin_token and not TOKEN.fullmatch(admin_token):
            raise ValueError("Admin token must contain 32–200 URL-safe characters.")
        self.comments = database
        self.webroot = Path(webroot).resolve() if webroot else None
        self.products = frozenset(products)
        self.admin_token = admin_token
        self.limiter = limiter if limiter is not None else SubmissionLimit()
        self.public_files = frozenset(public_files)
        super().__init__(("127.0.0.1", port), Handler)

    def handle_error(self, request, client_address):
        # Never persist a client address, private URL or traceback in preview logs.
        pass


class Handler(SimpleHTTPRequestHandler):
    server_version = "MedarPreview"
    sys_version = ""

    def setup(self):
        self.request.settimeout(6)
        super().setup()

    def log_message(self, format, *args):
        pass

    def end_headers(self):
        self.send_header("X-Robots-Tag", "noindex, nofollow, noarchive")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Cache-Control", "no-store")
        self.send_header("Referrer-Policy", "no-referrer")
        super().end_headers()

    def parse_request(self):
        if not super().parse_request():
            return False
        port = self.server.server_port
        hosts = {f"127.0.0.1:{port}", f"localhost:{port}"}
        if port == 80:
            hosts.update(("127.0.0.1", "localhost"))
        host = self.headers.get_all("Host", [])
        if len(host) != 1 or host[0] not in hosts:
            self.reply_error(ApiError(403, "FORBIDDEN"))
            return False
        return True

    def same_origin(self):
        origins = self.headers.get_all("Origin", [])
        sites = self.headers.get_all("Sec-Fetch-Site", [])
        return ((not origins or origins == ["http://" + self.headers["Host"]])
                and sites in ([], ["same-origin"], ["none"]))

    def require_admin(self):
        auth = self.headers.get_all("Authorization", [])
        token = auth[0][7:] if len(auth) == 1 and auth[0][:7].lower() == "bearer " else ""
        if (not self.server.admin_token or not TOKEN.fullmatch(token)
                or not compare_digest(token, self.server.admin_token)):
            raise ApiError(401, "UNAUTHORIZED")

    def reply_json(self, status, payload, *, allow=None, retry_after=None):
        body = json.dumps(payload, separators=(",", ":"), ensure_ascii=False).encode("utf-8")
        self.close_connection = True
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Connection", "close")
        if status == HTTPStatus.UNAUTHORIZED:
            self.send_header("WWW-Authenticate", 'Bearer realm="Medar local preview"')
        if allow:
            self.send_header("Allow", allow)
        if retry_after is not None:
            self.send_header("Retry-After", str(retry_after))
        self.end_headers()
        if self.command != "HEAD":
            try:
                self.wfile.write(body)
            except (BrokenPipeError, ConnectionResetError):
                pass

    def reply_error(self, error):
        self.reply_json(error.status, {"error": error.code}, allow=error.allow, retry_after=error.retry_after)

    def json_body(self):
        if (len(self.headers.get_all("Content-Type", [])) != 1
                or self.headers.get_content_type() != "application/json"
                or self.headers.get_all("Content-Encoding", []) not in ([], ["identity"])):
            raise ApiError(415, "UNSUPPORTED_MEDIA_TYPE")
        lengths = self.headers.get_all("Content-Length", [])
        if (len(lengths) != 1 or not re.fullmatch(r"[0-9]{1,8}", lengths[0], re.ASCII)
                or self.headers.get_all("Transfer-Encoding", [])):
            raise invalid()
        size = int(lengths[0])
        if size > MAX_BODY:
            raise ApiError(413, "REQUEST_TOO_LARGE")
        try:
            raw = self.rfile.read(size)
            if len(raw) != size:
                raise invalid()
            def reject_constant(_):
                raise invalid()
            return json.loads(raw.decode("utf-8"), object_pairs_hook=unique_object, parse_constant=reject_constant)
        except (ValueError, UnicodeError, RecursionError, TimeoutError):
            raise invalid() from None

    def page_tokens(self, query, *, admin=False):
        default = 100 if admin else 50
        if len(query) > 256:
            raise invalid()
        opts = unique_object(parse_qsl(query, keep_blank_values=True, max_num_fields=3, strict_parsing=True))
        allowed = {"limit", "cursor", "status"} if admin else {"limit", "cursor"}
        if opts.keys() - allowed:
            raise invalid()
        limit = opts.get("limit")
        if limit is not None and (not re.fullmatch(r"[0-9]{1,3}", limit, re.ASCII) or not 1 <= int(limit) <= default):
            raise invalid()
        cursor = opts.get("cursor")
        if cursor is not None and not COMMENT_ID.fullmatch(cursor):
            raise invalid("INVALID_CURSOR")
        status = opts.get("status", "pending") if admin else "approved"
        if status not in STATUSES:
            raise invalid()
        return status, cursor, int(limit) if limit is not None else default

    def expect(self, *allowed):
        if self.command not in allowed:
            raise ApiError(405, "METHOD_NOT_ALLOWED", allow=", ".join(allowed))

    def api(self, path, query):
        if not self.same_origin():
            raise ApiError(403, "FORBIDDEN")
        db = self.server.comments
        product = PUBLIC_API.fullmatch(path)
        if product:
            self.expect("GET", "HEAD", "POST")
            product_id, = product.groups()
            if product_id not in self.server.products:
                raise ApiError(404, "NOT_FOUND")
            if self.command == "POST":
                if query:
                    raise invalid()
                name, text = checked_comment(self.json_body())
                # Use the transport peer only. X-Forwarded-For is untrusted here.
                self.server.limiter.check(self.client_address[0])
                return self.reply_json(201, {"comment": db.create(product_id, name, text)})
            status, cursor, limit = self.page_tokens(query)
            return self.reply_json(200, db.list_page(status, product_id, cursor, limit))
        if path == ADMIN_LIST:
            self.require_admin()
            self.expect("GET", "HEAD")
            status, cursor, limit = self.page_tokens(query, admin=True)
            return self.reply_json(200, db.list_page(status, None, cursor, limit))
        if detail := ADMIN_DETAIL.fullmatch(path):
            self.require_admin()
            self.expect("PATCH")
            if query:
                raise invalid()
            comment_id, = detail.groups()
            if not COMMENT_ID.fullmatch(comment_id):
                raise ApiError(404, "NOT_FOUND")
            payload = self.json_body()
            if (not isinstance(payload, dict) or set(payload) != {"status"}
                    or not isinstance(payload["status"], str) or payload["status"] not in STATUSES):
                raise invalid()
            return self.reply_json(200, {"comment": db.moderate(comment_id, payload["status"])})
        raise ApiError(404, "NOT_FOUND")

    def serve_file(self, path):
        self.expect("GET", "HEAD")
        root = self.server.webroot
        if root is None:
            raise ApiError(404, "NOT_FOUND")
        try:
            name = unquote(path, errors="strict").lstrip("/") or "index.html"
            if any(part in {"", ".", ".."} or part.startswith(".") for part in name.split("/")):
                raise ValueError
            leaf = (root / name).resolve()
            rel = leaf.relative_to(root)
            if (name not in self.server.public_files and
                    not (len(rel.parts) == 2 and rel.parts[0] == "assets" and rel.suffix in ASSET_SUFFIXES)):
                raise ValueError
            if rel.as_posix() != name or not leaf.is_file():
                raise ValueError
            source = leaf.open("rb")
        except (OSError, ValueError, UnicodeError, RuntimeError):
            raise ApiError(404, "NOT_FOUND") from None
        with source:
            self.send_response(200)
            self.send_header("Content-Type", self.guess_type(str(leaf)))
            self.send_header("Content-Length", str(os.fstat(source.fileno()).st_size))
            self.end_headers()
            if self.command != "HEAD":
                try:
                    shutil.copyfileobj(source, self.wfile)
                except (BrokenPipeError, ConnectionResetError):
                    pass

    def dispatch(self):
        try:
            target = urlsplit(self.path)
            if target.scheme or target.netloc or target.fragment or not target.path.startswith("/"):
                raise invalid()
            path = target.path
            if path == "/Medar":
                self.expect("GET", "HEAD")
                self.send_response(308)
                self.send_header("Location", "/Medar/" + ("?" + target.query if target.query else ""))
                self.send_header("Content-Length", "0")
                self.end_headers()
                return
            if path.startswith("/Medar/"):
                path = path[len("/Medar"):]
            if path.startswith("/api/"):
                return self.api(path, target.query)
            return self.serve_file(path)
        except ApiError as error:
            self.reply_error(error)
        except ValueError:
            self.reply_error(invalid())
        except (sqlite3.Error, OSError):
            self.reply_error(ApiError(503, "UNAVAILABLE"))

    do_GET = do_HEAD = do_POST = do_PATCH = do_OPTIONS = do_PUT = do_DELETE = dispatch


def main():
    cli = ArgumentParser(description=__doc__)
    cli.add_argument("--webroot", type=Path, required=True, help="static Medar preview directory")
    cli.add_argument("--db", type=Path, required=True, help="private SQLite database path outside --webroot")
    cli.add_argument("--port", type=int, default=4191)
    cli.add_argument("--product-ids", type=Path, help="optional JSON list of server-approved product IDs")
    cli.add_argument("--static-file", action="append", default=[], help="allow an additional explicit static asset path")
    args = cli.parse_args()
    if not 0 <= args.port <= 65535:
        cli.error("port must be in 0..65535")
    webroot = args.webroot.expanduser().resolve()
    db = args.db.expanduser().resolve()
    if not (webroot / "index.html").is_file():
        cli.error("--webroot must contain index.html")
    if db == webroot or webroot in db.parents:
        cli.error("--db must be outside --webroot")
    token = os.environ.get("MEDAR_COMMENTS_ADMIN_TOKEN", "")
    if token and not TOKEN.fullmatch(token):
        cli.error("MEDAR_COMMENTS_ADMIN_TOKEN must contain 32–200 URL-safe characters")
    products = DEFAULT_PRODUCTS
    if args.product_ids is not None:
        try:
            products = json.loads(args.product_ids.read_text(encoding="utf-8"))
            if not isinstance(products, list) or not 1 <= len(products) <= 10000:
                raise ValueError
            if any(not isinstance(p, str) or not PRODUCT_ID.fullmatch(p) for p in products):
                raise ValueError
        except (OSError, ValueError):
            cli.error("--product-ids must contain a JSON list of valid product IDs")
    extra = set(args.static_file)
    if any(not re.fullmatch(r"(?:[a-zA-Z0-9][a-zA-Z0-9_.-]*/)*[a-zA-Z0-9][a-zA-Z0-9_.-]*\.(?:html|js|css)", name)
           for name in extra):
        cli.error("--static-file accepts only explicit relative .html, .js or .css paths")
    os.umask(0o077)
    try:
        db.parent.mkdir(parents=True, exist_ok=True)
        server = PreviewServer(args.port, CommentDatabase(db), webroot=webroot, products=products,
                               admin_token=token, public_files=PUBLIC_FILES | extra)
    except (sqlite3.Error, OSError) as failure:
        cli.error(f"cannot start preview ({type(failure).__name__})")
    with server:
        print(f"Medar comments preview: http://127.0.0.1:{server.server_port}/Medar/", flush=True)
        try:
            server.serve_forever()
        except KeyboardInterrupt:
            pass


if __name__ == "__main__":
    main()
