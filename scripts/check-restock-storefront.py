"""Verify generated storefront restock wiring with local fixtures; no mail or data is transmitted."""
import json,mimetypes,os,subprocess
from pathlib import Path
from urllib.parse import parse_qs,urlsplit
from playwright.sync_api import expect,sync_playwright
ROOT=Path(__file__).resolve().parents[1]
DIST=ROOT/'.medar-output';HOST='https://medar.invalid'
K=dict(notify='fixture-notify',email='fixture-email',consent='fixture-consent',invalid='fixture-invalid',accepted='fixture-accepted',failed='fixture-failed',
  confirm='fixture-confirm',cancel='fixture-cancel',confirmed='fixture-confirmed',cancelled='fixture-cancelled',invalidLink='fixture-link-invalid')
TOKEN='X'*43;CANCEL='Y'*43;ADDRESS='fixture@local.invalid'
DATA=dict(categories=[dict(id='1',name='Мед')],products=[
  dict(id='prom-1',sku='a',name='Fixture one',categoryId='1',priceMinor=48000,salesUnit='piece',availableUnits=3,inStock=True,imageUrls=[]),
  dict(id='prom-2',sku='b',name='Fixture zero',categoryId='1',priceMinor=48000,salesUnit='piece',availableUnits=0,inStock=False,imageUrls=[]),
  dict(id='prom-3',sku='c',name='Fixture unknown',categoryId='1',priceMinor=48000,salesUnit='piece',availableUnits=None,inStock=False,imageUrls=[])
])
def compiled(fixture):
  html=(DIST/'index.html').read_text()
  assert 'submitPdpWaitlist' not in html and 'pdp-waitlist-contact' not in html and 'ui.pdpWaitlist' not in html
  boot=subprocess.check_output(['node','-p',"require('./scripts/restock-bootstrap.cjs').toString()"],cwd=ROOT).decode().rstrip('\n')
  prefix='('+boot+')(';begin=html.index(prefix)+len(prefix);end=html.index(');</script>',begin)
  assert 'www.gstatic.com' not in html[:begin] and boot in html
  actual=json.loads(html[begin:end])
  if fixture:html=html[:begin]+json.dumps(K)+html[end:]
  return html,(K if fixture else actual)
