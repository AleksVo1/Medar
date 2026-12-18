"""Browser QA for the admin Orders screen. Uses synthetic local data and
intercepted traffic only. Build public assets before running this script."""
import os, mimetypes, subprocess
from pathlib import Path
from urllib.parse import urlsplit, parse_qs
from playwright.sync_api import sync_playwright, expect

REPO = Path(__file__).resolve().parents[1]
PUBLIC = REPO / '.medar-output'
ORIGIN = 'https://medar.test'
UID = '11111111-2222-4333-8444-555555555555'
OTHER = 'aaaaaaaa-2222-4333-8444-555555555555'
def panel(role):
    code = """
const fs=require('fs'),path='.github/medar-private/panel.html';
let p=fs.readFileSync(path,'utf8');
for(const [file,arg] of [['medar-admin-metrics-panel',true],['medar-ai-panel'],['medar-admin-catalog-panel'],['medar-admin-orders-panel',true]])
  p=require('./server/'+file)(p,arg);
process.stdout.write(p.replace('__MEDAR_SERVER_ROLE__',process.argv[1]).replace('__MEDAR_COMMENTS_ENABLED__','false'));
"""
    return subprocess.check_output(['node','-e',code,role],cwd=REPO)
def pickup(id,number,minute):
    ts='2026-12-18T10:'+minute+':00.000Z'
    return dict(id=id,number=number,state='new',mode='sandbox',paymentState='unpaid',revision=1,totalMinor=45000,createdAt=ts,recipient={'name':'QA покупець','phone':'0500000000'},lines=[{'name':'QA мед','quantity':1,'salesUnit':'piece','unitPriceMinor':45000}],events=[{'type':'created','at':ts}])
