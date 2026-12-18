"""Exercise the private navigation theme and unchanged keyboard/role behavior offline."""
from pathlib import Path
from runpy import run_path
from urllib.parse import urlsplit
import mimetypes
import os

from playwright.sync_api import expect, sync_playwright

ROOT = Path(__file__).resolve().parents[1]
rendered_admin = run_path(str(ROOT / "scripts/check-settings-etalon-browser.py"))["rendered_admin"]


def verify(browser, width, role, previews):
    ctx = browser.new_context(viewport={"width": width, "height": 850}, offline=True, service_workers="block")
    page = ctx.new_page()
    errors, writes = [], []
    page.on("pageerror", lambda e: errors.append(str(e)))
    html = rendered_admin(role)

    def route(it):
        req, url = it.request, urlsplit(it.request.url)
        if req.method != "GET":
            writes.append(req.method)
            return it.abort()
        if url.netloc != "medar.test":
            return it.abort()
        if url.path == "/admin.html":
            return it.fulfill(status=html["status"], headers=html["headers"], body=html["body"])
        if url.path.startswith("/api/"):
            return it.fulfill(status=503, json={"error":"unavailable"})
        path = (ROOT / url.path.lstrip("/")).resolve()
        if path.is_relative_to(ROOT) and path.is_file():
            return it.fulfill(body=path.read_bytes(), content_type=mimetypes.guess_type(path.name)[0] or "application/octet-stream")
        return it.fulfill(status=404, body="")

    page.route("**/*", route)
    page.set_default_timeout(3000)
    try:
        page.goto("https://medar.test/admin.html")
        if role == "guest":
            expect(page.locator("#ms-rail")).to_have_count(0)
            return
        mobile = width < 960
        surface = page.locator("#ms-menu-dialog" if mobile else "#ms-rail-host")
        if mobile:
            page.locator("#ms-open").click()
            expect(page.locator("#ms-close")).to_be_focused()
        expect(surface).to_be_visible()
        rail_color = surface.evaluate("e => getComputedStyle(e).backgroundColor")
        assert rail_color == "rgb(28, 25, 23)", rail_color
        expect(page.locator(".ms-group-heading").first).to_have_css("color", "rgb(168, 162, 158)")
        expect(page.locator(".ms-row[aria-current] .ms-icon").first).to_have_css("color", "rgb(223, 149, 50)")
        expect(page.locator(".ms-top")).to_have_css("background-color", "rgb(255, 255, 255)")
        assert page.locator("#atab-pay").is_visible() == (role == "owner")
        assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")
        if previews and role == "owner":
            page.screenshot(path=str(previews / f"Medar-menu-{width}.png"))
        page.locator("#atab-overview").focus()
        page.keyboard.press("Enter")
        expect(page.locator("#overview-title")).to_be_focused()
        expect(page.locator("#atab-overview")).to_have_attribute("aria-current","page")
        if mobile:
            expect(surface).to_be_hidden()
            page.locator("#ms-open").click()
            page.keyboard.press("Escape")
            expect(page.locator("#ms-open")).to_be_focused()
            expect(surface).to_be_hidden()
    finally:
        ctx.close()
        assert not writes and not errors, (writes, errors)


if __name__ == "__main__":
    previews = Path(os.environ["MEDAR_PREVIEW_DIR"]) if os.getenv("MEDAR_PREVIEW_DIR") else None
    if previews:
        previews.mkdir(parents=True, exist_ok=True)
    with sync_playwright() as p:
        browser = p.chromium.launch(executable_path=os.getenv("CHROMIUM_PATH"),args=["--no-sandbox","--disable-dev-shm-usage"])
        try:
            for w in [320, 390, 959, 960, 1440]:
                for r in ["owner", "seller", "guest"]:
                    verify(browser, w, r, previews)
                    print(f"PASS {w} {r}", flush=True)
        finally:
            browser.close()
