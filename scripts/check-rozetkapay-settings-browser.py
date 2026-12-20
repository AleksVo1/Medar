"""Offline owner/seller/public payment UI; all API responses are local fixtures."""
from playwright.sync_api import sync_playwright,expect
from pathlib import Path
from urllib.parse import urlparse,parse_qs
import mimetypes,os,runpy
root=Path(__file__).resolve().parents[1]
rendered_admin=runpy.run_path(str(root/'scripts/check-settings-etalon-browser.py'))['rendered_admin']
setting='/api/medar-settings'
def result(w,k): print(f'PASS {w} {k}',flush=True)
def run(browser,width):
 def scope(role):
  page=browser.new_page(viewport=dict(width=width,height=850));page.set_default_timeout(2400)
  store={'rozetkapay':{'configured':False,'source':'none','revision':1}}
  errors=[];hits=[];out=[];mode=['off',1];pending=['ok']; page.on('pageerror',lambda err:errors.append(str(err)));page.on('console',lambda msg:out.append(msg.text))
  PAGE='https://medar.test/admin.html'
  def route(r):
   u=urlparse(r.request.url);path=u.path;method=r.request.method;section=parse_qs(u.query).get('section',[])
   if u.hostname!='medar.test':return r.abort()
   if path=='/admin.html':
    rendered=rendered_admin('guest' if role=='public' else role)
    return r.fulfill(status=rendered['status'],body=rendered['body'],headers=rendered['headers'])
   if path.startswith('/api/'):
    if path==setting and section==['payment']:
     body=r.request.post_data_json if method=='PATCH' else None;hits.append((method,r.request.url,body))
     if role!='owner':return r.fulfill(status=403,json={'error':'owner'})
     if method=='PATCH':
      if pending[0]!='ok':v=pending[0];pending[0]='ok';return r.fulfill(status=409 if v=='conflict' else 503,json={'error':v})
      if 'mode' in body:
       assert body=={'mode':'sandbox','revision':mode[1]};mode[:]=['sandbox',mode[1]+1]
      else:
       k=body['provider'];revision=store[k]['revision'];assert revision==body['revision']
       v=body['operation']
       store[k]=dict(configured=v=='set',source='admin' if v=='set' else 'none',revision=revision+1)
     return r.fulfill(json=dict(mode=mode[0],revision=mode[1],readiness=dict(sandbox='ready' if store['rozetkapay']['configured'] else 'not_configured',missing=[] if store['rozetkapay']['configured'] else ['test_key'],live='disabled'),credentials=store))
    return r.fulfill(json={})
   f=root/path.lstrip('/')
   if not f.is_file() or not f.resolve().is_relative_to(root):return r.fulfill(status=404,body='')
   return r.fulfill(body=f.read_bytes(),content_type=mimetypes.guess_type(str(f))[0] or 'application/octet-stream')
  page.route('**/*',route);page.goto(PAGE)
  return page,store,errors,hits,out,pending
 secret='qa_only_A7sxyw1mswp2n948cxw'
 replacement='qa_only_6okwb5p8e5a2l5wb5k7'
 def no_credential_material(page,hits,console):
  v=page.evaluate('()=>[JSON.stringify(localStorage),JSON.stringify(sessionStorage),document.documentElement.outerHTML,document.body.innerText,document.cookie]')
  for value in v+[item[1] for item in hits]+console:
   assert 'qa_only_user' not in value and secret not in value and replacement not in value, 'fixture exposed outside request body'
 p,st,err,hits,console,response=scope('seller')
 try:
  expect(p.locator('#atab-pay')).to_be_hidden()
  assert p.evaluate('switchAdminTab("pay");!document.getElementById("apanel-pay").hidden')==False
  assert len(hits)==0
  assert p.evaluate("fetch('/api/medar-settings?section=payment').then(r=>r.status)")==403
  assert p.evaluate("""fetch('/api/medar-settings?section=payment',{method:'PATCH',headers:{'Content-Type':'application/json'},body:JSON.stringify({provider:'rozetkapay',operation:'clear',revision:0})}).then(r=>r.status)""")==403
  result(width,'seller has no payment UI; simulated endpoint denies')
 finally:p.close()
 p,st,err,hits,console,response=scope('public')
 try:
  assert p.evaluate("fetch('/api/medar-settings?section=payment').then(r=>r.status)")==403
  assert p.locator('#payment-provider-keys').count()==0
  result(width,'public has no credential UI; simulated endpoint denies')
 finally:p.close()
 p,st,err,hits,console,response=scope('owner')
 try:
  def tab(name):
   if width<960:p.locator('#ms-open').click()
   p.locator('#atab-'+name).click()
  tab('pay')
  pin=lambda k: p.locator(f'#payment-secret-form-{k} [name=password]')
  login=lambda k:p.locator(f'#payment-secret-form-{k} [name=login]')
  login_value='qa_only_user'
  save=lambda k:p.locator(f'#payment-secret-save-{k}')
  clear=lambda k:p.locator(f'#payment-secret-clear-{k}')
  def waitreq(method,count):
   p.wait_for_timeout(130)
   assert len([i for i in hits if i[0]==method])==count, hits
  expect(pin('rozetkapay')).to_be_visible()
  assert pin('rozetkapay').get_attribute('type')=='password'
  assert not pin('rozetkapay').input_value() and not pin('rozetkapay').get_attribute('value')
  assert p.locator('#payment-form input[type=radio][value=live]:not([disabled])').count()==0
  expect(save('rozetkapay')).to_be_disabled()
  expect(clear('rozetkapay')).to_be_disabled()
  assert p.locator('#payment-provider-keys form').count()==1
  expect(p.locator('#payment-secret-status-rozetkapay')).to_contain_text('Не налаштовано')
  expect(p.locator('#payment-form [value=sandbox]')).to_be_disabled()
  result(width,'sandbox is unavailable with no configured credential')
  pin('rozetkapay').fill(secret);expect(save('rozetkapay')).to_be_disabled();login('rozetkapay').fill(login_value);save('rozetkapay').click()
  waitreq('PATCH',1)
  assert login('rozetkapay').input_value()=='' and pin('rozetkapay').input_value()==''
  assert hits[-1][2]==dict(provider='rozetkapay',operation='set',revision=1,login=login_value,password=secret)
  no_credential_material(p,hits,console)
  p.reload();tab('pay');expect(pin('rozetkapay')).to_be_visible();assert login('rozetkapay').input_value()=='' and pin('rozetkapay').input_value()==''
  no_credential_material(p,hits,console)
  result(width,'write-only password, masked, scrubbed after save and reload; request body only')
  login('rozetkapay').fill(login_value);pin('rozetkapay').fill(replacement)
  p.locator('button[aria-controls=settings-delivery]').click()
  p.locator('button[aria-controls=settings-payment]').click()
  assert login('rozetkapay').input_value()=='' and pin('rozetkapay').input_value()=='', 'unsent private input retained after settings subtab switch'
  login('rozetkapay').fill(login_value);pin('rozetkapay').fill(replacement)
  tab('inv')
  tab('pay')
  assert login('rozetkapay').input_value()=='' and pin('rozetkapay').input_value()=='', 'unsent private input retained after admin tab switching'
  result(width,'scrub on both settings and admin tab switching')
  response[0]='conflict';login('rozetkapay').fill(login_value);pin('rozetkapay').fill(replacement);save('rozetkapay').click();waitreq('PATCH',2)
  assert login('rozetkapay').input_value()=='' and pin('rozetkapay').input_value()==''
  no_credential_material(p,hits,console)
  p.locator('#payment-check').click();p.wait_for_timeout(220)
  p.on('dialog',lambda dialog:dialog.accept())
  clear('rozetkapay').click()
  waitreq('PATCH',3)
  assert hits[-1][2]==dict(provider='rozetkapay',operation='clear',revision=2) and st['rozetkapay']['configured']==False
  result(width,'scrub on conflict and confirmed clear')
  expect(pin('rozetkapay')).to_be_visible();assert login('rozetkapay').input_value()=='' and pin('rozetkapay').input_value()==''
  login('rozetkapay').fill(login_value);pin('rozetkapay').fill(replacement);save('rozetkapay').click();waitreq('PATCH',4)
  assert hits[-1][2]==dict(provider='rozetkapay',operation='set',revision=3,login=login_value,password=replacement)
  no_credential_material(p,hits,console)
  p.locator('#payment-form input[type=radio][value=sandbox]').check()
  p.locator('#payment-save').click();waitreq('PATCH',5)
  assert hits[-1][2]=={'mode':'sandbox','revision':1};assert not err,err
  result(width,'only RozetkaPay credential and explicit sandbox enable')
  body=p.locator('#settings-payment').bounding_box(); f=pin('rozetkapay').bounding_box()
  assert f['x']>=0 and f['width']<=body['width'] and f['x']+f['width']<=width+1,(body,f)
  result(width,'payment settings field fits viewport')
 finally:p.close()
with sync_playwright() as p:
 browser=p.chromium.launch(executable_path=os.getenv('CHROMIUM_PATH'),args=['--no-sandbox','--disable-dev-shm-usage'])
 for w in [320,1440]:run(browser,w)
 browser.close()
