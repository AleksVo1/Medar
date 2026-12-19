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
const owner='22222222-2222-4222-8222-222222222222', seller='33333333-3333-4333-8333-333333333333';
const config={SUPABASE_URL:'https://fixture.supabase.co', SUPABASE_PUBLISHABLE_KEY:'sb_publishable_fixture',
  MEDAR_OWNER_IDS:owner, MEDAR_SELLER_IDS:seller, MEDAR_CRM_PICKUP_ENABLED:'true'};
const auth=async()=>Response.json({id:process.argv[1]==='owner'?owner:seller,email_confirmed_at:'fixture'});
const req={method:'GET',headers:{cookie:'__Host-medar-session=fixture.test.session'}};
require('./api/medar-admin').handlerFactory(config,auth)(req,{setHeader(){},end(body){
  if(this.statusCode!==200||!body)throw Error('invalid admin response');
  process.stdout.write(body);
}}).catch(err=>{console.error(err);process.exitCode=1});
"""
    return subprocess.check_output(['node','-e',code,role],cwd=REPO)
def pickup(id,number,minute):
    ts='2026-12-18T10:'+minute+':00.000Z'
    return dict(id=id,number=number,state='new',mode='sandbox',paymentState='unpaid',revision=1,totalMinor=45000,createdAt=ts,recipient={'name':'QA покупець','phone':'0500000000'},lines=[{'name':'QA мед','quantity':1,'salesUnit':'piece','unitPriceMinor':45000}],events=[{'type':'created','at':ts}])
def run(browser,width,role):
    ctx=browser.new_context(viewport={'width':width,'height':920},service_workers='block')
    page=ctx.new_page();page.set_default_timeout(5000)
    writes=[];errors=[];pages=[];status=200
    html=panel(role)
    first,second=pickup(UID,'M-901','11'),pickup(OTHER,'M-902','05')
    def route(r):
        u=urlsplit(r.request.url);query=parse_qs(u.query);action=query.get('action',[''])[0]
        if u.netloc!='medar.test': return r.abort()
        if u.path=='/admin.html': return r.fulfill(body=html,content_type='text/html')
        if u.path.startswith('/api/'):
            if action=='order-metrics':return r.fulfill(json=dict(day='2026-12-18',mode='sandbox',orderCount=7,pickupCount=2,cardCount=5,deliveryCount=0,realRevenueMinor=None))
            if action=='card-orders':return r.fulfill(json={'orders':[],'nextBefore':None})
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
        def navigate(name):
            if page.locator('#ms-open').is_visible():page.locator('#ms-open').click()
            page.locator('.ms-nav').get_by_role('button',name=name,exact=True).click()

        navigate('Замовлення')
        expect(page).to_have_url(ORIGIN+'/admin.html#orders')
        expect(page.locator('#apanel-customers')).to_be_hidden()
        root=page.locator('#crm-orders-list'); local=root.locator('[data-source=local]'); remote=root.locator('[data-source=pickup]')
        expect(local).to_have_count(2);expect(remote).to_have_count(1)
        expect(page.locator('#kpi-rev')).to_have_text('—');expect(page.locator('#kpi-ord')).to_have_text('7 зам.')
        local_a=local.filter(has_text='M-901');pickup_a=remote.filter(has_text='M-901')
        detail=page.locator('#crm-order-dialog')
        first_open=pickup_a.get_by_role('button',name='Деталі замовлення M-901')
        query=page.locator('#crm-order-query')
        query.fill('+38 (050) 000-00-00')
        expect(remote).to_have_count(1);expect(local).to_have_count(0)
        query.fill('');expect(local).to_have_count(2)
        quick=page.locator('#crm-order-quick')
        quick.get_by_role('button',name='Оплачені',exact=True).click()
        expect(remote).to_have_count(0);expect(local).to_have_count(2)
        quick.get_by_role('button',name='Чекають оплати',exact=True).click()
        expect(remote).to_have_count(1);expect(local).to_have_count(0)
        quick.get_by_role('button',name='Усі',exact=True).click()
        stock_tab=page.get_by_role('button',name='Рух товарів',exact=True)
        ledger=page.locator('#admin-log-body').locator('..')
        stock_tab.click();expect(ledger).to_be_visible()
        expect(stock_tab).to_have_attribute('aria-pressed','true');expect(root).to_be_hidden()
        expect(detail).to_be_hidden()
        page.locator('#crm-list-tab').click();expect(ledger).to_be_hidden();expect(root).to_be_visible()
        page.get_by_role('button',name='Дошка статусів',exact=True).click()
        expect(root.get_by_role('heading',name='Не розпочато')).to_be_visible()
        first_open.press('Enter');expect(first_open).to_have_attribute('aria-expanded','true')
        expect(pickup_a.locator('#crm-order-dialog')).to_be_visible()
        expect(detail).to_contain_text('QA мед');expect(detail).to_contain_text('Не оплачено')
        expect(detail.locator('[data-local-refund]')).to_have_count(0)
        detail.get_by_role('button',name='Закрити картку замовлення').press('Escape')
        expect(first_open).to_be_focused();expect(first_open).to_have_attribute('aria-expanded','false')
        expect(detail).to_be_hidden();expect(page.locator('#crm-order-detail')).to_be_empty()
        page.get_by_role('button',name='Список',exact=True).click()
        first_open.click();expect(detail).to_be_visible()
        page.get_by_role('button',name='Далі',exact=True).click()
        expect(remote).to_have_count(2);assert pages[-1]=='901';expect(local).to_have_count(2)
        expect(first_open).to_have_attribute('aria-expanded','true')
        ids=root.locator('article').evaluate_all("(els)=>els.map(e=>e.dataset.source+':'+e.dataset.orderId)")
        assert ids==['pickup:'+UID,'local:LOCAL-902','pickup:'+OTHER,'local:M-901'],ids
        page.evaluate("document.getElementById('admin-q').value='not-a-product';renderAdmin()")
        expect(remote).to_have_count(2);expect(local).to_have_count(2)
        expect(first_open).to_have_attribute('aria-expanded','true')
        assert page.evaluate('document.documentElement.scrollWidth <= innerWidth')

        detail.get_by_role('button',name='Готово до видачі',exact=True).click()
        expect(first_open).to_contain_text('Готово до видачі')
        assert writes==[('order-transition',{'id':UID,'action':'ready','revision':1})],writes
        assert page.evaluate("store.products[0].variants[0].stock===6 && store.logs.length===0 && store.orders.every(o=>o.paySt!=='Повернено')")
        local_a.get_by_role('button',name='Деталі замовлення M-901').click()
        if role=='owner':
            # Swap backing array without rerender; the action must resolve its source ID, not its old index.
            page.evaluate('store.orders.reverse()')
            detail.locator('[data-local-refund]').click()
            assert page.evaluate("store.orders.find(o=>o.id==='M-901').paySt==='Повернено' && store.orders[0].id==='LOCAL-902' && store.orders[0].paySt!=='Повернено' && store.products[0].variants[0].stock===7")
            expect(page.locator('#kpi-rev')).to_have_text('—');assert len(writes)==1
            page.evaluate("store.orders.push({...store.orders[0]});renderAdmin()")
            duplicated=local.filter(has_text='LOCAL-902')
            expect(duplicated).to_have_count(2)
            duplicated.first.get_by_role('button',name='Деталі замовлення LOCAL-902').click()
            expect(detail.locator('[data-local-refund]')).to_have_count(0)
            page.evaluate("store.orders.pop();renderAdmin()")
            expect(local).to_have_count(2)
        else:expect(detail.locator('[data-local-refund]')).to_have_count(0)

        status=503;page.locator('#crm-refresh').click();expect(page.locator('#crm-feedback')).to_contain_text('Не вдалося')
        expect(local).to_have_count(2);assert len(writes)==1
        status=200;page.locator('#crm-refresh').click();expect(remote).to_have_count(1)
        expect(first_open).to_contain_text('Готово до видачі')
        first_open.click();expect(detail).to_contain_text('0500000000')
        status=403;page.locator('#crm-refresh').click()
        # Access revocation must clear both server and local views and remove inline private details.
        expect(remote).to_have_count(0);expect(local).to_have_count(0)
        expect(detail).to_be_hidden();expect(page.locator('#crm-order-detail')).to_be_empty()
        assert not errors,errors
        print('PASS',width,role,'orders list/board/stock, quick and phone filters, pagination, inline actions and permissions, sandbox KPIs, retry/denial')
    finally:ctx.close()
if __name__=='__main__':
    with sync_playwright() as p:
        b=p.chromium.launch(executable_path=os.environ.get('CHROMIUM_PATH'),args=['--no-sandbox','--disable-dev-shm-usage'])
        try:
            for width in (320,390,1440):
                for role in ('owner','seller'):run(b,width,role)
        finally:b.close()
