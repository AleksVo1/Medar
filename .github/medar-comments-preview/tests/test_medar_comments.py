"""Local-only, synthetic-data HTTP coverage for the Medar comments preview."""
from concurrent.futures import ThreadPoolExecutor
from contextlib import contextmanager
import http.client
import json
from pathlib import Path
import secrets
import sqlite3
import sys
from tempfile import TemporaryDirectory
from threading import Thread
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "server"))
from medar_comments import CommentDatabase, PreviewServer, SubmissionLimit


PRODUCT = "/api/products/honey-acacia/comments"
SECOND = "/api/products/wax-candle/comments"
ADMIN = "/api/admin/comments"
TOKEN = secrets.token_urlsafe(32)
LEGIT = {"displayName": "Тестовий гість", "text": "Ароматний мед. Дякую!"}


@contextmanager
def running(server):
    thread = Thread(target=server.serve_forever, kwargs={"poll_interval": 0.01}, daemon=True)
    thread.start()
    try:
        yield server
    finally:
        server.shutdown()
        server.server_close()
        thread.join(timeout=2)


class CommentsTests(unittest.TestCase):
    def setUp(self):
        temp = TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        root = Path(temp.name)
        self.db = root / "comments.sqlite3"
        self.webroot = root / "web"
        self.webroot.mkdir()
        (self.webroot / "index.html").write_text("sample storefront", encoding="utf-8")
        (self.webroot / "admin.html").write_text("sample moderator", encoding="utf-8")
        (self.webroot / "comments").mkdir()
        (self.webroot / "comments" / "comments.js").write_text("console.log('sample');", encoding="utf-8")
        (self.webroot / "private.sqlite3").write_text("not public", encoding="utf-8")
        self.server = self.make_server()
        handle = running(self.server)
        handle.__enter__()
        self.addCleanup(handle.__exit__, None, None, None)

    def make_server(self, *, token=TOKEN, limiter=None):
        return PreviewServer(0, CommentDatabase(self.db), webroot=self.webroot,
                             admin_token=token, limiter=limiter)

    def request(self, method, path, data=None, *, raw=None, admin=False, headers=None, server=None):
        server = server or self.server
        conn = http.client.HTTPConnection("127.0.0.1", server.server_port, timeout=4)
        if raw is None and data is not None:
            raw = json.dumps(data, ensure_ascii=False).encode("utf-8")
        out_headers = {"Content-Type": "application/json"} if raw is not None else {}
        if admin:
            out_headers["Authorization"] = f"Bearer {TOKEN}"
        if headers:
            out_headers.update(headers)
        try:
            conn.request(method, path, body=raw, headers=out_headers)
            r = conn.getresponse()
            body = r.read()
            content = json.loads(body) if body and "json" in r.getheader("Content-Type", "") else body
            return r.status, content, {k.lower(): v for k, v in r.getheaders()}
        finally:
            conn.close()

    def create(self, payload=LEGIT, uri=PRODUCT):
        status, reply, headers = self.request("POST", uri, payload)
        self.assertEqual(status, 201, reply)
        self.assertEqual(headers["cache-control"], "no-store")
        return reply["comment"]

    def moderate(self, comment, status, expect=200):
        code, body, _ = self.request("PATCH", ADMIN + "/" + comment["id"], {"status": status}, admin=True)
        self.assertEqual(code, expect, body)
        return body

    def test_guest_pending_then_approved_in_exact_product_only(self):
        comment = self.create()
        self.assertEqual(set(comment), {"id", "productId", "displayName", "text", "createdAt", "status"})
        self.assertEqual(comment["productId"], "honey-acacia")
        self.assertEqual(comment["status"], "pending")
        self.assertTrue(comment["createdAt"].endswith("Z"))
        self.assertEqual(self.request("GET", PRODUCT)[1], {"comments": []})
        code, body, headers = self.request("GET", ADMIN + "?status=pending", admin=True)
        self.assertEqual((code, body), (200, {"comments": [comment]}))
        self.assertEqual(headers["cache-control"], "no-store")
        approved = self.moderate(comment, "approved")["comment"]
        self.assertEqual(self.request("GET", PRODUCT)[1], {"comments": [approved]})
        self.assertEqual(self.request("GET", SECOND)[1], {"comments": []})

    def test_guest_name_and_unicode_normalization(self):
        c = self.create({"displayName": "  ", "text": "  Відгук 🌻\r\nРядок два.  "})
        self.assertEqual((c["displayName"], c["text"]), ("Гість", "Відгук 🌻\nРядок два."))
        c = self.create({"text": "Cafe\u0301"})
        self.assertEqual((c["displayName"], c["text"]), ("Гість", "Café"))

    def test_hidden_and_rejected_not_public_with_valid_transitions(self):
        first, second = self.create(), self.create()
        self.moderate(first, "approved")
        self.moderate(first, "hidden")
        self.moderate(second, "rejected")
        self.assertEqual(self.request("GET", PRODUCT)[1], {"comments": []})
        self.assertEqual(len(self.request("GET", ADMIN + "?status=hidden", admin=True)[1]["comments"]), 1)
        self.assertEqual(len(self.request("GET", ADMIN + "?status=rejected", admin=True)[1]["comments"]), 1)
        self.moderate(first, "approved")
        self.moderate(second, "approved", 409)
        self.moderate(second, "rejected")  # idempotent retry
        self.assertEqual([c["id"] for c in self.request("GET", PRODUCT)[1]["comments"]], [first["id"]])

    def test_guest_cannot_supply_status_or_moderate(self):
        code, _, _ = self.request("POST", PRODUCT, {**LEGIT, "status": "approved"})
        self.assertEqual(code, 400)
        c = self.create()
        code, data, head = self.request("PATCH", ADMIN + "/" + c["id"], {"status": "approved"})
        self.assertEqual((code, data), (401, {"error": "UNAUTHORIZED"}))
        self.assertIn("bearer", head["www-authenticate"].lower())
        self.assertEqual(self.request("GET", ADMIN)[0], 401)
        self.assertEqual(self.request("GET", ADMIN, headers={"Authorization": "Bearer " + "x" * 43})[0], 401)
        self.assertEqual(self.request("GET", PRODUCT)[1], {"comments": []})

    def test_no_token_configuration_is_fail_closed(self):
        with running(self.make_server(token="")) as isolated:
            self.assertEqual(self.request("GET", ADMIN, admin=True, server=isolated)[0], 401)

    def test_private_data_filter_does_not_write(self):
        for payload in (
            {**LEGIT, "phone": "+380 00 000 0000"},
            {**LEGIT, "text": "Допоможіть: synthetic@example.invalid"},
            {**LEGIT, "displayName": "+380 (00) 000-00-00"},
            {**LEGIT, "text": "My IP address 192.0.2.123"},
        ):
            with self.subTest(payload=payload):
                self.assertEqual(self.request("POST", PRODUCT, payload)[0], 400)
        self.assertEqual(self.request("GET", ADMIN, admin=True)[1], {"comments": []})

    def test_length_shape_and_types_are_enforced(self):
        for payload in (
            [], {}, {"text": []}, {"text": "   "}, {"displayName": 7, "text": "ok"},
            {"displayName": "я" * 81, "text": "ok"}, {"text": "я" * 2001},
            {"text": "hi\x00there"}, {"text": "hi\u202ethere"},
        ):
            with self.subTest(payload=payload):
                self.assertEqual(self.request("POST", PRODUCT, payload)[0], 400)
        comment = self.create({"displayName": "Я" * 80, "text": "🥄" * 2000})
        self.assertEqual(len(comment["displayName"]), 80)
        self.assertEqual(len(comment["text"]), 2000)

    def test_malformed_duplicate_large_json_and_media(self):
        for raw in (b"", b"{", b'{"text":"x","text":"y"}', b'{"text":NaN}', b'{"text":"\xff"}'):
            with self.subTest(raw=raw):
                self.assertEqual(self.request("POST", PRODUCT, raw=raw)[0], 400)
        self.assertEqual(self.request("POST", PRODUCT, raw=b"x" * 32769)[0], 413)
        self.assertEqual(self.request("POST", PRODUCT, LEGIT, headers={"Content-Type": "text/plain"})[0], 415)
        self.assertEqual(self.request("POST", PRODUCT, LEGIT, headers={"Content-Encoding": "gzip"})[0], 415)
        self.assertEqual(self.request("GET", ADMIN, admin=True)[1], {"comments": []})

    def test_known_product_registry_and_input_validation(self):
        self.assertEqual(self.request("GET", "/api/products/nope/comments")[0], 404)
        self.assertEqual(self.request("POST", "/api/products/nope/comments", LEGIT)[0], 404)
        self.assertEqual(self.request("GET", "/api/products/NOT-AN-ID/comments")[0], 404)
        self.assertEqual(self.request("POST", PRODUCT + "?status=approved", LEGIT)[0], 400)
        self.assertEqual(self.request("GET", PRODUCT + "?status=pending")[0], 400)
        self.assertEqual(self.request("GET", ADMIN + "?status=other", admin=True)[0], 400)
        self.assertEqual(self.request("PATCH", ADMIN + "/" + "a" * 32, {"status":"approved"}, admin=True)[0], 404)

    def test_origin_fetch_site_host_and_response_headers(self):
        origin = f"http://127.0.0.1:{self.server.server_port}"
        code, _, headers = self.request("POST", PRODUCT, LEGIT, headers={
            "Origin": origin, "Sec-Fetch-Site": "same-origin",
        })
        self.assertEqual(code, 201)
        self.assertEqual(headers["x-content-type-options"], "nosniff")
        self.assertNotIn("access-control-allow-origin", headers)
        self.assertEqual(self.request("POST", PRODUCT, LEGIT, headers={"Origin": "null"})[0], 403)
        self.assertEqual(self.request("GET", ADMIN, admin=True, headers={"Origin": "https://example.invalid"})[0], 403)
        self.assertEqual(self.request("POST", PRODUCT, LEGIT, headers={"Sec-Fetch-Site": "same-site"})[0], 403)
        self.assertEqual(self.request("GET", "/Medar/", headers={"Host": "example.invalid"})[0], 403)

    def test_rate_limit_no_proxy_header_override_and_recovery(self):
        now = [0.0]
        limiter = SubmissionLimit(peer_limit=2, global_limit=5, seconds=60, clock=lambda: now[0])
        with running(self.make_server(limiter=limiter)) as limited:
            for _ in range(2):
                self.assertEqual(self.request("POST", PRODUCT, LEGIT, server=limited)[0], 201)
            code, reply, headers = self.request("POST", PRODUCT, LEGIT, server=limited, headers={
                "X-Forwarded-For": "192.0.2.39",
            })
            self.assertEqual((code, reply), (429, {"error": "RATE_LIMITED"}))
            self.assertGreater(int(headers["retry-after"]), 0)
            now[0] = 61
            self.assertEqual(self.request("POST", PRODUCT, LEGIT, server=limited)[0], 201)
            self.assertEqual(len(limiter.events), 1)

    def test_bounded_paging_and_cursor_authorization(self):
        pending = self.create()
        published = [self.create() for _ in range(5)]
        for c in published:
            self.moderate(c, "approved")
        ids, cursor = [], ""
        for expect in (2, 2, 1):
            cursor_query = f"&cursor={cursor}" if cursor else ""
            code, page, _ = self.request("GET", PRODUCT + "?limit=2" + cursor_query)
            self.assertEqual(code, 200)
            self.assertEqual(len(page["comments"]), expect)
            ids.extend(c["id"] for c in page["comments"])
            cursor = page.get("nextCursor", "")
        self.assertEqual(len(ids), len(set(ids)))
        self.assertEqual(set(ids), {c["id"] for c in published})
        self.assertFalse(cursor)
        self.assertEqual(self.request("GET", PRODUCT + "?cursor=" + pending["id"])[0], 400)
        self.assertEqual(self.request("GET", PRODUCT + "?limit=51")[0], 400)
        self.assertEqual(self.request("GET", ADMIN + "?limit=101", admin=True)[0], 400)
        self.assertEqual(self.request("GET", ADMIN + "?limit=2&limit=3", admin=True)[0], 400)

    def test_concurrent_moderation_never_writes_impossible_transition(self):
        comment = self.create()
        uri = ADMIN + "/" + comment["id"]
        with ThreadPoolExecutor(2) as pool:
            futures = [pool.submit(self.request, "PATCH", uri, {"status": nxt}, admin=True)
                       for nxt in ("approved", "rejected")]
            self.assertEqual(sorted(r.result()[0] for r in futures), [200, 409])

    def test_persistence_after_restarting_and_db_schema_privacy(self):
        c = self.create()
        self.moderate(c, "approved")
        with running(self.make_server()) as restarted:
            self.assertEqual(self.request("GET", PRODUCT, server=restarted)[1]["comments"][0]["id"], c["id"])
        with sqlite3.connect(self.db) as db:
            fields = {r[1] for r in db.execute("PRAGMA table_info(comments)")}
        self.assertEqual(fields, {"id", "product_id", "display_name", "body", "created_at", "status"})

    def test_static_alias_api_prefix_head_and_private_files(self):
        for path in ("/", "/Medar/", "/Medar/index.html", "/admin.html", "/Medar/admin.html", "/Medar/comments/comments.js"):
            self.assertEqual(self.request("GET", path)[0], 200, path)
        self.assertEqual(self.request("GET", "/Medar")[2]["location"], "/Medar/")
        self.assertEqual(self.request("GET", "/Medar" + PRODUCT)[1], {"comments": []})
        self.assertEqual(self.request("HEAD", PRODUCT)[1], b"")
        for path in ("/private.sqlite3", "/Medar/private.sqlite3", "/scripts/medar_comments.py"):
            self.assertEqual(self.request("GET", path)[0], 404, path)
        code, _, heads = self.request("OPTIONS", PRODUCT)
        self.assertEqual(code, 405)
        self.assertEqual(heads["allow"], "GET, HEAD, POST")


if __name__ == "__main__":
    unittest.main(verbosity=2)
