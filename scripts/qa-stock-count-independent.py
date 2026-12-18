"""Independent proof of the same sandbox stock in two separate contexts. API responses are scripted acceptance fixtures."""
import json,mimetypes,os,subprocess
from pathlib import Path
from urllib.parse import urlsplit,parse_qs
from playwright.sync_api import sync_playwright,expect
R=Path(__file__).resolve().parents[1];OUT=R/'.medar-output'; BASE='https://medar.test'
P='prom-912001'
admin=subprocess.check_output(['node','-e',"""
const fs=require('node:fs');
const p=fs.readFileSync('.github/medar-private/panel.html','utf8');
process.stdout.write(require('./server/medar-admin-orders-panel')(require('./server/medar-admin-catalog-panel')(require('./server/medar-ai-panel')(p)),true).replace('__MEDAR_SERVER_ROLE__','owner').replace('__MEDAR_COMMENTS_ENABLED__','false'));
"""],cwd=R)
def run(browser,w):
 buyer=browser.new_context(viewport={'width':w,'height':875})
 staff=browser.new_context(viewport={'width':w,'height':875})
 avail=7; reserved=0; issued=0
 p=buyer.new_page();s=staff.new_page();errors=[]
 for q in (p,s):q.on('pageerror',lambda e:errors.append(str(e)))
 def route(r):
  nonlocal avail,reserved,issued
  u=urlsplit(r.request.url);a=parse_qs(u.query).get('action',[''])[0]
  if u.netloc!='medar.test':return r.abort()
  if u.path=='/admin.html':return r.fulfill(body=admin,content_type='text/html')
  if u.path.startswith('/api/'):
   row={'id':P,'name':'Мед QA','sku':'H7','description':'Мед без добавок','categoryId':'1','availableUnits':7,'inStock':True,'priceMinor':48000,'salesUnit':'piece','imageUrls':[]}
   if u.path.endswith('/medar-products-admin'):
    row.update(published=True,revision=1,stockQuantityMilli=7000,costMinor=20000)
   if u.path.endswith('/medar-prom-catalog') or u.path.endswith('/medar-products-admin'):
    return r.fulfill(json={'categories':[{'id':'1','parentId':None,'name':'Мед натуральний'}],'products':[row]})
   if a=='pickup-stock':
    return r.fulfill(json={'adjustments':[] if avail==7 else [{'productId':P,'availableUnits':avail,'reservedUnits':reserved,'issuedUnits':issued}]})
   if a.endswith('availability'):
    return r.fulfill(json={'available':True,'mode':'sandbox','pickupCrm':True,'pickupAvailable':True,'draftAvailable':True,'draftEnabled':True})
   return r.fulfill(json={})
  file=(OUT/(u.path.lstrip('/') or 'index.html')).resolve()
  if not file.is_relative_to(OUT) or not file.is_file():return r.fulfill(status=404,body='')
  return r.fulfill(body=file.read_bytes(),content_type=mimetypes.guess_type(str(file))[0] or 'application/octet-stream')
 buyer.route('**/*',route);staff.route('**/*',route)
 try:
  p.goto(BASE+'/#/product/'+P);s.goto(BASE+'/admin.html')
  s.locator('#atab-inv').click()
  row=s.locator('[data-published-id="'+P+'"]')
  own=row.locator('[data-shared-sellable]')
  def assert_views(n):
   # Trigger the real visibility listeners, not the data layer or DOM.
   for x in (p,s):x.evaluate("window.dispatchEvent(new Event('focus'))")
   expect(p.locator('[data-prom-detail]')).to_contain_text(f'В наявності ({n} шт.)',timeout=18000)
   expect(own).to_contain_text(f'В наявності · {n} шт.',timeout=18000)
   expect(own).to_contain_text('Залишок · 7 шт.')
  assert_views(7)
  # Synthetic server state transitions equivalent to independently verified SQL.
  avail,reserved=6,1;p.reload();s.reload();assert_views(6)
  s.locator('[data-published-id="'+P+'"] [data-catalog-action="edit"]').click()
  expect(s.locator('#ep-published-stock')).to_have_value('7');s.keyboard.press('Escape')
  avail,reserved,issued=6,0,1;p.reload();s.reload();assert_views(6)
  avail,reserved,issued=7,0,0;p.reload();s.reload();assert_views(7)
  assert not errors,errors
  print(f'PASS {w}: buyer and owner saw 7→6→6→7 available after held/issued/released; stock field remained 7; independent contexts',flush=True)
 finally:buyer.close();staff.close()
with sync_playwright() as f:
 b=f.chromium.launch(executable_path=os.getenv('CHROMIUM_PATH'),args=['--no-sandbox','--disable-dev-shm-usage'])
 try:
  for w in (320,1440):run(b,w)
 finally:b.close()
