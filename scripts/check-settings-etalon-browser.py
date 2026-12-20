"""Local Settings navigation checks against the actual server-composed admin HTML."""
from pathlib import Path
from urllib.parse import parse_qs, urlparse
import json
import mimetypes
import os
import subprocess

from playwright.sync_api import expect, sync_playwright

ROOT = Path(__file__).resolve().parents[1]
ORIGIN = "https://medar.test"
TABS = ["Оплата", "Доставка", "Інтеграції", "Промокоди", "Фіди", "Загальні"]
PANELS = ["settings-payment", "settings-delivery", "settings-integrations",
          "settings-promo", "settings-feeds", "settings-other"]


def rendered_admin(role):
    source = """
const role = process.argv[1];
const owner = '11111111-1111-4111-8111-111111111111';
const seller = '22222222-2222-4222-8222-222222222222';
const env = {SUPABASE_URL:'https://fixture.supabase.co', SUPABASE_PUBLISHABLE_KEY:'sb_publishable_fixture',
  MEDAR_OWNER_IDS:owner, MEDAR_SELLER_IDS:seller, MEDAR_CRM_PICKUP_ENABLED:'true'};
const h = require('./api/medar-admin').handlerFactory(env, async () =>
  Response.json({id:role==='owner'?owner:seller, email_confirmed_at:'fixture'}));
const headers = {};
h({method:'GET',headers:role==='guest'?{}:{cookie:'__Host-medar-session=fixture.test.session'}},
  {setHeader(k,v){headers[k]=v},end(body){process.stdout.write(JSON.stringify({
    status:this.statusCode,headers,body
  }));}}).catch(err => {console.error(err);process.exitCode=1});
"""
    result = json.loads(subprocess.check_output(
        ["node", "-e", source, role], cwd=ROOT, text=True))
    assert result["status"] == 200, f"server render failed for {role}"
    return result


def open_settings(page, width):
    if width < 960:
        page.locator("#ms-open").click()
    page.locator("#atab-pay").click()


def owner_navigation(page, calls, width):
    open_settings(page, width)
    tabs = page.get_by_role("tablist").get_by_role("tab")
    expect(tabs).to_have_text(TABS)
    expect(page.locator("#payment-status")).to_have_text("Вимкнено")
    expect(page.locator("#payment-form [value=sandbox]")).to_be_disabled()
    assert page.locator("#payment-form [value=live]").count() == 0
    assert calls == [("GET", "payment")], calls

    def selection(index):
        for i, panel_id in enumerate(PANELS):
            tab = tabs.nth(i)
            expect(tab).to_have_attribute("aria-controls", panel_id)
            expect(tab).to_have_attribute("aria-selected", str(i == index).lower())
            panel = page.locator("#" + panel_id)
            assert panel.get_attribute("aria-labelledby") == tab.get_attribute("id")
            if i == index:
                expect(panel).to_be_visible()
            else:
                expect(panel).to_be_hidden()

    selection(0)
    tabs.nth(0).focus()
    page.keyboard.press("Tab")
    assert page.locator("#settings-payment").evaluate(
        "panel => panel.contains(document.activeElement)")
    page.keyboard.press("Shift+Tab")
    expect(tabs.nth(0)).to_be_focused()
    page.keyboard.press("ArrowLeft")
    expect(tabs.nth(5)).to_be_focused()
    page.keyboard.press("ArrowRight")
    expect(tabs.nth(0)).to_be_focused()
    page.keyboard.press("End")
    expect(tabs.nth(5)).to_be_focused()
    page.keyboard.press("Home")
    expect(tabs.nth(0)).to_be_focused()
    page.keyboard.press("ArrowRight")
    expect(tabs.nth(1)).to_be_focused()
    page.keyboard.press("Tab")
    assert page.locator("#settings-payment").evaluate(
        "panel => panel.contains(document.activeElement)")
    page.keyboard.press("Shift+Tab")
    expect(tabs.nth(0)).to_be_focused()
    draft = page.locator("#payment-secret-input-rozetkapay")
    draft.fill("fixture-unsaved")
    tabs.nth(0).focus()
    page.keyboard.press("ArrowRight")
    expect(tabs.nth(1)).to_be_focused()
    expect(draft).to_have_value("fixture-unsaved")
    selection(0)
    assert calls == [("GET", "payment")], calls

    page.keyboard.press("Enter")
    selection(1)
    expect(draft).to_have_value("")
    expect(page.locator("#carrier-options [name=pickup]")).to_be_checked()
    assert calls == [("GET", "payment"), ("GET", "delivery")], calls
    page.keyboard.press("ArrowRight")
    page.keyboard.press("Space")
    selection(2)
    expect(page.locator("#ai-status-badge")).to_be_visible()
    expect(page.locator("#api-openai-key")).to_have_count(0)
    assert calls == [("GET", "payment"), ("GET", "delivery")], calls
    tabs.nth(3).click()
    selection(3)
    expect(page.locator("#promo-fields")).to_be_enabled()
    assert calls[-1] == ("GET", "promo"), calls
    tabs.nth(4).click()
    selection(4)
    expect(page.locator("#feed-download")).to_be_visible()
    tabs.nth(5).click()
    selection(5)
    expect(page.locator("#pay-logo-preview")).to_be_visible()
    assert calls == [("GET", "payment"), ("GET", "delivery"), ("GET", "promo")], calls
    assert page.locator("#apanel-pay .menu [tabindex='0']").count() == 1
    for tab in tabs.all():
        box = tab.bounding_box()
        assert 0 <= box["x"] and box["x"] + box["width"] <= width + 1, box
    assert page.evaluate("document.documentElement.scrollWidth<=innerWidth")


