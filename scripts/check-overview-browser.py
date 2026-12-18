"""Check the real server-composed Overview against synthetic staff metrics, offline."""
from pathlib import Path
import mimetypes
import os
from runpy import run_path
from urllib.parse import parse_qs, urlparse
from playwright.sync_api import expect, sync_playwright

ROOT = Path(__file__).resolve().parents[1]
# Reuse the existing authenticated handler fixture, never an actual admin session.
make_admin = run_path(str(ROOT / "scripts/check-settings-etalon-browser.py"))["rendered_admin"]
HEADINGS = ["Продажі за каналами", "Потребують уваги", "Популярні товари"]
VALID = {"mode": "sandbox", "day": "2026-12-18", "orderCount": 7,
         "pickupCount": 4, "cardCount": 2, "deliveryCount": 1, "realRevenueMinor": None}


def run(browser, width, role, output_dir):
    page = browser.new_page(viewport={"width": width, "height": 900}, service_workers="block")
    errors, writes = [], []
    page.on("pageerror", lambda e: errors.append(str(e)))
    page.set_default_timeout(3500)
    html = make_admin(role)
    result = [200, dict(VALID)]
    requests = []
    def route(it):
        req = it.request
        url = urlparse(req.url)
        if url.hostname != "medar.test":
            return it.abort()
        if req.method != "GET":
            writes.append(req.method)
            return it.fulfill(status=405, json={})
        if url.path == "/admin.html":
            return it.fulfill(status=html["status"], headers=html["headers"], body=html["body"])
        if url.path.startswith("/api/"):
            if parse_qs(url.query).get("action") == ["order-metrics"]:
                requests.append(1)
                return it.fulfill(status=result[0], json=result[1])
            return it.fulfill(status=503, json={"error":"unavailable"})
        path = (ROOT / url.path.lstrip("/")).resolve()
        if path.is_relative_to(ROOT) and path.is_file():
            return it.fulfill(body=path.read_bytes(), content_type=mimetypes.guess_type(path.name)[0] or "application/octet-stream")
        return it.fulfill(status=404, body="")
    page.route("**/*", route)

    def nav(id):
        if width < 960:
            page.locator("#ms-open").click()
        page.locator("#atab-" + id).click()

    try:
        page.goto("https://medar.test/admin.html")
        if role == "guest":
            expect(page.locator("#apanel-overview")).to_have_count(0)
            assert not requests
            return
        nav("overview")
        section = page.locator("#apanel-overview")
        expect(section).to_be_visible()
        expect(page.locator("#atab-overview")).to_have_attribute("aria-current","page")
        expect(page.locator("#overview-title")).to_be_focused()
        expect(page.locator("#apanel-inv")).to_be_hidden()
        expect(page.locator("#stage-a-kpis")).to_be_hidden()
        expect(page.locator("#admin-workspace-header")).to_be_hidden()
        expect(section.locator("h2")).to_have_text(HEADINGS)
        expect(section.locator(".moverview-empty")).to_have_text(["Немає даних"]*3)
        expect(section.locator("#overview-order-count")).to_have_text("7")
        expect(section.locator("#overview-metric-scope")).to_have_text("Тестовий режим · 18.12.2026")
        if role == "owner":
            expect(section.locator("#overview-revenue")).to_be_visible()
            expect(section.locator("#overview-revenue .moverview-value")).to_have_text("—")
        else:
            expect(section.locator("#overview-revenue")).to_be_hidden()
        assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")
        assert section.get_by_role("button").count() == 0
        if output_dir and role == "owner":
            page.screenshot(path=str(output_dir / f"Medar-overview-{width}.png"))
        # Exercise the existing single metrics reader including invalidation and retry.
        refresh = lambda: page.locator("#crm-refresh").dispatch_event("click")
        result[:] = [200, dict(VALID, orderCount=0, pickupCount=0, cardCount=0, deliveryCount=0)]
        refresh()
        expect(section.locator("#overview-order-count")).to_have_text("0")
        result[:] = [503, {"error":"unavailable"}]
        refresh()
        expect(section.locator("#overview-order-count")).to_have_text("—")
        expect(section.locator("#overview-metric-scope")).to_have_text("Немає даних")
        result[:] = [200, dict(VALID, orderCount=1000)]
        refresh()
        expect(section.locator("#overview-order-count")).to_have_text("—")
        nav("inv")
        expect(page.locator("#apanel-inv")).to_be_visible()
        expect(section).to_be_hidden()
        assert not errors and not writes, (errors,writes)
    finally: page.close()


if __name__ == "__main__":
    directory = Path(os.environ["MEDAR_PREVIEW_DIR"]) if os.getenv("MEDAR_PREVIEW_DIR") else None
    if directory:
        directory.mkdir(exist_ok=True, parents=True)
    with sync_playwright() as p:
        browser = p.chromium.launch(executable_path=os.getenv("CHROMIUM_PATH"),args=["--no-sandbox", "--disable-dev-shm-usage"])
        try:
            for width in (320,390,778,1440):
                for role in ("owner","seller","guest"):
                    run(browser,width,role,directory)
                    print(f"PASS {width} {role}",flush=True)
        finally: browser.close()
