"""Isolated read-only browser checks. No external service, DB or credentials required."""
import os
import subprocess
import uuid
from pathlib import Path
from urllib.parse import parse_qs, urlsplit
from playwright.sync_api import sync_playwright, expect

ROOT = Path(__file__).resolve().parents[1]
A, B, O = [str(uuid.uuid4()) for _ in range(3)]
C = {"id": A, "name": "Synthetic <b>recipient</b>", "phone": "+380500000000",
     "orderCount": 1, "lastOrderAt": "2026-12-16T10:20:00Z", "mode": "sandbox"}
ORDER = {"id": O, "state": "issued", "number": "M-101", "mode": "sandbox", "totalMinor": 1950,
         "createdAt": C["lastOrderAt"], "lines": [{"productId": "test-sku", "variantIndex": 0, "quantity": 2,
         "salesUnit": "piece", "name": "Synthetic honey"}]}
render = """process.stdout.write(require('./server/medar-admin-orders-panel')(require('fs').readFileSync('.github/medar-private/panel.html','utf8'),true))"""
source = subprocess.check_output(["node", "-e", render], cwd=ROOT).decode()
section = source[source.index('<details id="crm-customers">'):source.index('</details>', source.index('id="crm-customer-history"'))+10]
fixture = ('<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>.hidden{display:none}</style>'
           '<link rel="stylesheet" href="/admin-preview/crm-orders.css">'
           '<link rel="stylesheet" href="/admin-preview/crm-customers.css">'
           '<div id="apanel-customers">' + section + '</div><script>window.MedarStaffReorder={mount:(el,o)=>window.payload=o}</script>'
           '<script src="/admin-preview/order-labels.js"></script>'
           '<script src="/admin-preview/customer-profile.js"></script>'
           '<script src="/admin-preview/crm-customers.js"></script>')

with sync_playwright() as p:
    browser = p.chromium.launch(executable_path=os.getenv("CHROMIUM") or None,
                                args=["--no-sandbox","--disable-dev-shm-usage"])
    for width in (320, 1440):
        ctx = browser.new_context(viewport={"width":width,"height":800})
        page = ctx.new_page()
        calls, state, errors = [], {"deny":False}, []
        def route(r):
            u = urlsplit(r.request.url)
            assert u.hostname == "fixture.invalid"
            if u.path == "/": return r.fulfill(body=fixture,content_type="text/html")
            if u.path.startswith("/admin-preview/"):
                path = ROOT / u.path.lstrip("/")
                return r.fulfill(body=path.read_text(),content_type="text/css" if path.suffix==".css" else "application/javascript")
            assert u.path=="/api/medar-cod" and r.request.method=="GET"
            q = parse_qs(u.query)
            calls.append(q)
            if state["deny"]: return r.fulfill(status=403,json={"error":"forbidden"})
            if q["action"]==["customers"]:
                rows = [dict(C, id=B, name="Synthetic second")] if "before" in q else [C]
                return r.fulfill(json={"customers":rows,"nextBefore":None if "before" in q else 2})
            assert q["action"]==["customer-history"] and q["id"] in ([A],[B])
            return r.fulfill(json={"orders":[ORDER] if q["id"]==[A] else [],"nextBefore":None})
        ctx.route("**/*",route)
        page.on("pageerror", lambda e: errors.append(str(e)))
        page.goto("https://fixture.invalid/")
        assert not calls
        page.locator("#crm-customers summary").click()
        card = page.locator("#crm-customer-card")
        btn = page.locator("#crm-customer-list button").first
        expect(btn).to_contain_text(C["name"])
        assert not btn.locator("b").count()
        page.locator("#crm-customer-more").click()
        expect(page.locator("#crm-customer-list button")).to_have_count(2)
        btn.click()
        expect(card).to_be_visible()
        expect(page.locator("#crm-customer-name")).to_be_focused()
        expect(page.locator("#crm-customer-history")).to_contain_text("Synthetic honey")
        expect(page.locator("#crm-customers")).to_contain_text("Самовивіз")
        assert page.evaluate("window.payload")=={"items":[{"productId":"test-sku","variantIndex":0,"quantity":2,"salesUnit":"piece"}]}
        assert page.evaluate("document.documentElement.scrollWidth<=innerWidth")
        expect(btn).to_have_attribute("aria-expanded","true")
        assert card.evaluate("el => el.parentElement.matches('.crm-customer-columns')")
        expect(page.locator("#crm-customer-directory")).to_be_visible()
        page.locator("#crm-customer-back").click()
        expect(btn).to_be_focused()
        page.locator("#crm-customer-list button").nth(1).click()
        expect(page.locator("#crm-history-status")).to_have_text("Нічого не знайдено")
        expect(page.locator("#crm-customer-history")).to_be_empty()
        page.evaluate("window.dispatchEvent(new Event('medar:staff-access-denied'))")
        expect(page.locator("#crm-customer-list")).to_be_empty()
        expect(card).to_be_hidden()
        assert C["phone"] not in page.locator("#crm-customers").inner_text()
        page.locator("#crm-customer-refresh").click()
        expect(btn).to_be_visible()
        state["deny"]=True
        btn.click()
        expect(page.locator("#crm-customer-status")).to_have_text("Не вдалося завантажити замовлення.")
        expect(card).to_be_hidden()
        expect(page.locator("#crm-customer-list")).to_be_empty()
        state["deny"]=False
        page.locator("#crm-customer-refresh").click()
        expect(btn).to_be_visible()
        page.evaluate("document.getElementById('apanel-customers').classList.add('hidden')")
        expect(page.locator("#crm-customer-list")).to_be_empty()
        assert page.evaluate("!localStorage.length&&!sessionStorage.length")
        assert not errors, errors
        print(f"PASS {width}px: contact and history, paginated directory, empty history, keyboard focus, sandbox source, safe reorder DTO, access revocation, no persistent contacts")
        ctx.close()
    browser.close()
