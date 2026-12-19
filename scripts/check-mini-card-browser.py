"""Offline regression for bestseller links and mini-card actions on the built storefront."""
import mimetypes
import os
from pathlib import Path
from urllib.parse import urlsplit
from playwright.sync_api import expect, sync_playwright

ROOT = Path(__file__).resolve().parents[1] / '.medar-output'
ORIGIN = 'https://medar.test'
DATA = {'categories': [{'id': '1', 'name': 'Мед'}], 'products': [
    dict(id=f'prom-{n}', sku=f's{n}', name=f'Мед {n}', categoryId='1',
         priceMinor=510000, salesUnit='piece', availableUnits=(0 if n == 3 else 5),
         inStock=(n != 3), imageUrls=[]) for n in range(1, 5)]}


def route(req):
    u = urlsplit(req.request.url)
    if u.netloc != 'medar.test':
        return req.abort()
    if u.path.startswith('/api/'):
        return req.fulfill(json=DATA if u.path.endswith('/medar-prom-catalog') else {})
    path = (ROOT / (u.path.lstrip('/') or 'index.html')).resolve()
    if not path.is_relative_to(ROOT) or not path.is_file():
        return req.fulfill(status=404, body='')
    return req.fulfill(body=path.read_bytes(), content_type=mimetypes.guess_type(str(path))[0] or 'application/octet-stream')


def check(browser, width):
    ctx = browser.new_context(viewport={'width': width, 'height': 850})
    ctx.route('**/*', route)
    p = ctx.new_page()
    errors = []
    p.on('pageerror', lambda e: errors.append(str(e)))
    try:
        p.goto(ORIGIN + '/#/')
        home = p.locator('#home-bestsellers-grid')
        expect(home.locator('[data-prom-card]')).to_have_count(4)
        assert not p.get_by_role('link', name='Увесь каталог', exact=False).count()
        assert p.locator('a[href="#/catalog"]:visible').count() >= 1
        expect(p.get_by_role('button', name='Наступні товари').first).to_be_visible()
        for root in (home,):
            assert root.get_by_role('button', name='Додати', exact=True).count() == 4
        available = home.locator('article:has(a[href="#/product/prom-1"])').get_by_role('button', name='Додати', exact=True)
        assert available.evaluate('(b)=>b.clientWidth>=b.scrollWidth && b.offsetHeight>=44 && b.getBoundingClientRect().right<=b.closest("article").getBoundingClientRect().right+1')
        expect(home.locator('article:has(a[href="#/product/prom-3"])').get_by_role('button', name='Додати', exact=True)).to_be_disabled()
        available.focus()
        available.press('Enter')
        expect(p.locator('#nav-cart-count')).to_have_text('1')
        p.evaluate("location.hash = '#/catalog'")
        grid = p.locator('#catalog-grid')
        expect(grid.locator('[data-prom-card]')).to_have_count(4)
        btn = grid.locator('article:has(a[href="#/product/prom-2"])').get_by_role('button', name='Додати', exact=True)
        btn.click()
        expect(p.locator('#nav-cart-count')).to_have_text('2')
        grid.locator('a[href="#/product/prom-2"]').first.click()
        modal = p.get_by_role('dialog')
        expect(modal).to_be_visible()
        modal.get_by_role('link', name='Мед 2').click()
        expect(modal).to_have_count(0)
        rec = p.locator('#related-products-grid')
        expect(rec.get_by_role('button', name='Додати', exact=True).first).to_be_visible()
        assert rec.get_by_role('button', name='Додати', exact=True).count() == rec.locator('.medar-mini-add').count()
        p.evaluate("location.hash = '#/cart'")
        upsell = p.locator('#cart-upsell-rail')
        add = upsell.get_by_role('button', name='Додати', exact=True).first
        expect(add).to_be_visible()
        add.click()
        expect(p.locator('#nav-cart-count')).to_have_text('3')
        assert p.get_by_role('button', name='+', exact=True).count() >= 1  # cart quantity is not an add CTA
        assert not errors, errors
        print(f'PASS {width}px: count link removed, catalog navigation & rail controls retained, named actions, stock gate, 44px mobile pill, keyboard add, catalog add, detail recommendations, basket add, quantity controls.')
    finally:
        ctx.close()


if __name__ == '__main__':
    with sync_playwright() as pw:
        b = pw.chromium.launch(executable_path=os.environ.get('CHROMIUM_PATH') or None, args=['--no-sandbox'])
        for width in (320, 390, 1440):
            check(b, width)
        b.close()
