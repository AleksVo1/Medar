#!/usr/bin/env python3
"""Loopback-only preview of a synthetic storefront and SQLite checkout."""
from argparse import ArgumentParser
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
import json
import os
from pathlib import Path
import re
import sqlite3
from urllib.parse import urlsplit

from demo_stock import CATALOG, InvalidRequest, StockDatabase

ROOT = Path(__file__).resolve().parents[1]
MAX_BODY = 16 * 1024
MAX_LENGTH_FIELD = re.compile(r"[0-9]{1,10}", re.ASCII)
PUBLIC_FILES = {
    "index.html", "404.html", "admin.html", "robots.txt",
    "routing.js", "shared-data.js", "storefront.js", "storefront.css",
    "storefront-fixtures.js", "demo-stock.js",
}
PUBLIC_ROUTES = (
    {Path("catalog"), Path("contacts"), Path("cart"), Path("checkout"), Path("order-success")}
    | {Path("product") / product_id for product_id in CATALOG}
)
ASSET_SUFFIXES = {".avif", ".webp", ".png", ".jpg", ".jpeg", ".svg", ".woff2"}


def unique_object(pairs):
    result = dict(pairs)
    if len(result) != len(pairs):
        raise InvalidRequest()
    return result


def default_db():
    return ROOT.with_name(ROOT.name + ".medar-demo.sqlite3")


