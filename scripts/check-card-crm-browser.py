"""Run after scripts/build-public.sh. Real protected-panel markup and UI; synthetic
staff data, HTTP contract fixtures, no external traffic, no card or payment writes."""
import mimetypes
import os
import runpy
from pathlib import Path
from urllib.parse import parse_qs, urlsplit
from playwright.sync_api import expect, sync_playwright

BASE = runpy.run_path(str(Path(__file__).with_name('check-unified-orders-browser.py')))
PUBLIC, ORIGIN = BASE['PUBLIC'], BASE['ORIGIN']

def card(i, state, review=False):
    return dict(id=f'{i:032x}', mode='sandbox', carrier='pickup', state=state,
                reviewRequired=review, totalMinor=12500+i, createdAt=f'2026-12-18T10:{10+i:02}:00.000Z',
                lines=[dict(name='QA мед '+str(i), quantity=1, unitPriceMinor=12500+i)])

def exercise(browser,width,role):
    ctx = browser.new_context(viewport=dict(width=width,height=920), service_workers='block')
    page=ctx.new_page();page.set_default_timeout(6000)
    errors=[];writes=[];pages={'card-orders':[],'orders':[]}
    status={'card-orders':200,'orders':200}
    first=[card(1,'pending'),card(2,'paid'),card(3,'expired'),card(4,'paid',True)]
    more=[card(5,'failed'),card(6,'reversed'),card(7,'creating')]
    pickup=BASE['pickup'](BASE['UID'],'M-901','10')
    def route(r):
        u=urlsplit(r.request.url);query=parse_qs(u.query);action=query.get('action',[''])[0]
        if u.netloc!='medar.test':return r.abort()
        if u.path=='/admin.html':return r.fulfill(body=BASE['panel'](role),content_type='text/html')
        if u.path.startswith('/api/'):
            if r.request.method!='GET':writes.append((action,r.request.method))
            if action=='order-metrics':return r.fulfill(json=dict(day='2026-12-18',mode='sandbox',orderCount=12,pickupCount=5,cardCount=7,deliveryCount=0,realRevenueMinor=None))
            if action in pages:
                before=query.get('before',[None])[0];pages[action].append(before)
                if status[action]!=200:return r.fulfill(status=status[action],json={'error':'unavailable'})
                if action=='card-orders':
                    return r.fulfill(json={'orders':more if before else first,'nextBefore':None if before else first[-1]['id']})
                return r.fulfill(json={'orders':[pickup],'nextBefore':None})
            return r.fulfill(json={})
        f=(PUBLIC/u.path.lstrip('/')).resolve()
        if not f.is_relative_to(PUBLIC) or not f.is_file():return r.fulfill(status=404,body='')
        return r.fulfill(body=f.read_bytes(),content_type=mimetypes.guess_type(str(f))[0] or 'application/octet-stream')
    ctx.route('**/*',route);page.on('pageerror',lambda e:errors.append(str(e)))
    try:
        page.goto(ORIGIN+'/admin.html')
        page.evaluate("""() => {store.orders=[{id:'QA-1',date:'Щойно',ch:'Каса Одеса',total:80,paySt:'Оплачено в магазині',items:[]}];
          store.logs=[];persist();renderAdmin()}""")
        if page.locator('#ms-open').is_visible():page.locator('#ms-open').click()
        page.locator('#atab-ord').click()
        panel=page.locator('#crm-pickups');cards=panel.locator('article[data-source=card]')
        pickups=panel.locator('article[data-source=pickup]');local=panel.locator('article[data-source=local]')
        row=lambda i: panel.locator(f'article[data-source="card"][data-order-id="{i:032x}"]')
        detail=page.locator('#crm-order-dialog')
        expect(cards).to_have_count(4);expect(pickups).to_have_count(1);expect(local).to_have_count(1)
        expect(page.locator('#kpi-rev')).to_have_text('—');expect(page.locator('#kpi-ord')).to_have_text('12 зам.')
        def inspect(i,status,close=True):
            entry=row(i); ref=f'#MDR-C-{i:015d}'
            expect(entry.locator('strong').first).to_have_text(ref)
            expect(entry).not_to_contain_text(f'{i:032x}')
            entry.locator('[data-order-open]').click()
            expect(detail.locator('#crm-order-dialog-title')).to_have_text(ref)
            expect(detail).to_contain_text('QA мед '+str(i))
            expect(detail).not_to_contain_text(f'{i:032x}')
            expect(detail.locator('[data-action],[data-local-refund],a,input,form')).to_have_count(0)
            label=detail.get_by_text('Статус оплати',exact=True)
            expect(label).to_be_visible()
            assert label.evaluate("(el)=>el.nextElementSibling?.textContent.trim()")==status, (i,detail.inner_text())
            if close: detail.locator('#crm-order-close').click()
        for i,terms in enumerate(EXPECTED_FIRST,1): inspect(i,terms,close=i!=4)
        before_state=page.evaluate("JSON.stringify([store.products,store.orders,store.logs])")
        page.locator('#crm-more').click();expect(cards).to_have_count(7)
        assert pages['card-orders']==[None,first[-1]['id']] and pages['orders']==[None],pages
        expect(row(4).locator('[data-order-open]')).to_have_attribute('aria-expanded','true')
        detail.locator('#crm-order-close').click()
        for i,terms in zip([5,6,7],EXPECTED_MORE): inspect(i,terms)
        # One source's temporary failure must not hide unrelated cards or claim no orders.
        status['orders']=503;page.locator('#crm-refresh').click()
        expect(page.locator('#crm-feedback')).to_contain_text('Не вдалося');expect(cards).to_have_count(4);expect(local).to_have_count(1)
        status.update({'orders':200,'card-orders':503});page.locator('#crm-refresh').click()
        expect(page.locator('#crm-card-feedback')).to_contain_text('Не вдалося');expect(pickups).to_have_count(1);expect(local).to_have_count(1)
        status['card-orders']=200;page.locator('#crm-refresh').click();expect(cards).to_have_count(4)
        assert page.evaluate("JSON.stringify([store.products,store.orders,store.logs])")==before_state
        expect(page.locator('#kpi-rev')).to_have_text('—');expect(page.locator('#kpi-ord')).to_have_text('12 зам.')
        # The header intentionally bleeds into the canvas gutter; verify real
        # viewport and card bounds rather than the header's parent scrollWidth.
        metrics=panel.evaluate('''el=>{
          const viewport=innerWidth;
          return {viewport, document:document.documentElement.scrollWidth,
            overflow:[...el.querySelectorAll('.mo-order-card,.mo-card-title,.mo-card-info,.mo-inline:not([hidden])')]
              .filter(n=>n.getBoundingClientRect().width>0&&
                (n.scrollWidth>n.clientWidth+1||n.getBoundingClientRect().right>viewport+1||n.getBoundingClientRect().left<0))
              .map(n=>n.className)};
        }''')
        assert metrics['document']<=metrics['viewport']+1 and not metrics['overflow'],metrics
        status['card-orders']=403;status['orders']=200;page.locator('#crm-refresh').click()
        expect(cards).to_have_count(0);expect(pickups).to_have_count(0)
        assert not writes and not errors,(writes,errors)
        print('PASS',width,role,'7 status/review examples, read-only rows, independent pagination, partial errors and retry, authorization change, unchanged KPIs, viewport')
    finally:ctx.close()

EXPECTED_FIRST=['Очікує оплати','Оплачено','Термін дії рахунку минув','Перевірити']
EXPECTED_MORE=['Оплата не пройшла','Оплату скасовано','Очікує оплати']
if __name__=='__main__':
    with sync_playwright() as p:
        b=p.chromium.launch(executable_path=os.environ.get('CHROMIUM_PATH'),args=['--no-sandbox','--disable-dev-shm-usage'])
        try:
            for width,role in [(320,'owner'),(1440,'seller')]:exercise(b,width,role)
        finally:b.close()