def run(browser,width,role):
    ctx=browser.new_context(viewport={'width':width,'height':920},service_workers='block')
    page=ctx.new_page();page.set_default_timeout(5000)
    writes=[];errors=[];pages=[];status=200
    first,second=pickup(UID,'M-901','11'),pickup(OTHER,'M-902','05')
    def route(r):
        u=urlsplit(r.request.url);query=parse_qs(u.query);action=query.get('action',[''])[0]
        if u.netloc!='medar.test': return r.abort()
        if u.path=='/admin.html': return r.fulfill(body=panel(role),content_type='text/html')
        if u.path.startswith('/api/'):
            if action=='order-metrics':return r.fulfill(json=dict(day='2026-12-18',mode='sandbox',orderCount=7,pickupCount=2,cardCount=5,deliveryCount=0,realRevenueMinor=None))
            if action=='orders':
                pages.append(query.get('before',[None])[0])
                if status!=200:return r.fulfill(status=status,json={'error':'unavailable'})
                return r.fulfill(json={'orders':[second] if pages[-1] else [first],'nextBefore':None if pages[-1] else 901})
            if r.request.method=='POST':writes.append((action,r.request.post_data_json))
            if action=='order-transition':
                first.update(state='ready',revision=2)
                return r.fulfill(json={'order':first})
            return r.fulfill(json={})
        f=(PUBLIC/u.path.lstrip('/')).resolve()
        if not f.is_relative_to(PUBLIC) or not f.is_file():return r.fulfill(status=404,body='')
        return r.fulfill(body=f.read_bytes(),content_type=mimetypes.guess_type(str(f))[0] or 'application/octet-stream')
    ctx.route('**/*',route);page.on('pageerror',lambda e:errors.append(str(e)))
    page.on('dialog',lambda d:d.accept())
    try:
        page.goto(ORIGIN+'/admin.html')
        page.evaluate("""() => {
          const v={stock:6,price:80,cost:10,label:'250г'};
          store.products=[{id:'qa-item',sku:'qa',name:'QA',cat:'honey',img:'',variants:[v],ch:{site:true,google:false}}];
          const item={prodId:'qa-item',qty:1,vIdx:0};
          const a={id:'M-901',ch:'Каса Одеса',date:'Щойно',cust:'QA каса',delivery:'Бутік',summary:'QA 1',total:80,pay:'Картка',paySt:'Оплачено в магазині',items:[item]};
          store.orders=[a,{...a,id:'LOCAL-902',cust:'QA інший',total:40,createdAt:'2026-12-18T10:09:00.000Z'}]; store.logs=[];persist();renderAdmin();
        }""")
        page.locator('#atab-ord').click()
        root=page.locator('#crm-orders-list'); local=root.locator('[data-source=local]'); remote=root.locator('[data-source=pickup]')
        expect(local).to_have_count(2);expect(remote).to_have_count(1)
        expect(page.locator('#kpi-rev')).to_have_text('—');expect(page.locator('#kpi-ord')).to_have_text('7 зам.')
        local_a=local.filter(has_text='M-901');pickup_a=remote.filter(has_text='M-901')
        pickup_a.locator('summary').click();expect(pickup_a).to_contain_text('Не оплачено')
        expect(pickup_a.locator('[data-local-refund]')).to_have_count(0)
        expect(local.locator('[data-action]')).to_have_count(0)
        page.locator('#crm-more').click();expect(remote).to_have_count(2);assert pages[-1]=='901';expect(local).to_have_count(2)
        expect(pickup_a.locator('details')).to_have_attribute('open','')
        ids=root.locator('article').evaluate_all("(els)=>els.map(e=>e.dataset.source+':'+e.dataset.orderId)")
        assert ids==['pickup:'+UID,'local:LOCAL-902','pickup:'+OTHER,'local:M-901'],ids
        page.evaluate("document.getElementById('admin-q').value='not-a-product'; renderAdmin()")
        expect(local).to_have_count(2);expect(remote).to_have_count(2)
        expect(pickup_a.locator('details')).to_have_attribute('open','')

        pickup_a.locator('[data-action=ready]').click()
        expect(pickup_a.locator('summary')).to_contain_text('Готово до видачі')
        assert writes==[('order-transition',{'id':UID,'action':'ready','revision':1})],writes
        assert page.evaluate("store.products[0].variants[0].stock===6 && store.logs.length===0 && store.orders.every(o=>o.paySt!=='Повернено')")
        if role=='owner':
            local_a.locator('summary').click()
            # Swap backing array without rerender; rendered button must not target a stale array index.
            page.evaluate('store.orders.reverse()')
            local_a.locator('[data-local-refund]').click()
            assert page.evaluate("store.orders.find(o=>o.id==='M-901').paySt==='Повернено' && store.orders[0].id==='LOCAL-902' && store.orders[0].paySt!=='Повернено' && store.products[0].variants[0].stock===7")
            expect(page.locator('#kpi-rev')).to_have_text('—'); assert len(writes)==1
        else:expect(local.locator('[data-local-refund]:enabled')).to_have_count(0)
        status=503;page.locator('#crm-refresh').click();expect(page.locator('#crm-feedback')).to_contain_text('Не вдалося')
        expect(local).to_have_count(2);assert len(writes)==1
        status=200;page.locator('#crm-refresh').click();expect(remote).to_have_count(1)
        expect(pickup_a.locator('summary')).to_contain_text('Готово до видачі')
        status=403;page.locator('#crm-refresh').click();expect(remote).to_have_count(0);expect(local).to_have_count(2)
        if role=='owner':
            page.evaluate("store.orders.push({...store.orders[0]});renderAdmin()")
            duplicated=local.filter(has_text='LOCAL-902')
            expect(duplicated).to_have_count(2);expect(duplicated.locator('[data-local-refund]')).to_have_count(0)
        assert not errors,errors
        print('PASS',width,role,'unified list, duplicate display numbers, pagination/history, isolated permissions/actions, independent sandbox KPIs, refresh/retry and unauthorized clearing')
    finally:ctx.close()
if __name__=='__main__':
    with sync_playwright() as p:
        b=p.chromium.launch(executable_path=os.environ.get('CHROMIUM_PATH'),args=['--no-sandbox','--disable-dev-shm-usage'])
        try:
            for width,role in [(320,'owner'),(1440,'seller')]:run(b,width,role)
        finally:b.close()