def run(browser, width, role, rendered):
    page = browser.new_page(viewport={"width": width, "height": 880})
    page.set_default_timeout(3000)
    errors, calls = [], []
    page.on("pageerror", lambda error: errors.append(str(error)))

    def route(interception):
        request = interception.request
        url = urlparse(request.url)
        if url.hostname != "medar.test":
            return interception.abort()
        if url.path == "/admin.html":
            return interception.fulfill(status=rendered["status"],
                                        headers=rendered["headers"], body=rendered["body"])
        if url.path == "/api/medar-settings":
            section = parse_qs(url.query).get("section", ["delivery"])[0]
            calls.append((request.method, section))
            records = {
                "payment": {"mode": "off", "revision": 1,
                            "readiness": {"live": "disabled", "sandbox": "not_configured", "missing": ["test_key"]},
                            "credentials": {"rozetkapay": {"source": "none", "configured": False, "revision": 1}}},
                "delivery": {"revision": 1, "delivery": {"pickup": True, "novaposhta": False, "ukrposhta": False}},
                "promo": {"revision": 1, "enabled": False, "code": "", "percent": 10},
            }
            return interception.fulfill(status=200 if request.method == "GET" else 405,
                                        json=records.get(section, {}))
        if url.path == "/api/medar-ai":
            return interception.fulfill(json={"gemini": False, "openai": True})
        if url.path.startswith("/api/"):
            return interception.fulfill(status=503, json={"error": "unavailable"})
        path = (ROOT / url.path.lstrip("/")).resolve()
        if not path.is_relative_to(ROOT) or not path.is_file():
            return interception.fulfill(status=404, body="")
        return interception.fulfill(body=path.read_bytes(),
                                    content_type=mimetypes.guess_type(path.name)[0] or "application/octet-stream")

    try:
        page.route("**/*", route)
        page.goto(ORIGIN + "/admin.html")
        if role == "owner":
            owner_navigation(page, calls, width)
        elif role == "seller":
            if width < 960:
                page.locator("#ms-open").click()
            expect(page.locator("#atab-pay")).to_be_hidden()
            expect(page.locator("#apanel-pay")).to_be_hidden()
            assert calls == []
        else:
            expect(page.locator("#apanel-pay")).to_have_count(0)
            assert calls == []
        assert not errors, errors
        print(f"PASS {width} {role}", flush=True)
    finally:
        page.close()


if __name__ == "__main__":
    fixtures = {role: rendered_admin(role) for role in ("owner", "seller", "guest")}
    with sync_playwright() as runtime:
        browser = runtime.chromium.launch(executable_path=os.getenv("CHROMIUM_PATH"),
                                          args=["--no-sandbox", "--disable-dev-shm-usage"])
        try:
            for width in (320, 390, 1440):
                for role, fixture in fixtures.items():
                    run(browser, width, role, fixture)
        finally:
            browser.close()
