"""Compiled private panel, intercepted same-origin requests only; no database/payment/receipt writes."""
import os, json, mimetypes, subprocess
from pathlib import Path
from urllib.parse import urlsplit,parse_qs
from playwright.sync_api import sync_playwright,expect
ROOT=Path(__file__).resolve().parents[1]
BASE='https://medar.invalid'
RENDER="""let s=require('fs').readFileSync('.github/medar-private/panel.html','utf8');for(const [m,x] of [['medar-admin-metrics-panel',[true]],['medar-ai-panel',[]],['medar-admin-catalog-panel',[]],['medar-admin-orders-panel',[process.argv[2]==='on',true]],['medar-admin-contact-panel',[true]]])s=require('./server/'+m)(s,...x);console.log(s.replace('__MEDAR_SERVER_ROLE__',process.argv[1]).replace('__MEDAR_COMMENTS_ENABLED__','false'));"""
def product(id,name,price,avail,unit='piece'):return {'productId':id,'name':name,'unitPriceMinor':price,'revision':7,'availableUnits':avail,'variantIndex':0,'salesUnit':unit}
def test(browser,width,role):
    html=subprocess.check_output(['node','-e',RENDER,role,'on' if role=='owner' else 'off'],cwd=ROOT)
    ctx=browser.new_context(viewport={'width':width,'height':900},service_workers='block')
    data={'enabled':True,'status':200,'answer':'timeout','page':1};posts=[];reads=[];errors=[];receipts={};no=0;scope='u'*43;staff=[scope]
    products=[product('prom-1','Мед <малина>',12345,2),product('prom-2','Трави',1200,1,'100g'),product('prom-3','Пилок',5500,0,'kilogram'),product('prom-4','Мед',90,None)]
    def mock(route):
        req=route.request;url=urlsplit(req.url)
        if url.netloc!='medar.invalid':return route.abort()
        path=url.path;act=parse_qs(url.query).get('action',[None])[0]
        if path=='/admin.html':return route.fulfill(content_type='text/html',body=html)
        if path=='/api/medar-cod' and act=='pos-status':
            reads.append(act);return route.fulfill(status=data['status'],json={'enabled':data['enabled'],'available':data['enabled'],'scope':staff[0]})
        if path=='/api/medar-cod' and act=='pos-items':
            reads.append(act);after=parse_qs(url.query).get('before',[None])[0]
            return route.fulfill(json={'items':products if after is None else [product('prom-5','Наступний',1,1)],'nextBefore':'prom-4' if after is None else None})
        if path=='/api/medar-cod' and act=='orders':return route.fulfill(json={'orders':[],'nextBefore':None})
        if path=='/api/medar-cod' and act=='card-orders':return route.fulfill(json={'orders':[],'nextBefore':None})
        if path=='/api/medar-cod' and act=='pos-orders':
            reads.append(act);code=data.get('posorderscode',200)
            if code!=200:return route.fulfill(status=code,json={'error':'unavailable'})
            before=parse_qs(url.query).get('before',[None])[0]
            rs=list(receipts.values())
            if rs and before:
                old={**rs[0],'id':'fa696f5c-d392-41e8-a35c-66942780a65a','sequence':18,'number':'POS-18'}
                return route.fulfill(json={'receipts':[old],'nextBefore':None})
            return route.fulfill(json={'receipts':rs,'nextBefore':rs[-1]['sequence'] if rs else None})
        if path=='/api/medar-cod' and act=='pos-create':
            if req.headers.get('x-medar-pos-scope')!=staff[0]:
                assert req.headers.get('x-medar-pos-scope') is not None
                data['mismatch']=True;return route.fulfill(status=409,json={'error':'staff_changed'})
            body=req.post_data_json;posts.append(body)
            if data['answer']=='timeout':return route.abort('timedout')
            if data['answer']=='stale':return route.fulfill(status=409,json={'error':'stock_changed'})
            receipt={'id':'ab32b987-de06-4898-818d-abcda6012ac1','sequence':19,'number':'POS-19','createdAt':'2026-12-19T10:00:00Z','paymentMethod':body['paymentMethod'],'paymentState':'manual_record','mode':'sandbox','totalMinor':body['expectedTotalMinor'],'lines':[dict(productId=l['productId'],variantIndex=0,unitPriceMinor=l['expectedUnitPriceMinor'],quantity=l['quantity'],salesUnit=l['salesUnit'],name=next(i['name'] for i in products if i['productId']==l['productId']),revision=7) for l in body['items']]}
            if data['answer']=='wrong':receipt['totalMinor']+=1
            replay=data['answer']=='replay';
            if replay or data['answer']=='success':receipts[receipt['id']]=receipt
            return route.fulfill(status=200 if replay else 201,json={'created':not replay,'receipt':receipt})
        if path.startswith('/api/'):return route.fulfill(json={'products':[],'categories':[],'adjustments':[],'orders':[]})
        f=(ROOT/path.lstrip('/')).resolve()
        if f.is_relative_to(ROOT) and f.is_file():return route.fulfill(body=f.read_bytes(),content_type=mimetypes.guess_type(str(f))[0] or 'application/octet-stream')
        return route.fulfill(status=404)
    ctx.route('**/*',mock);p=ctx.new_page();p.on('pageerror',lambda er:errors.append(str(er)));p.goto(BASE+'/admin.html');p.evaluate("switchAdminTab('pos')")
    grid=p.locator('#pos-full-grid');dock=p.locator('#pos-dock-list');lines=p.locator('#pos-full-list');send=p.locator('#apanel-pos [data-shared-pos-submit]');clr=p.locator('#apanel-pos [data-shared-pos-clear]');refresh=p.locator('#apanel-pos [data-shared-pos-refresh]')
    def btn(sku):return grid.locator('[data-pos-sku="'+sku+'"]')
    def sees(t):expect(lines).to_contain_text(t)
    try:
        expect(grid.locator('button')).to_have_count(4);expect(send).to_be_disabled();assert not posts;no+=1
        expect(btn('prom-3')).to_be_disabled();expect(btn('prom-4')).to_be_disabled();no+=1
        selected='prom-1';expect(btn(selected)).to_contain_text('Мед <малина>');expect(btn(selected)).to_contain_text('123,45');no+=1
        btn(selected).focus();btn(selected).press('Enter');assert p.evaluate("document.activeElement.dataset.posSku==='prom-1'");btn(selected).press('Enter');assert p.evaluate("document.activeElement.dataset.posSku==='prom-2'");no+=1;expect(btn(selected)).to_be_disabled();expect(dock).to_contain_text('× 2 шт.');no+=1
        btn('prom-2').click();expect(lines).to_contain_text('× 1 100 г');no+=1
        p.locator('#apanel-pos [data-pos-pay=cash]').click();expect(p.locator('#apanel-pos [data-pos-pay=cash]')).to_have_attribute('aria-pressed','true');no+=1
        expect(p.locator('#pos-full-sum')).to_have_text('258,9 ₴');no+=1
        # No provider path and no mutation before deliberate submit. Ambiguous failure must preserve keys and inputs.
        send.click();sees('Спробуйте ще раз.');assert len(posts)==1;body=posts[0];assert body['paymentMethod']=='cash' and body['expectedTotalMinor']==25890 and body['items'][1]['productId']=='prom-2';no+=1
        expect(clr).to_be_disabled();expect(btn('prom-2')).to_be_disabled();assert p.evaluate("Object.keys(sessionStorage).some(k=>k.startsWith('medar-pos-pending-v1:'))");no+=1
        # Same-role store switch in this tab cannot see or unknowingly replay the other identity's pending cart.
        staff[0]='w'*43;send.click();expect(btn(selected)).to_be_enabled();expect(send).to_be_disabled()
        assert data['mismatch'] is True and len(posts)==1 and p.evaluate("Object.keys(sessionStorage).some(k=>k.endsWith('u'.repeat(43)))");no+=1
        staff[0]=scope;p.reload();p.evaluate("switchAdminTab('pos')");expect(send).to_have_text('Спробувати ще раз');no+=1
        data['answer']='wrong';send.click();sees('Спробуйте ще раз.');assert posts[-1]==body;no+=1
        data['answer']='replay';send.click();sees('POS-19');assert posts[-1]==body and len(posts)==3;assert not p.evaluate("Object.keys(sessionStorage).some(k=>k.startsWith('medar-pos-pending-v1:'))");no+=1
        expect(btn(selected)).to_be_enabled();p.locator('#pos-more').click();expect(btn('prom-5')).to_be_visible();no+=1
        # On cash/card switching fresh sale gets new UUID; server stock failure is never a success.
        data['answer']='stale';btn(selected).click();p.locator('#apanel-pos [data-pos-pay=card]').click();send.click();expect(send).to_be_disabled();assert posts[-1]['requestId']!=body['requestId'] and posts[-1]['paymentMethod']=='card';expect(lines).not_to_contain_text('POS-19');no+=1
        # A fresh create records existing sandbox cash/card, never charges nor writes local store.
        data['answer']='success';btn(selected).click();send.click();sees('POS-19');assert len(posts)==5;no+=1
        # Disabled and unauthorized should never fallback to local inventory or allow checkout.
        products[1]['unitPriceMinor']=1000001;refresh.click();expect(btn('prom-2')).to_be_disabled();no+=1
        data['enabled']=False;refresh.click();expect(grid.locator('button')).to_have_count(0);expect(send).to_be_disabled();no+=1
        data['enabled']=True;data['status']=403;refresh.click();expect(send).to_be_disabled();assert len(posts)==5;no+=1
        assert p.evaluate("!store.orders.some(o=>o.id==='POS-19')");assert not errors,errors;no+=1
        # A historical local receipt can legitimately have the same displayed number.
        # Enter through one existing page and refresh repeatedly; source IDs must remain isolated.
        p.evaluate("""()=>{store.orders=[{id:'POS-19',date:'2026-12-19',ch:'Каса Одеса',paySt:'Оплачено в магазині',cust:'',delivery:'Бутік Одеса',summary:'Local',total:12}];switchAdminTab('ord')}""")
        common=p.locator('#admin-ord-body [data-source="shared-pos"]');historic=p.locator('#admin-ord-body [data-source=local]')
        expect(common).to_have_count(1);expect(historic).to_have_count(1);expect(common).to_contain_text('POS-19');no+=1
        expect(common).not_to_contain_text('Тестовий режим');expect(common).not_to_contain_text('Оплачено');expect(historic).not_to_contain_text('Тестовий режим');no+=1
        expect(common).to_contain_text('Серверний чек');expect(common).to_contain_text('Оплату записано вручну');expect(common).not_to_contain_text('Чек із цієї каси')
        expect(historic).to_contain_text('Чек із цієї каси');expect(historic).not_to_contain_text('Оплату записано вручну');no+=1
        common.locator('button').click();detail=p.locator('#crm-order-detail');expect(detail).to_contain_text('123,45');expect(p.locator('#crm-order-dialog-title')).to_have_text('#POS-19');expect(detail).to_contain_text('#POS-19');expect(detail).not_to_contain_text('ab32b987-de06-4898-818d-abcda6012ac1')
        expect(detail).to_contain_text('Оплату записано вручну');expect(detail).not_to_contain_text('Телефон');expect(detail.locator('[data-action],[data-local-refund]')).to_have_count(0);p.locator('#crm-order-close').click();no+=1
        p.locator('#crm-more').click();expect(common).to_have_count(2);expect(common.last).to_contain_text('POS-18');no+=1
        p.locator('#crm-refresh').click();expect(common).to_have_count(1);expect(historic).to_have_count(1);no+=1
        p.evaluate("window.dispatchEvent(new Event('medar:pos-created'))");expect(common).to_have_count(1);no+=1
        data['posorderscode']=503;p.locator('#crm-refresh').click();expect(p.locator('#crm-pos-feedback')).to_contain_text('Каса · Одеса');expect(common).to_have_count(0);expect(historic).to_have_count(1);no+=1
        data['posorderscode']=200;p.locator('#crm-refresh').click();expect(common).to_have_count(1);expect(p.locator('#crm-pos-feedback')).to_be_empty();no+=1
        assert not errors,errors;no+=1
    finally:ctx.close()
    return no
if __name__=='__main__':
    with sync_playwright() as p:
        b=p.chromium.launch(executable_path=os.getenv('CHROMIUM_PATH'),args=['--no-sandbox','--disable-dev-shm-usage'])
        try:print(sum(test(b,w,r) for w in (320,390,1440) for r in ('owner','seller')),'compiled POS UI checks passed')
        finally:b.close()
