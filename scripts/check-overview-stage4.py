"""Read-only Chromium checks for private Overview using synthetic staff/project data."""
import copy,mimetypes,os,subprocess
from pathlib import Path
from urllib.parse import parse_qs,urlsplit
from playwright.sync_api import Error, sync_playwright,expect
ROOT=Path(__file__).resolve().parents[1];HOST='https://medar.invalid'
MODEL=dict(mode='sandbox',range=dict(days=1,startDay='2026-12-19',endDay='2026-12-19',startsAt='2026-12-18T22:00:00Z',endsBefore='2026-12-19T22:00:00Z',timeZone='Europe/Kyiv'),
    webCreated=dict(pickupCount=1,cardCount=2,deliveryCount=3,orderCount=6),channels=dict(issuedPickupCount=2,recordedPosCount=4),
    attention=dict(newPickupCount=0,readyPickupCount=3,pendingReviewCount=0),realRevenueMinor=None,realProfitMinor=None,
    popular=[dict(productId='Legacy_2026',name='SKU <b>fixture</b>',salesUnit='piece',receiptCount=4,quantity=8),dict(productId='medar-old-11',name='SKU Z',salesUnit='100g',receiptCount=2,quantity=7)])
RENDER="""const {handlerFactory}=require('./api/medar-admin');
const [variant,role]=process.argv.slice(1),o='38ae7102-4eaf-4dc6-b4a5-0af2ea0aba4b',s='90fe5970-cdd6-4265-b85d-eb2d12a826c7';
const env={SUPABASE_URL:'https://medar-fixture.supabase.co',SUPABASE_PUBLISHABLE_KEY:'sb_publishable_fixture',
 MEDAR_OWNER_IDS:o,MEDAR_SELLER_IDS:s,MEDAR_CRM_PICKUP_ENABLED:'true',MEDAR_CONTACT_ENABLED:'true',
 MEDAR_CRM_CUSTOMERS_ENABLED:'true',MEDAR_CRM_GIFTS_ENABLED:'true',MEDAR_CRM_POS_ENABLED:'true',MEDAR_CHECKOUT_MODE:'sandbox'};
if(variant!=='off')env.MEDAR_CRM_OVERVIEW_ENABLED='true';
if(variant==='rollback')env.MEDAR_CRM_OVERVIEW_DISABLED='true';
const auth=async url=>{if(url!=='https://medar-fixture.supabase.co/auth/v1/user')throw Error('unexpected fetch');
 return {ok:true,status:200,json:async()=>({id:role==='owner'?o:s,email_confirmed_at:'fixture'})};};
let code,html;const res={setHeader(){},set statusCode(v){code=v;},end(v){html=v}};
(async()=>{await handlerFactory(env,auth)({method:'GET',headers:role==='anonymous'?{}:{cookie:'__Host-medar-session=a.b.c'}},res);
 if(code!==200||!html)throw Error('admin '+code);process.stdout.write(html);})().catch(e=>{console.error(e);process.exitCode=1;});"""
def render(mode,role):
    return subprocess.check_output(['node','-e',RENDER,mode,role],cwd=ROOT).decode()
def rollout():
    for role in ('owner','seller'):
        off=render('off',role);back=render('rollback',role);on=render('on',role)
        assert off==back and 'data-overview-stage4=' not in off and 'data-overview-stage4=' in on
        for k in ('id="apanel-overview"','id="apanel-pos"','id="apanel-gifts"','id="crm-contact-inbox"','id="s2-directory"'):assert off.count(k)==on.count(k)==1
        for word in ['Видано самовивозом','Записано в касі','Нові самовивози','Готові до видачі','Відгуки на перевірці','Чеки']:assert word in on
    assert 'data-overview-stage4=' not in render('on','anonymous')
    return 3
