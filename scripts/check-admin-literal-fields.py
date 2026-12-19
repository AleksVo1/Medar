"""Check local catalogue/POS rendering with normal names containing punctuation. No live data or network."""
import json
import mimetypes
import os
import subprocess
from pathlib import Path
from urllib.parse import urlsplit

from playwright.sync_api import expect, sync_playwright

ROOT = Path(__file__).resolve().parents[1]
SKU = "B'12 & 3"
NAME = 'Мед "Акація" & <Липа>'
ITEM_ID = "jar'2"
BASE = 'https://medar.invalid'
ORDER_NAME = "Гість <Олена>"
VARIANT = '300 мл &amp; <Скло>'
STORE = {
    "products": [{"id": ITEM_ID, "sku": SKU, "name": NAME, "cat": "honey",
                  "img": "./assets/prod_acacia.webp", "ch": {"site": True},
                  "variants": [{"label": VARIANT, "stock": 3, "price": 10, "cost": 6}]}],
    "logs": [{"sku": SKU, "d": "+1", "r": 'Надходження <Скло>', "t": "16:00", "a": ORDER_NAME}],
    "orders": [{"id": "ORD<1>", "cust": ORDER_NAME, "summary": NAME, "total": 10,
                "paySt": "Прийнято", "date": "Сьогодні", "ch": "Каса", "delivery": "Самовивіз"}]
}
RENDER = """
const fs=require('node:fs');
let h=fs.readFileSync('.github/medar-private/panel.html','utf8');
h=require('./server/medar-ai-panel')(h);
h=require('./server/medar-admin-catalog-panel')(h);
h=require('./server/medar-admin-orders-panel')(h,process.argv[2]==='on');
h=require('./server/medar-admin-metrics-panel')(h,false);
process.stdout.write(h.replace('__MEDAR_SERVER_ROLE__',process.argv[1]).replace('__MEDAR_COMMENTS_ENABLED__','false'));
"""

def check(browser, width, role, crm):
    html = subprocess.check_output(['node', '-e', RENDER, role, crm], cwd=ROOT)
    ctx = browser.new_context(viewport={"width": width, "height": 900}, service_workers="block")
    def serve(route):
        url = urlsplit(route.request.url)
        if url.netloc != 'medar.invalid':
            return route.abort()
        if url.path == '/admin.html':
            return route.fulfill(body=html, content_type='text/html; charset=utf-8')
        if url.path.startswith('/api/'):
            return route.fulfill(json={'products': [], 'categories': [], 'adjustments': [], 'orders': []})
        path = (ROOT / url.path.lstrip('/')).resolve()
        if not path.is_relative_to(ROOT) or not path.is_file():
            return route.fulfill(status=404, body='')
        return route.fulfill(body=path.read_bytes(), content_type=mimetypes.guess_type(str(path))[0] or 'application/octet-stream')
    ctx.route('**/*', serve)
    ctx.add_init_script("localStorage.setItem('medar_platform_state_v5', " + json.dumps(json.dumps(STORE)) + ")")
    try:
        page=ctx.new_page()
        errors=[]
        page.on('pageerror', lambda error: errors.append(str(error)))
        page.goto(BASE+'/admin.html')
        row=page.locator('#admin-inv-body tr').first
        expect(row).to_contain_text(NAME)
        expect(row).to_contain_text(SKU)
        expect(row).to_contain_text(VARIANT)
        expect(row.locator('img')).to_have_attribute('src', './assets/prod_acacia.webp')
        if role=='owner':
            row.get_by_title('Редагувати товар і фото').evaluate('(e)=>e.click()')
            expect(page.locator('#ep-name')).to_have_value(NAME)
            expect(page.locator('#ep-variants-list input').first).to_have_value(VARIANT)
            page.locator('#ep-cat-menu button[data-ep-cat-opt=nuts]').evaluate('(e)=>e.click()')
            expect(page.locator('#ep-cat')).to_have_value('nuts')
            page.evaluate('closeEditProductModal()')
        row.get_by_title('Прихід +10 шт').evaluate('(e)=>e.click()')
        assert page.evaluate('getStock(store.products[0],0)') == 13
        # Local inventory is not eligible for shared POS. The explicit shared POS
        # fixture tests literal registered SKU names and both dock cart lists.
        expect(page.locator('#pos-quick-dock button')).to_have_count(0)
        expect(page.locator('#pos-full-grid button')).to_have_count(0)
        expect(page.locator('#admin-log-body')).to_contain_text('Надходження <Скло>')
        if crm=='off':
            expect(page.locator('#admin-ord-body')).to_be_empty()
            page.evaluate("switchAdminTab('ord')")
            expect(page.locator('#admin-ord-body')).to_contain_text(ORDER_NAME)
            expect(page.locator('#admin-ord-body')).not_to_contain_text('ORD<1>')
            expect(page.locator('#admin-ord-body td strong').first).to_have_text('—')
        else:
            assert page.locator('#crm-order-tools').count() == 1
        page.locator('#np-img-url').evaluate("(e)=>{e.value='Немає фото';e.dispatchEvent(new Event('input'))}")
        expect(page.locator('#np-img-preview')).to_have_attribute('src','./assets/prod_acacia.webp')
        assert not errors,errors
        print(f'PASS {width}px, {role}, CRM {crm}: literal product/receipt text, editor, POS and image fallback')
    finally:
        ctx.close()

if __name__=='__main__':
    with sync_playwright() as pw:
        browser=pw.chromium.launch(executable_path=os.getenv('CHROMIUM_PATH'),args=['--no-sandbox','--disable-dev-shm-usage'])
        try:
            for width in (320,1440):
                for role in ('owner','seller'):
                    for crm in ('on','off'):
                        check(browser,width,role,crm)
        finally:
            browser.close()
