"""Protected Medar Orders→POS shortcut; synthetic browser fixtures, no live service."""
import mimetypes
import os
import runpy
from pathlib import Path
from urllib.parse import parse_qs,urlsplit
from playwright.sync_api import sync_playwright,expect

BASE=runpy.run_path(str(Path(__file__).with_name('check-unified-orders-browser.py')))
PUBLIC,ORIGIN=BASE['PUBLIC'],BASE['ORIGIN']
SCOPE='a'*43
def exercise(browser,width,role):
    ctx=browser.new_context(viewport={'width':width,'height':850},service_workers='block')
    page=ctx.new_page();page.set_default_timeout(6000);errors=[];writes=[];seen=[];ready=True
    page.on('pageerror',lambda e:errors.append(str(e)))
    def serve(r):
        req=r.request;u=urlsplit(req.url);action=parse_qs(u.query).get('action',[''])[0]
        if u.netloc!='medar.test':return r.abort()
        if u.path=='/admin.html':return r.fulfill(content_type='text/html',body=BASE['panel'](role,shared_pos=True))
        if u.path.startswith('/api/'):
            seen.append(action)
            if req.method!='GET':
                writes.append(action);return r.fulfill(status=405,json={})
            if action=='pos-status':return r.fulfill(json={'scope':SCOPE,'enabled':True,'available':ready})
            if action=='pos-items':
                return r.fulfill(json={'items':[{'productId':'prom-1','variantIndex':0,'salesUnit':'piece','name':'QA Мед','revision':1,'unitPriceMinor':2000,'availableUnits':2}],'nextBefore':None})
            if action=='pos-orders':return r.fulfill(json={'receipts':[],'nextBefore':None})
            if action in ('orders','card-orders'):return r.fulfill(json={'orders':[],'nextBefore':None})
            return r.fulfill(json={})
        p=(PUBLIC/u.path.lstrip('/')).resolve()
        if not p.is_relative_to(PUBLIC) or not p.is_file():return r.fulfill(status=404)
        return r.fulfill(body=p.read_bytes(),content_type=mimetypes.guess_type(str(p))[0] or 'application/octet-stream')
    ctx.route('**/*',serve)
    def navigate(label):
        if page.locator('#ms-open').is_visible():page.locator('#ms-open').click()
        if label=='Каса · Одеса':page.locator('#atab-pos').click()
        else:page.locator('.ms-nav').get_by_role('button',name=label,exact=True).click()
    try:
        page.goto(ORIGIN+'/admin.html#orders')
        link=page.get_by_role('link',name='Новий чек',exact=True)
        expect(link).to_be_visible()
        link.focus();link.press('Enter')
        expect(page).to_have_url(ORIGIN+'/admin.html#pos')
        expect(page.locator('#pos-full-title')).to_be_focused()
        product=page.locator('#pos-full-grid [data-pos-sku=prom-1]')
        expect(product).to_be_enabled()
        expect(page.locator('#pos-full-sum')).to_have_text('0 ₴')
        assert not writes
        product.click();expect(page.locator('#pos-full-sum')).to_have_text('20 ₴')
        navigate('Замовлення')
        page.wait_for_load_state('networkidle')
        expect(page.locator('#crm-new-receipt')).to_be_hidden()
        navigate('Каса · Одеса')
        expect(page.locator('#pos-full-sum')).to_have_text('20 ₴')
        page.locator('#apanel-pos [data-shared-pos-clear]').click()
        pending_key='medar-pos-pending-v1:'+SCOPE
        page.evaluate("(k)=>sessionStorage.setItem(k,'unfinished')",pending_key)
        navigate('Замовлення')
        page.wait_for_load_state('networkidle')
        expect(page.locator('#crm-new-receipt')).to_be_hidden()
        assert page.evaluate("(k)=>sessionStorage.getItem(k)",pending_key)=='unfinished'
        page.evaluate("(k)=>sessionStorage.removeItem(k)",pending_key)
        navigate('Каса · Одеса');navigate('Замовлення');expect(link).to_be_visible()
        ready=False;link.click()
        expect(page.locator('#crm-new-receipt')).to_be_hidden()
        expect(page).to_have_url(ORIGIN+'/admin.html#orders')
        ready=True
        navigate('Каса · Одеса');navigate('Замовлення');expect(link).to_be_visible()
        page.evaluate("window.dispatchEvent(new Event('medar:staff-access-denied'))")
        expect(page.locator('#crm-new-receipt')).to_be_hidden()
        navigate('Каса · Одеса');navigate('Замовлення')
        expect(page.locator('#crm-new-receipt')).to_be_hidden()
        assert not writes and seen.count('pos-status')>=5 and not errors,(writes,seen,errors)
        print('PASS',width,role,'verified register navigation, focus, live recheck, preserved cart & pending retry, zero writes')
    finally:ctx.close()

if __name__=='__main__':
    with sync_playwright() as p:
        b=p.chromium.launch(executable_path=os.getenv('CHROMIUM_PATH'),args=['--no-sandbox','--disable-dev-shm-usage'])
        try:
            for width,role in ((320,'owner'),(390,'seller'),(1440,'owner'),(1440,'seller')):exercise(b,width,role)
        finally:b.close()