def run(browser,w,role,active=True):
    html=render('on' if active else 'off',role)
    ctx=browser.new_context(viewport={'width':w,'height':850},service_workers='block')
    page=ctx.new_page();events=[];requests=[];delayed=[];errors=[];mode='success';n=0
    page.on('pageerror',lambda e:errors.append(str(e)))
    def route(r):
      u=urlsplit(r.request.url);q=parse_qs(u.query);action=q.get('action',[''])[0]
      if u.netloc!='medar.invalid':return r.abort()
      if u.path=='/admin.html':return r.fulfill(content_type='text/html',body=html)
      if action=='order-metrics':
        events.append(action)
        return r.fulfill(json=dict(mode='sandbox',day='2026-12-19',orderCount=12,pickupCount=5,cardCount=4,deliveryCount=3,realRevenueMinor=None))
      if action=='overview':
        day=int(q.get('days',['0'])[0])
        events.append(action);requests.append(day)
        assert r.request.method=='GET' and day in (1,7,30) and q==dict(action=['overview'],days=[str(day)])
        if mode=='delayed' and day==7:
          delayed.append(r);return
        if mode=='unavailable':return r.fulfill(status=503,json={'error':'unavailable'})
        if mode=='denied':return r.fulfill(status=401,json={'error':'unauthorized'})
        f=copy.deepcopy(MODEL)
        if day!=1 and mode!='wrong-period':
          start,iso=({7:('2026-12-13','2026-12-12T22:00:00Z'),30:('2026-11-20','2026-11-19T22:00:00Z')})[day]
          f['range'].update(days=day,startDay=start,startsAt=iso)
          f['webCreated'].update(pickupCount=day,orderCount=day+5)
        if role=='seller':f['attention']['pendingReviewCount']=None
        if mode=='malformed':f['realRevenueMinor']=12345
        if mode=='zero':
          f.update(webCreated=dict(pickupCount=0,cardCount=0,deliveryCount=0,orderCount=0),channels=dict(issuedPickupCount=0,recordedPosCount=0),popular=[])
        return r.fulfill(json=f)
      if u.path.startswith('/api/'):return r.fulfill(json={'products':[],'categories':[],'orders':[],'adjustments':[],'nextBefore':None})
      f=(ROOT/u.path.lstrip('/')).resolve()
      return r.fulfill(body=f.read_bytes(),content_type=mimetypes.guess_type(f)[0] or 'application/octet-stream') if f.is_relative_to(ROOT) and f.is_file() else r.fulfill(status=404)
    ctx.route('**/*',route)
    page.goto(HOST+'/admin.html')
    try:
      page.wait_for_function("document.getElementById('kpi-ord').textContent.includes('12')")
      assert 'overview' not in events;n+=1
      pane=page.locator('#apanel-overview');count=pane.locator('#overview-order-count');scope=pane.locator('#overview-metric-scope')
      action=pane.locator('#overview-attention-body');popular=pane.locator('#overview-popular-body');channels=pane.locator('#overview-channels-body')
      def show():page.evaluate("switchAdminTab('overview')")
      def hide():page.evaluate("switchAdminTab('inv')")
      show()
      if active:
        expect(count).to_have_text('6');expect(scope).to_have_text('Тестовий режим · 19.12.2026')
        expect(channels).to_contain_text('Видано самовивозом');expect(channels).to_contain_text('2 (33%)')
        expect(channels).to_contain_text('Записано в касі');expect(channels).to_contain_text('4 (67%)');n+=1
        expect(action).to_contain_text('Нові самовивози');expect(action.locator('li').first).to_contain_text('0');n+=1
        if role=='owner':expect(action.locator('li').last).to_contain_text('Відгуки на перевірці');expect(action.locator('li').last).to_contain_text('0')
        else:expect(action).not_to_contain_text('Відгуки на перевірці')
        n+=1
        expect(popular).to_contain_text('SKU <b>fixture</b>');expect(popular).to_contain_text('Чеки: 4');assert not popular.locator('b').count();n+=1
        if role=='owner':expect(pane.locator('#overview-revenue .moverview-value')).to_have_text('—')
        else:expect(pane.locator('#overview-revenue')).to_be_hidden()
        n+=1
        assert page.evaluate('document.documentElement.scrollWidth<=innerWidth');n+=1
        period=pane.locator('#overview-period')
        today=period.get_by_role('button',name='Сьогодні')
        week=period.get_by_role('button',name='7 днів')
        month=period.get_by_role('button',name='30 днів')
        expect(today).to_have_attribute('aria-pressed','true')
        week.click();expect(count).to_have_text('12');expect(week).to_have_attribute('aria-pressed','true')
        expect(scope).to_have_text('Тестовий режим · 13.12.2026 – 19.12.2026')
        month.focus();month.press('Enter');expect(count).to_have_text('35');expect(month).to_have_attribute('aria-pressed','true')
        expect(scope).to_have_text('Тестовий режим · 20.11.2026 – 19.12.2026')
        assert requests[-3:]==[1,7,30];n+=2
        mode='wrong-period';week.click();expect(pane).not_to_have_attribute('aria-busy','true');expect(count).to_have_text('—');n+=1
        mode='success';today.click();expect(count).to_have_text('6')
        mode='delayed'
        with page.expect_request(lambda r:'action=overview&days=7' in r.url):week.click()
        month.click();expect(count).to_have_text('35');assert delayed
        try:delayed.pop().fulfill(json=MODEL)
        except Error:pass # Aborted by the new range; no stale response may paint.
        expect(count).to_have_text('35');expect(month).to_have_attribute('aria-pressed','true');n+=1
        mode='success';today.click();expect(count).to_have_text('6')
        for m in ('unavailable','malformed','denied'):
          hide();mode=m
          with page.expect_response(lambda r:'action=overview' in r.url) as observed:show()
          assert observed.value.status=={'unavailable':503,'malformed':200,'denied':401}[m]
          expect(pane).not_to_have_attribute('aria-busy','true')
          expect(count).to_have_text('—');expect(scope).to_have_text('Немає даних')
          expect(action).to_have_text('Немає даних');expect(popular).to_have_text('Немає даних');expect(channels).to_have_text('Немає даних');n+=1
        hide();mode='zero';show();expect(count).to_have_text('0');expect(channels.locator('strong')).to_have_text(['0','0']);expect(popular).to_have_text('Немає даних');n+=1
      else:
        expect(pane.locator('#overview-period')).to_have_count(0)
        expect(count).to_have_text('12');expect(action).to_have_text('Немає даних');expect(popular).to_have_text('Немає даних')
        expect(channels).to_contain_text('Картка онлайн');assert 'overview' not in events;n+=1
      assert not errors,errors
    finally:ctx.close()
    return n
if __name__=='__main__':
  print(rollout(),'overview route and rollback checks passed')
  with sync_playwright() as pw:
    b=pw.chromium.launch(executable_path=os.getenv('CHROMIUM_PATH'),args=['--no-sandbox','--disable-dev-shm-usage'])
    try:print(sum(run(b,w,r,a) for w in (320,390,1440) for r in ('owner','seller') for a in (True,False)),'overview browser checks passed')
    finally:b.close()