class StaticHandler(SimpleHTTPRequestHandler):
    # Deliberately avoid logging paths, bodies, referrers, client identifiers or headers.
    def log_message(self, format, *args):
        pass

    def setup(self):
        self.request.settimeout(6)
        super().setup()

    @property
    def local_hosts(self):
        port = self.server.server_port
        hosts = {f"127.0.0.1:{port}", f"localhost:{port}"}
        if port == 80:
            hosts |= {"127.0.0.1", "localhost"}
        return hosts

    def parse_request(self):
        if not super().parse_request():
            return False
        host = self.headers.get_all("Host", [])
        if len(host) != 1 or host[0] not in self.local_hosts:
            self.json_reply(403, {"error": "FORBIDDEN"})
            return False
        return True

    def same_origin(self):
        origins = self.headers.get_all("Origin", [])
        fetch_sites = self.headers.get_all("Sec-Fetch-Site", [])
        return (
            (not origins or origins == ["http://" + self.headers["Host"]])
            and (not fetch_sites or fetch_sites in (["same-origin"], ["none"]))
        )

    def end_headers(self):
        self.send_header("X-Robots-Tag", "noindex, nofollow, noarchive")
        self.send_header("X-Content-Type-Options", "nosniff")
        super().end_headers()

    def json_reply(self, status, payload, allow=None):
        data = json.dumps(payload, separators=(",", ":"), ensure_ascii=True).encode("utf-8")
        self.close_connection = True
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(data)))
        self.send_header("Cache-Control", "no-store")
        self.send_header("Connection", "close")
        if allow is not None:
            self.send_header("Allow", allow)
        self.end_headers()
        if self.command != "HEAD":
            try:
                self.wfile.write(data)
            except (BrokenPipeError, ConnectionResetError):
                # A client can safely retry the same order key after losing a reply.
                pass

    def send_error(self, code, message=None, explain=None):
        if code != 404:
            return super().send_error(code, message, explain)
        page = (ROOT / "404.html").read_bytes()
        self.send_response(404)
        self.send_header("Content-Type", "text/html; charset=utf-8")
        self.send_header("Content-Length", str(len(page)))
        self.end_headers()
        if self.command != "HEAD":
            self.wfile.write(page)

    def list_directory(self, path):
        self.send_error(404)
        return None

    def send_head(self):
        # Static scripts, fixtures used by the UI, and generated pages are public.
        # Backend scripts, SQLite files, and dotfiles are never served.
        try:
            path = Path(self.translate_path(self.path)).resolve().relative_to(ROOT)
        except (OSError, RuntimeError, ValueError):
            self.send_error(404)
            return None
        if (
            path == Path(".")
            or (len(path.parts) == 1 and path.name in PUBLIC_FILES)
            or path in PUBLIC_ROUTES
            or (path.name == "index.html" and path.parent in PUBLIC_ROUTES)
            or (
                len(path.parts) == 2 and path.parts[0] == "assets"
                and not path.name.startswith(".") and path.suffix in ASSET_SUFFIXES
            )
        ):
            return super().send_head()
        self.send_error(404)
        return None

    def read_route(self, head=False):
        try:
            path = urlsplit(self.path).path
        except ValueError:
            return self.json_reply(400, {"error": "INVALID_REQUEST"})
        if path.startswith("/api/"):
            if not self.same_origin():
                return self.json_reply(403, {"error": "FORBIDDEN"})
            if path == "/api/demo/stock":
                try:
                    payload = {"stock": self.server.inventory.stock()}
                except (sqlite3.Error, RuntimeError):
                    return self.json_reply(503, {"error": "UNAVAILABLE"})
                return self.json_reply(200, payload)
            if path == "/api/demo/orders":
                return self.json_reply(405, {"error": "METHOD_NOT_ALLOWED"}, allow="POST")
            return self.json_reply(404, {"error": "NOT_FOUND"})
        return super().do_HEAD() if head else super().do_GET()

    def do_HEAD(self):
        return self.read_route(head=True)

    def do_GET(self):
        return self.read_route()

    def do_POST(self):
        if self.path == "/api/demo/stock":
            return self.json_reply(405, {"error": "METHOD_NOT_ALLOWED"}, allow="GET, HEAD")
        if self.path != "/api/demo/orders":
            return self.json_reply(404, {"error": "NOT_FOUND"})
        if not self.same_origin():
            return self.json_reply(403, {"error": "FORBIDDEN"})
        if (
            len(self.headers.get_all("Content-Type", [])) != 1
            or self.headers.get_content_type() != "application/json"
            or self.headers.get_all("Content-Encoding", []) not in ([], ["identity"])
        ):
            return self.json_reply(415, {"error": "UNSUPPORTED_MEDIA_TYPE"})
        lengths = self.headers.get_all("Content-Length", [])
        if (
            len(lengths) != 1 or not MAX_LENGTH_FIELD.fullmatch(lengths[0])
            or self.headers.get_all("Transfer-Encoding", [])
        ):
            return self.json_reply(400, {"error": "INVALID_REQUEST"})
        length = int(lengths[0])
        if length > MAX_BODY:
            return self.json_reply(413, {"error": "REQUEST_TOO_LARGE"})
        try:
            raw = self.rfile.read(length)
            if len(raw) != length:
                raise InvalidRequest()
            payload = json.loads(raw.decode("utf-8"), object_pairs_hook=unique_object)
            status, result = self.server.inventory.place_order(payload)
        except (ValueError, UnicodeError, RecursionError, TimeoutError):
            return self.json_reply(400, {"error": "INVALID_REQUEST"})
        except (sqlite3.Error, RuntimeError):
            return self.json_reply(503, {"error": "UNAVAILABLE"})
        return self.json_reply(status, result)


def main():
    cli = ArgumentParser(description=__doc__)
    cli.add_argument("--port", type=int, default=4173)
    cli.add_argument("--db", type=Path, default=default_db(),
                     help="persistent demo SQLite file outside the storefront directory")
    args = cli.parse_args()
    if not 0 <= args.port <= 65535:
        cli.error("port must be 0..65535")
    path = args.db.expanduser().resolve()
    if path == ROOT or ROOT in path.parents:
        cli.error("the SQLite database must be outside the served storefront directory")
    os.umask(0o077)
    try:
        path.parent.mkdir(parents=True, exist_ok=True)
        inventory = StockDatabase(path)
    except (OSError, sqlite3.Error, RuntimeError) as failure:
        cli.error(f"cannot open demo database ({type(failure).__name__}): use a fresh --db path")
    with ThreadingHTTPServer(
        ("127.0.0.1", args.port), partial(StaticHandler, directory=str(ROOT))
    ) as httpd:
        httpd.inventory = inventory
        print(f"Medar demo: http://127.0.0.1:{httpd.server_port}/", flush=True)
        try:
            httpd.serve_forever()
        except KeyboardInterrupt:
            pass


if __name__ == "__main__":
    main()

