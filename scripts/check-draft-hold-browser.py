"""Offline storefront QA only; build with sh scripts/build-public.sh before running."""
import os, mimetypes
from pathlib import Path
from urllib.parse import urlsplit, parse_qs
from datetime import datetime, timezone, timedelta
from playwright.sync_api import sync_playwright, expect
ROOT=Path(__file__).resolve().parents[1]/'.medar-output'
BASE='https://medar.test'; PRODUCT='prom-123456'
PAY='https://secure.wayforpay.com/invoice/localtest1234'
END=datetime(2026,12,18,22,tzinfo=timezone.utc)
def run(browser,width,mode):
 ctx=browser.new_context(viewport={'width':width,'height':875});p=ctx.new_page();p.set_default_timeout(5500)
 p.clock.install(time=END);p.clock.pause_at(END+timedelta(seconds=1))
 errors=[];calls=[];drafts=[];created=[]
 p.on('pageerror',lambda e:errors.append(str(e)))
 def timing(new=False):
  # Use the 029 fallback-style status response in the payment result; draft
  # expiry still uses the original server deadline.
  return {'expiresAt':(END+timedelta(seconds=55 if not new else 960)).isoformat(),'serverNow':(END+timedelta(seconds=60 if new else 0)).isoformat()}
 def req(r):
  u=urlsplit(r.request.url);action=parse_qs(u.query).get('action',[''])[0]
  if u.netloc!='medar.test':return r.abort()
  if u.path.startswith('/api/'):
   calls.append(action)
   if u.path.endswith('/medar-prom-catalog'):return r.fulfill(json={'categories':[{'id':'1','name':'Мед'}],'products':[{'id':PRODUCT,'sku':'test','name':'Мед','categoryId':'1','priceMinor':10000,'salesUnit':'piece','availableUnits':0 if drafts else 2,'inStock':not drafts,'imageUrls':[]}]})
   if u.path.endswith('/medar-settings'):return r.fulfill(json={'delivery':{'pickup':True,'novaposhta':True,'ukrposhta':True}})
   if u.path.endswith('/medar-cod'):
    if action=='catalog-availability':return r.fulfill(json={'available':True,'mode':'sandbox','pickupCrm':True,'pickupAvailable':True,'draftEnabled':True,'draftAvailable':True})
    if action=='pickup-stock':return r.fulfill(json={'adjustments':[{'productId':PRODUCT,'availableUnits':0,'reservedUnits':1,'issuedUnits':0}] if drafts else []})
    if action=='draft-reserve':
     data=r.request.post_data_json;assert set(data)=={'requestId','clientId','items'};assert data['items']==[{'productId':PRODUCT,'variantIndex':0,'quantity':1}]
     drafts.append(data);return r.fulfill(status=201,json={'id':'d'*43 if len(drafts)==1 else 'e'*43,**timing(len(drafts)>1)})
    if action=='draft-status':return r.fulfill(json={'state':'held',**timing()})
    if action=='draft-release':return r.fulfill(json={'state':'released'})
    if action=='catalog-start':
     assert r.request.post_data_json['draftId']=='d'*43
     created.append('pickup');return r.fulfill(status=201,json={'id':'c'*43,'status':'unpaid','mode':'sandbox','orderNumber':'M-1'})
    if action=='status':return r.fulfill(json={'status':'unpaid','mode':'sandbox'})
   if u.path.endswith('/api/medar-checkout'):
    if action.endswith('availability'):return r.fulfill(json={'available':True,'mode':'sandbox'})
    if action=='catalog-start':
     assert r.request.post_data_json['draftId']=='d'*43
     created.append('card');time=timing()
     return r.fulfill(status=201,json={'id':'c'*43,'status':'pending','mode':'sandbox','url':PAY,'deadline':time['expiresAt'],'serverNow':time['serverNow']})
    if action=='status':return r.fulfill(json={'status':'pending','mode':'sandbox'})
   return r.fulfill(json={})
  f=(ROOT/(u.path.lstrip('/') or 'index.html')).resolve()
  if not f.is_relative_to(ROOT) or not f.is_file():return r.fulfill(status=404,body='')
  return r.fulfill(body=f.read_bytes(),content_type=mimetypes.guess_type(str(f))[0] or 'application/octet-stream')
 ctx.route('**/*',req)
 try:
  p.goto(BASE+'/#/cart');expect(p.get_by_text('Ваш кошик порожній')).to_be_visible();assert not drafts
  p.goto(BASE+'/#/product/'+PRODUCT);p.locator('[data-prom-detail] button[onclick^="addProductToCart"]').first.click();assert not drafts
  p.evaluate("location.hash='#/cart'");cart=p.locator('#cart-hold');order=p.locator('#order-hold')
  expect(cart).to_have_text('00:55')
  assert len(drafts)==1
  p.clock.fast_forward(20000);expect(cart).to_have_text('00:35')
  p.reload();expect(cart).to_have_text('00:35')
  p.wait_for_function(f"window.MedarPublished.meta(getP('{PRODUCT}'))?.availableUnits===0")
  p.get_by_role('link',name='Перейти до оформлення →').click();expect(order).to_have_text('00:35')
  p.locator('button[onclick*=pickup]').first.click();p.locator('#checkout-next-delivery').click();p.fill('#checkout-contact-name','Локальна Особа');p.fill('#checkout-contact-phone','0500000001');p.locator('#checkout-next-contact').click()
  if mode=='pickup':p.locator('input[name=payment][value=cod]').check()
  expect(order).to_have_text('00:35')
  if mode=='expire':
   p.clock.fast_forward(40000);expect(order).to_have_text('00:00');expect(p.locator('#card-checkout-submit')).to_be_disabled()
   p.reload();expect(order).to_have_text('00:00');assert not created and len(drafts)==1
   p.locator('[data-draft-renew]').evaluate('(btn)=>{btn.click();btn.click()}')
   expect(order).to_have_text('15:00')
   assert len(drafts)==2
   assert drafts[0]['clientId']==drafts[1]['clientId'] and drafts[0]['requestId']!=drafts[1]['requestId']
  else:
   p.locator('#card-checkout-submit').click()
   if mode=='pickup':
    expect(p.locator('#checkout-result')).to_contain_text('M-1')
    expect(p.locator('#checkout-hold')).to_be_hidden()
    assert p.evaluate('store.cart.length')==0
   else:
    expect(p.locator('#checkout-hold')).to_be_visible()
    expect(p.locator('#checkout-pay-link')).to_be_visible()
   assert created==[mode]
  assert len(drafts)==(2 if mode=='expire' else 1) and not errors
  print(f'PASS {width}px {mode}: no draft in empty catalog, verified cart & checkout time, reload same deadline, own last unit, exact draft conversion/expiry')
 finally:ctx.close()
with sync_playwright() as pw:
 browser=pw.chromium.launch(executable_path=os.environ.get('CHROMIUM_PATH'),args=['--no-sandbox','--disable-dev-shm-usage'])
 try:
  for w,mode in [(320,'pickup'),(390,'card'),(1440,'expire')]:run(browser,w,mode)
 finally:browser.close()
