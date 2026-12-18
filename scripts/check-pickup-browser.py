"""Run via QA_PICKUP_BROWSER=1 with check-pickup-crm-isolated.mjs. Local fixture only."""
from pathlib import Path
from urllib.parse import urlsplit, parse_qs
from urllib.request import urlopen, Request, ProxyHandler, build_opener
from urllib.error import HTTPError
from playwright.sync_api import sync_playwright, expect
import os, sys, mimetypes, re
port, product = sys.argv[1:]
root = Path(__file__).resolve().parents[1]/'.medar-output'
base='https://medar.test'
http=build_opener(ProxyHandler({})); checks=0
def fixture(context,trace,lose=False):
 dropped=False
 def route(r):
  nonlocal dropped
  u=urlsplit(r.request.url); path=u.path; action=parse_qs(u.query).get('action',[''])[0]
  if u.netloc!='medar.test': return r.abort()
  if path=='/api/medar-cod' or path=='/admin.html':
   headers={k:v for k,v in r.request.all_headers().items() if k in ('cookie','origin','content-type','sec-fetch-site')}
   req=Request('http://127.0.0.1:'+port+path+('?' + u.query if u.query else ''),headers=headers,method=r.request.method,data=(r.request.post_data or '').encode() if r.request.method=='POST' else None)
   try:res=http.open(req,timeout=7)
   except HTTPError as e:res=e
   payload=res.read();trace.append((r.request.method,action,res.status))
   if lose and not dropped and action=='catalog-start' and res.status==201:
    dropped=True;return r.fulfill(status=503,json={'error':'simulated_lost_response'})
   return r.fulfill(status=res.status,body=payload,content_type=res.getheader('Content-Type') or 'application/json')
  if path.startswith('/api/'):
   if path.endswith('/medar-prom-catalog'):return r.fulfill(json={'categories':[{'id':'1','name':'Мед'}],'products':[{'id':product,'sku':'qa','name':'Мед незалежний','categoryId':'1','priceMinor':48000,'salesUnit':'piece','availableUnits':10,'inStock':True,'imageUrls':[]}]})
   if path.endswith('/medar-settings'):return r.fulfill(json={'delivery':{'novaposhta':True,'ukrposhta':True,'pickup':True}})
   if path.endswith('/medar-checkout'):return r.fulfill(json={'available':False,'mode':'off'})
   return r.fulfill(json={})
  f=(root/path.lstrip('/')).resolve() if path!='/' else root/'index.html'
  if not f.is_relative_to(root) or not f.is_file():return r.fulfill(status=404,body='')
  return r.fulfill(body=f.read_bytes(),content_type=mimetypes.guess_type(str(f))[0] or 'application/octet-stream')
 context.route('**/*',route)
def check(v,msg):
 global checks
 assert v,msg
 print('PASS browser:',msg,flush=True);checks+=1
