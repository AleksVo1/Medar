"""Offline only, after sh scripts/build-public.sh. Use local Chromium + Python Playwright."""
import os, mimetypes, re
from pathlib import Path
from urllib.parse import urlsplit, parse_qs
from datetime import datetime, timezone, timedelta
from playwright.sync_api import sync_playwright,expect
ROOT=Path(__file__).resolve().parents[1]/'.medar-output'
BASE='https://medar.test'
PRODUCT='prom-123456'; TOKEN='rz_'+'i'*43
PAYURL='https://pay.rozetkapay.com/checkout/localtest1234'
def run(browser,width):
 ctx=browser.new_context(viewport={'width':width,'height':840})
 p=ctx.new_page();p.set_default_timeout(4500)
 # Freeze user clock hours ahead of the database to catch local-clock assumptions.
 device=datetime(2026,12,18,22,tzinfo=timezone.utc);server=device-timedelta(hours=7)
 p.clock.install(time=device);p.clock.pause_at(device+timedelta(seconds=1))
 schema030=False;paid=False;issued=False;starts=[];pages=[];errors=[]
 p.on('pageerror',lambda e:errors.append(str(e)))
 def route(r):
  nonlocal issued
  u=urlsplit(r.request.url);a=parse_qs(u.query).get('action',[''])[0]
  if u.netloc!='medar.test':
   if r.request.url==PAYURL:pages.append(u.netloc);return r.fulfill(body='offline hosted surface')
   return r.abort()
  if u.path.startswith('/api/'):
   if u.path.endswith('/medar-prom-catalog'):return r.fulfill(json={'categories':[{'id':'1','name':'Мед'}],'products':[{'id':PRODUCT,'sku':'x','name':'Мед','categoryId':'1','priceMinor':10000,'salesUnit':'piece','availableUnits':0 if issued else 3,'inStock':not issued,'imageUrls':[]}]})
   if u.path.endswith('/medar-settings'):return r.fulfill(json={'delivery':{'pickup':True,'novaposhta':True,'ukrposhta':True}})
   if u.path.endswith('/medar-cod'):return r.fulfill(json=({'available':True,'mode':'sandbox','pickupCrm':True,'pickupAvailable':True} if a.endswith('availability') else {'status':'unpaid','mode':'sandbox'}))
   if u.path.endswith('/medar-checkout'):
    hold={'deadline':(server+timedelta(seconds=52)).isoformat(),'serverNow':server.isoformat()}
    if a.endswith('availability'):return r.fulfill(json={'available':True,'mode':'sandbox'})
    if a=='catalog-start':issued=True;starts.append(r.request.post_data_json['requestId']);return r.fulfill(status=201,json={'id':TOKEN,'url':PAYURL,'status':'pending','mode':'sandbox',**hold})
    if a=='status':return r.fulfill(json={'status':'paid' if paid else 'pending','mode':'sandbox',**(hold if schema030 and not paid else {})})
   return r.fulfill(json={})
  f=(ROOT/(u.path.lstrip('/') or 'index.html')).resolve()
  if not f.is_relative_to(ROOT) or not f.is_file():return r.fulfill(status=404,body='')
  return r.fulfill(body=f.read_bytes(),content_type=mimetypes.guess_type(str(f))[0] or 'application/octet-stream')
 ctx.route('**/*',route)
 try:
  p.goto(BASE+'/#/product/'+PRODUCT)
  p.locator('[data-prom-detail] button[onclick^="addProductToCart"]').first.click()
  if width==1440:p.locator('[data-prom-detail] button[onclick^="addProductToCart"]').first.click()
  p.evaluate("location.hash='#/cart'");expect(p.locator('#cart-hold')).to_be_hidden()
  p.evaluate("location.hash='#/checkout'");p.locator('button[onclick*=pickup]').first.click()
  p.locator('#checkout-next-delivery').click();p.fill('#checkout-contact-name','Локальна Особа');p.fill('#checkout-contact-phone','0500000001');p.locator('#checkout-next-contact').click()
  p.locator('input[name=payment][value=card]').check()
  assert 'Не використовуйте реальну картку' in p.locator('#card-checkout-note').inner_text()
  expect(p.locator('#order-hold')).to_be_hidden();assert not starts
  p.locator('#card-checkout-submit').click()
  badge=p.locator('#checkout-hold');link=p.locator('#checkout-pay-link')
  expect(badge).to_be_visible();expect(badge).to_have_text('00:52');expect(link).to_be_visible()
  assert len(ctx.pages)==1 and p.url.startswith(BASE+'/#/order-success?payment=')
  rect=badge.bounding_box();assert 0<=rect['x'] and rect['x']+rect['width']<=width and rect['height']>=40
  link.click();p.wait_for_url(PAYURL);assert pages==['pay.rozetkapay.com'] and len(ctx.pages)==1
  p.goto(BASE+'/#/order-success')
  expect(p.locator('#checkout-result')).to_have_text('Провайдер ще не підтвердив оплату.')
  assert p.url.endswith('#/order-success?payment='+TOKEN)
  badge=p.locator('#checkout-hold')
  p.clock.fast_forward(15000);expect(badge).to_have_text('00:37')
  receipt=p.url
  p.get_by_role('link', name='До кошика').click()
  cart=p.locator('#cart-hold')
  expect(cart).to_be_visible();expect(cart).to_have_text('00:37')
  rect=cart.bounding_box();assert 0<=rect['x'] and rect['x']+rect['width']<=width
  p.reload();expect(cart).to_have_text('00:37')
  p.wait_for_function(f"window.MedarPublished.meta(getP('{PRODUCT}'))?.availableUnits===0")
  p.get_by_role('link',name='Перейти до оформлення →').click()
  order=p.locator('#order-hold')
  expect(order).to_have_text('00:37')
  rect=order.bounding_box();assert 0<=rect['x'] and rect['x']+rect['width']<=width
  p.locator("button[onclick*=pickup]").first.click();p.locator('#checkout-next-delivery').click()
  p.fill('#checkout-contact-name','Локальна Особа');p.fill('#checkout-contact-phone','0500000001')
  p.locator('#checkout-next-contact').click();p.locator('input[name=payment][value=cod]').check()
  expect(order).to_be_hidden()
  p.locator('input[name=payment][value=card]').check();expect(order).to_have_text('00:37')
  p.get_by_role('link',name='До оплати').click();assert p.url==receipt
  p.reload();expect(p.locator('#checkout-result')).to_contain_text('Провайдер');expect(badge).to_have_text(re.compile('00:3[67]'))
  p.get_by_role('link',name='До кошика').click();expect(cart).to_have_text('00:37')
  if width==1440:
   p.locator('button[onclick="changeCartQty(0,-1)"]').click()
   expect(cart).to_be_hidden()
   assert p.evaluate("sessionStorage.getItem('medar-basket-hold')") is None
   p.reload();expect(cart).to_be_hidden()
  if width==390:
   paid=True; p.clock.fast_forward(31000);expect(cart).to_be_hidden()
   assert p.evaluate("sessionStorage.getItem('medar-basket-hold')") is None
   paid=False
  p.clock.fast_forward(60000);expect(cart).to_be_hidden()
  p.goto(receipt);expect(badge).to_have_text('00:00');expect(link).to_be_hidden();assert link.get_attribute('href') is None
  p.locator('#checkout-refresh').click();expect(link).to_be_hidden();expect(p.locator('#checkout-result')).to_contain_text('Провайдер ще не підтвердив')
  paid=True;p.locator('#checkout-refresh').click();expect(p.locator('#checkout-result')).to_contain_text('Кошти не списуються.');expect(badge).to_be_hidden()
  assert p.evaluate("sessionStorage.getItem('medar-sandbox-invoice')") is None
  p.evaluate("location.hash='#/order-success?cod=" + TOKEN + "'");expect(p.locator('#checkout-result')).to_contain_text('Не оплачено');expect(badge).to_be_hidden()
  # No storage in a new tab: recover original deadline via the optional 030 status RPC.
  paid=False;schema030=True;q=ctx.new_page();q.goto(BASE+'/#/order-success?payment='+TOKEN);expect(q.locator('#checkout-hold')).to_be_visible();expect(q.locator('#checkout-pay-link')).to_be_hidden()
  assert len(starts)==1 and not errors
  print(f'PASS {width}px: passive cart + checkout, first handoff, hosted click, skew, reload under 029, 00:00 and disabled URL, reconciliation, pickup hidden, fresh-tab 030, matching cart/order, no hold after COD/expiry/edit/payment, last-unit resume; one invoice; no uncaught JS')
 finally:ctx.close()
with sync_playwright() as pw:
 b=pw.chromium.launch(executable_path=os.environ.get('CHROMIUM_PATH'),args=['--no-sandbox','--disable-dev-shm-usage'])
 try:
  for w in [320,390,1440]:run(b,w)
 finally:b.close()
