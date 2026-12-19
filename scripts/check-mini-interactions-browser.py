"""Isolated synthetic UI checks for mini-card runtime (no external traffic)."""
import json
import os
from pathlib import Path
from runpy import run_path

from playwright.sync_api import expect, sync_playwright

base = run_path(str(Path(__file__).with_name('check-mini-card-browser.py')))
ORIGIN = base['ORIGIN']
LEGACY_ID = 'local-variant-product'
state = {'products': [{
    'id': LEGACY_ID, 'cat': 'honey', 'catName': 'Мед', 'name': 'Мед із різним фасуванням',
    'ch': {'site': True}, 'variants': [
        {'label': '250 г', 'price': 120, 'stock': 2},
        {'label': '500 г', 'price': 211, 'stock': 1},
        {'label': '750 г', 'price': 310, 'stock': 0}
    ]
}], 'cart': []}


def check(browser, width):
    ctx = browser.new_context(viewport={'width': width, 'height': 850})
    requests = []
    def route(r):
        if r.request.url.startswith(ORIGIN + '/api/'):
            requests.append((r.request.method, r.request.url))
        return base['route'](r)
    ctx.route('**/*', route)
    seed = json.dumps(json.dumps(state, ensure_ascii=False))
    ctx.add_init_script(f"""if (!localStorage.getItem('medar_platform_state_v5')) {{
      localStorage.setItem('medar_platform_state_v5', {seed});
    }}""")
    page = ctx.new_page()
    errors = []
    page.on('pageerror', lambda e: errors.append(str(e)))
    try:
        page.goto(ORIGIN + '/#/catalog')
        card = page.locator(f'#catalog-grid [data-mini-id="{LEGACY_ID}"]')
        expect(card).to_be_visible()
        def action(name):
            return card.locator(f'[data-mini-action="{name}"]')
        def variant(index):
            return action('variant').filter(has_text=['250 г','500 г','750 г'][index])
        href = page.evaluate('location.hash')
        variant(1).focus()
        variant(1).press('Enter')
        expect(variant(1)).to_be_focused()
        expect(variant(1)).to_have_attribute('aria-pressed','true')
        expect(card.locator('.mc-prices strong')).to_have_text('211 ₴')
        expect(action('add')).to_be_enabled()
        assert page.evaluate('location.hash') == href
        action('add').focus()
        action('add').press('Enter')
        expect(page.locator('#nav-cart-count')).to_have_text('1')
        expect(action('inc')).to_be_disabled()
        expect(action('dec')).to_be_focused()
        variant(0).press('Enter')
        expect(action('add')).to_be_enabled()
        action('add').press('Enter')
        expect(page.locator('#nav-cart-count')).to_have_text('2')
        variant(2).press('Enter')
        expect(action('add')).to_be_disabled()
        expect(page.locator('#nav-cart-count')).to_have_text('2')
        variant(1).press('Enter')
        action('dec').press('Enter')
        expect(action('add')).to_be_focused()
        expect(page.locator('#nav-cart-count')).to_have_text('1')

        before = list(requests)
        action('quick').focus()
        action('quick').press('Enter')
        dialog = page.get_by_role('dialog')
        expect(dialog).to_have_accessible_name('Мед із різним фасуванням')
        expect(dialog.get_by_role('button', name='Закрити', exact=True)).to_be_focused()
        page.keyboard.press('Shift+Tab')
        expect(dialog.get_by_role('button', name='Додати', exact=True)).to_be_focused()
        expect(dialog.get_by_role('link')).to_have_attribute('href',f'#/product/{LEGACY_ID}?variant=1')
        page.keyboard.press('Tab')
        expect(dialog.get_by_role('button', name='Закрити', exact=True)).to_be_focused()
        selected = dialog.locator('[data-qv="1"]')
        selected.focus()
        selected.press('Enter')
        expect(selected).to_be_focused()
        page.keyboard.press('Escape')
        expect(dialog).to_have_count(0)
        expect(action('quick')).to_be_focused()
        assert not set(requests[len(before):]).difference(before)
        assert page.evaluate('location.hash') == href

        action('favorite').click()
        expect(action('favorite')).to_have_attribute('aria-pressed','true')
        assert json.loads(page.evaluate("localStorage.getItem('medar_mini_favorites_v1')")) == [LEGACY_ID]
        other = ctx.new_page()
        other.goto(ORIGIN + '/#/catalog')
        second = other.locator(f'#catalog-grid [data-mini-id="{LEGACY_ID}"] [data-mini-action=favorite]')
        expect(second).to_have_attribute('aria-pressed','true')
        second.click()
        expect(action('favorite')).to_have_attribute('aria-pressed','false')
        other.close()

        action('quick').click()
        expect(dialog).to_be_visible()
        page.evaluate("window.dispatchEvent(new HashChangeEvent('hashchange'))")
        expect(dialog).to_have_count(0)
        assert not errors,errors
        print(f'PASS {width}px: independent SKU quantities, out-of-stock gate, focus, quick view route/trap, favorites cross-tab')
    finally:
        ctx.close()


if __name__ == '__main__':
    with sync_playwright() as pw:
        b = pw.chromium.launch(executable_path=os.environ.get('CHROMIUM_PATH') or None, args=['--no-sandbox'])
        for w in (320, 1440):
            check(b,w)
        b.close()