def run(b,w,scenario=None):
 buyer=b.new_context(viewport={'width':w,'height':820}); seller=b.new_context(viewport={'width':w,'height':860})
 p=buyer.new_page();s=seller.new_page();t=[];u=[];fixture(buyer,t,scenario=='retry');fixture(seller,u);p.set_default_timeout(4500);s.set_default_timeout(4500)
 seller.add_cookies([{'name':'__Host-medar-session','value':'qa.fixture.seller','url':base,'secure':True,'httpOnly':True}]);errors=[]
 for pg in [p,s]:pg.on('pageerror',lambda e:errors.append(str(e)))
 try:
  p.goto(base+'/#/product/'+product)
  add=p.locator('[data-prom-detail] button[onclick^="addProductToCart"]').first
  if scenario=='exhausted':
   expect(p.locator('[data-prom-detail]')).to_contain_text('Немає в наявності')
   expect(add).to_be_disabled()
   check(any(a=='pickup-stock' and code==200 for _,a,code in t) and not any(m=='POST' for m,_,_ in t),
         f'{w}: stock overlay blocks adding the depleted product before any write')
   # Separate stale-basket case: a different buyer already had this item in a
   # local cart before another seller issued the last unit. Exercise the same
   # checkout gate rather than bypassing it with a synthetic checkout POST.
   p.evaluate("""id=>{const state=MedarStore.load();
     state.cart=[{type:'prod',prodId:id,vIdx:0,qty:1}];MedarStore.save(state);}""",product)
   p.reload()
  else:
   add.click()
  p.evaluate("location.hash='#/checkout'");p.locator("button[onclick*=pickup]").first.click();p.locator('#checkout-next-delivery').click();p.fill('#checkout-contact-name','Локальний Покупець');p.fill('#checkout-contact-phone','050 000 00 01');p.locator('#checkout-next-contact').click()
  check(not any(method=='POST' for method,act,sts in t),f'{w}: no server reservation on browsing, adding, or editing cart')
  p.locator('input[type=radio][value=cod]').check(); submit=p.locator('#card-checkout-submit')
  if scenario=='exhausted':
   expect(submit).to_be_disabled();expect(p.locator('#app-main')).to_contain_text('Немає в наявності',timeout=5500)
   check(any(a=='pickup-stock' and code==200 for _,a,code in t) and not any(m=='POST' for m,_,_ in t),
         f'{w}: stale cart also blocks checkout for the depleted product before POST')
   return
  submit.click()
  if scenario=='retry':
   expect(submit).to_be_enabled();check(p.evaluate('store.cart.length')==1,'lost acknowledgement retains cart')
   submit.click()
  receipt=p.locator('#checkout-result');expect(receipt).to_have_text(re.compile('M-[0-9]+'),timeout=7000)
  num=re.search(r'M-\d+',receipt.inner_text()).group();check(p.evaluate('store.cart.length')==0 and [x[2] for x in t if x[1]=='catalog-start']==([201,200] if scenario=='retry' else [201]),f'{w}: durable receipt {num} and cart cleared once')
  p.reload();expect(receipt).to_have_text(re.compile(num));check(True,f'{w}: receipt number persists on reload')
  s.goto(base+'/admin.html');s.locator('#atab-ord').click();details=s.locator('#crm-orders-list details').filter(has_text=num).first
  details.locator('summary').click();expect(details).to_contain_text('Локальний Покупець');expect(details).to_contain_text('480');expect(details).to_contain_text('Не оплачено');check(True,f'{w}: seller in separate browser context sees exact receipt, contact, immutable price and unpaid')
  check(details.locator('[data-action=issue]').count()==0,f'{w}: no direct issue of new pickup')
  # Exercise the authenticated server-injected panel with the deployed CSS bundle.
  dims=s.locator('#apanel-ord').evaluate('''pane=>{
    const box=n=>n.getBoundingClientRect().toJSON(),[crm,legacy,stock]=pane.children;
    return {pane:box(pane),crm:box(crm),legacy:box(legacy),stock:box(stock),
      inner:crm.clientWidth,scroll:crm.scrollWidth,title:box(crm.querySelector('h2')),
      refresh:box(crm.querySelector('#crm-refresh')),viewport:innerWidth}
  }''')
  panel,crm,legacy,stock=(dims[k] for k in ('pane','crm','legacy','stock'))
  check(abs(panel['x']-crm['x'])<1 and abs(panel['right']-crm['right'])<1 and crm['width']>w*.65,
        f'{w}: pickup panel spans full orders area ({crm["width"]:.0f} px)')
  check(crm['bottom']<=legacy['top'] and crm['bottom']<=stock['top'] and
        (abs(legacy['top']-stock['top'])<1 and legacy['right']<stock['x'] if w>=1024 else legacy['bottom']<=stock['top']),
        f'{w}: legacy orders and stock are below; their responsive layout is intact')
  check(crm['right']<=w and dims['scroll']<=dims['inner']+1 and dims['refresh']['height']>=44 and
        dims['title']['right']<=crm['right'] and dims['refresh']['right']<=crm['right'],
        f'{w}: panel fits viewport with readable header and refresh target')
  details.locator('[data-action=ready]').click();expect(details.locator('summary')).to_contain_text('Готово до видачі')
  s.on('dialog',lambda dlg:dlg.accept())
  target='issue' if w in (320,390) else 'cancel';label='Видано' if target=='issue' else 'Скасовано'
  details.locator('[data-action='+target+']').click();expect(details.locator('summary')).to_contain_text(label)
  s.locator('#crm-refresh').click();expect(details).to_contain_text('Не оплачено');expect(details.locator('summary')).to_contain_text(label)
  check(details.locator('button[data-action]').count()==0,f'{w}: {label} persisted, terminal, remains unpaid')
  check(not errors,f'{w}: no uncaught participant JavaScript exceptions')
 finally:buyer.close();seller.close()
with sync_playwright() as f:
 browser=f.chromium.launch(executable_path=os.getenv('CHROMIUM_PATH'),args=['--no-sandbox','--disable-dev-shm-usage'])
 try:
  for w,scenario in [(320,None),(1440,None),(390,'retry'),(390,'exhausted')]:run(browser,w,scenario)
  print('Browser assertions:',checks,flush=True)
 finally:browser.close()