def run(browser,w,fixture=True):
    html,c=compiled(fixture)
    bridge=subprocess.Popen(['node','scripts/restock-http-bridge.cjs'],cwd=ROOT,stdin=subprocess.PIPE,stdout=subprocess.PIPE,text=True) if os.getenv('MEDAR_RESTOCK_HTTP_BRIDGE')=='1' and c else None
    def backend(**payload):
      bridge.stdin.write(json.dumps(payload)+'\n');bridge.stdin.flush()
      return json.loads(bridge.stdout.readline())
    verify,cancel=TOKEN,CANCEL
    ctx=browser.new_context(viewport={'width':w,'height':855},service_workers='block')
    p=ctx.new_page();p.set_default_timeout(5000);signals=[];errs=[];state={'ready':True,'stock':'out_of_stock','subscribe':202,'link':200};n=0
    p.on('pageerror',lambda e:errs.append(str(e)))
    def stub(r):
      u=urlsplit(r.request.url);q=parse_qs(u.query)
      if u.netloc=='www.gstatic.com':
        return r.fulfill(content_type='application/javascript',body='window.__restockFirstExternal=location.hash;window.__restockExternalEvents=[];window.addEventListener("hashchange",e=>window.__restockExternalEvents.push(e.newURL));')
      if u.netloc!='medar.invalid':return r.abort()
      if u.path=='/':return r.fulfill(content_type='text/html',body=html)
      if u.path=='/api/medar-prom-catalog':return r.fulfill(json=DATA)
      if u.path=='/api/medar-contact':
        raise AssertionError('Never route restock submissions through legacy contacts')
      if u.path=='/api/medar-catalog' and q.get('action',[''])[0].startswith('restock'):
        a=q['action'][0];body=r.request.post_data_json if r.request.post_data else None
        assert verify not in r.request.url and cancel not in r.request.url and ADDRESS not in r.request.url
        signals.append((a,r.request.method,q,body))
        if a=='restock':
          assert q['productId']==['prom-2']
          if bridge:
            answer=backend(method='GET',url=u.path+'?'+u.query,state=state)
            return r.fulfill(status=answer['status'],json=answer['body'])
          return r.fulfill(json=dict(productId='prom-2',availability=state['stock'],subscriptionAvailable=state['ready']))
        if a=='restock-subscribe':
          assert body==dict(productId='prom-2',email=ADDRESS)
          if bridge and state['subscribe']==202:
            answer=backend(method='POST',url=u.path+'?'+u.query,body=body,state=state)
            return r.fulfill(status=answer['status'],json=answer['body'])
          payload={'status':'accepted'} if state['subscribe'] in (200,202) else {'error':'unavailable'}
          return r.fulfill(status=state['subscribe'],json=payload)
        assert q==dict(action=[a]) and r.request.method=='POST'
        assert body==dict(token=verify if a.endswith('confirm') else cancel)
        if bridge:
          answer=backend(method='POST',url=u.path+'?'+u.query,body=body,state=state)
          return r.fulfill(status=answer['status'],json=answer['body'])
        return r.fulfill(status=state['link'],json={'status':'confirmed' if a.endswith('confirm') else 'cancelled'} if state['link']==200 else {'error':'invalid_link'})
      if u.path.startswith('/api/'):return r.fulfill(json={})
      f=(DIST/u.path.lstrip('/')).resolve()
      return r.fulfill(body=f.read_bytes(),content_type=mimetypes.guess_type(f)[0] or 'application/octet-stream') if f.is_relative_to(DIST) and f.is_file() else r.fulfill(status=404)
    ctx.route('**/*',stub)
    def nav(path):
      p.evaluate('hash=>{location.hash=hash}',path)
      expect(p).to_have_url(HOST+'/'+path)
    def counts(op):return sum(a==op for a,*_ in signals)
    try:
      p.goto(HOST+'/#/catalog')
      qview=p.locator('dialog.medar-mini-dialog'); quick=lambda i:p.locator(f'#catalog-grid [data-mini-id="{i}"] [data-mini-action=quick]')
      expect(quick('prom-2')).to_be_visible();assert not signals;n+=1
      if not c:
        quick('prom-2').press('Enter');expect(qview).to_be_visible();expect(qview.locator('.medar-restock-slot')).to_be_hidden()
        p.keyboard.press('Escape');nav('#/product/prom-2');expect(p.locator('#medar-pdp-restock')).to_be_hidden()
        assert not signals;n+=1
        p.goto('about:blank');p.goto(HOST+'/#/restock/confirm/'+TOKEN)
        expect(p).to_have_url(HOST+'/#/restock/confirm');assert TOKEN not in p.evaluate('window.__restockFirstExternal')
        assert not signals;n+=1
        return n
      assert all(k in c for k in K)
      for item in ('prom-1','prom-3'):
        quick(item).press('Enter'); expect(qview).to_be_visible();expect(qview.locator('.medar-restock-slot')).to_be_hidden()
        before=len(signals);p.keyboard.press('Escape');expect(quick(item)).to_be_focused();assert len(signals)==before==0;n+=1
      state['ready']=False
      with p.expect_response(lambda x:'action=restock&' in x.url):quick('prom-2').press('Enter')
      expect(qview.locator('.medar-restock-slot form')).to_have_count(0);assert counts('restock-subscribe')==0;n+=1
      p.keyboard.press('Escape');expect(qview).to_be_hidden()
      state['ready']=True;quick('prom-2').press('Enter');slot=qview.locator('.medar-restock-slot')
      expect(slot.get_by_role('button',name=c['notify'],exact=True)).to_be_visible()
      slot.get_by_role('button',name=c['notify'],exact=True).click();field=slot.get_by_role('textbox')
      expect(field).to_be_focused();expect(field).to_have_value('');expect(slot.get_by_text(c['consent'])).to_be_visible();n+=1
      field.fill(ADDRESS);submit=slot.locator('[type=submit]');submit.focus();p.keyboard.press('Tab')
      expect(qview.get_by_role('button',name='Закрити')).to_be_focused();p.keyboard.press('Shift+Tab');expect(submit).to_be_focused();n+=1
      p.keyboard.press('Escape');expect(quick('prom-2')).to_be_focused();assert not counts('restock-subscribe');n+=1
      nav('#/product/prom-1');expect(p.get_by_role('button',name='Додати у кошик').first).to_be_visible();assert not p.locator('#medar-pdp-restock').count();n+=1
      nav('#/product/prom-3');expect(p.locator('#medar-pdp-restock')).to_be_hidden();n+=1
      nav('#/product/prom-2');slot=p.locator('#medar-pdp-restock')
      expect(slot.get_by_role('button',name=c['notify'])).to_be_visible();before=counts('restock')
      slot.get_by_role('button',name=c['notify']).click();field=slot.get_by_role('textbox');field.fill(ADDRESS);p.evaluate('renderRoute()')
      expect(field).to_have_value(ADDRESS);expect(field).to_be_focused();assert counts('restock')==before;n+=1
      state['subscribe']=200;slot.locator('[type=submit]').click();expect(slot.get_by_text(c['failed'])).to_be_visible();expect(slot.get_by_text(c['accepted'])).to_have_count(0);n+=1
      state['subscribe']=202;slot.locator('[type=submit]').click();expect(slot.get_by_text(c['accepted'])).to_be_visible();expect(slot.get_by_role('textbox')).to_have_count(0);n+=1
      assert p.evaluate("!JSON.stringify([localStorage,sessionStorage]).includes("+json.dumps(ADDRESS)+")");n+=1
      if bridge:
        status=backend(inspect=True);assert status['size']==1 and not status['confirmed'] and not status['cancelled'];n+=1
        nav('#/catalog');nav('#/product/prom-2')
        slot.get_by_role('button',name=c['notify']).click();slot.get_by_role('textbox').fill(ADDRESS);slot.locator('[type=submit]').click()
        expect(slot.get_by_text(c['accepted'])).to_be_visible()
        duplicate=backend(inspect=True);assert duplicate==status;n+=1
        verify,cancel=status['verify'],status['cancel']
      p.goto('about:blank');p.goto(HOST+'/#/restock/confirm/'+verify);host=p.locator('#medar-restock-link')
      expect(p).to_have_url(HOST+'/#/restock/confirm');assert p.evaluate('window.__restockFirstExternal')=='#/restock/confirm'
      expect(host.get_by_role('button',name=c['confirm'])).to_be_visible();assert not counts('restock-confirm');n+=1
      expect(p.locator('meta[name=robots]')).to_have_attribute('content','noindex, nofollow')
      p.evaluate('renderRoute()');expect(host.get_by_role('button',name=c['confirm'])).to_be_visible()
      host.get_by_role('button',name=c['confirm']).evaluate('(b)=>b.click()');assert not counts('restock-confirm')
      host.get_by_role('button',name=c['confirm']).click();expect(host.get_by_text(c['confirmed'])).to_be_visible();assert counts('restock-confirm')==1;n+=1
      p.reload();expect(host.get_by_text(c['invalidLink'])).to_be_visible();assert counts('restock-confirm')==1;n+=1
      p.evaluate("fragment=>location.hash=fragment",'#/restock/cancel/'+cancel)
      expect(p).to_have_url(HOST+'/#/restock/cancel');expect(host.get_by_role('button',name=c['cancel'])).to_be_visible()
      assert not counts('restock-cancel') and not any(cancel in x for x in p.evaluate('window.__restockExternalEvents'));n+=1
      host.get_by_role('button',name=c['cancel']).click();expect(host.get_by_text(c['cancelled'])).to_be_visible()
      assert counts('restock-cancel')==1;n+=1
      if bridge:
        done=backend(inspect=True);assert done['size']==1 and done['confirmed'] and done['cancelled'];n+=1
      assert p.evaluate('document.documentElement.scrollWidth<=innerWidth+1') and not errs,errs
      return n
    finally:
      ctx.close()
      if bridge:bridge.stdin.close();bridge.wait(timeout=5)
if __name__=='__main__':
  with sync_playwright() as pw:
    b=pw.chromium.launch(executable_path=os.environ.get('CHROMIUM_PATH') or None,args=['--no-sandbox','--disable-dev-shm-usage'])
    try:print(sum(run(b,w,f) for w in (320,390,1440) for f in (True,False)),'generated storefront restock browser checks passed')
    finally:b.close()
