"""Local gift draft UI smoke using intercepted synthetic staff, catalogue and HTTP."""
import mimetypes,os,subprocess
from pathlib import Path
from urllib.parse import parse_qs,urlsplit
from playwright.sync_api import sync_playwright,expect
ROOT=Path(__file__).resolve().parents[1]
HOST='https://medar.invalid'
A='38ae7102-4eaf-4dc6-b4a5-0af2ea0aba4b';B='90fe5970-cdd6-4265-b85d-eb2d12a826c7';C='cedb978e-fb4a-4101-8465-08e3e3bc8b36'
NOW='2026-12-19T08:45:00Z'
RENDER="""const {handlerFactory}=require('./api/medar-admin');
const [mode,role]=process.argv.slice(1),o='38ae7102-4eaf-4dc6-b4a5-0af2ea0aba4b',s='90fe5970-cdd6-4265-b85d-eb2d12a826c7';
const env={SUPABASE_URL:'https://medar-fixture.supabase.co',SUPABASE_PUBLISHABLE_KEY:'sb_publishable_fixture',
 MEDAR_OWNER_IDS:o,MEDAR_SELLER_IDS:s,MEDAR_CRM_PICKUP_ENABLED:'true',MEDAR_CONTACT_ENABLED:'true',MEDAR_CRM_CUSTOMERS_ENABLED:'true'};
if(mode!=='off')env.MEDAR_CRM_GIFTS_ENABLED='true';
if(mode==='rollback')env.MEDAR_CRM_GIFTS_DISABLED='true';
const auth=async url=>{if(url!=='https://medar-fixture.supabase.co/auth/v1/user')throw Error('unexpected fetch');
 return {ok:true,status:200,json:async()=>({id:role==='owner'?o:s,email_confirmed_at:'fixture'})};};
let code,html;const res={setHeader(){},set statusCode(v){code=v;},end(v){html=v}};
(async()=>{await handlerFactory(env,auth)({method:'GET',headers:role==='anonymous'?{}:{cookie:'__Host-medar-session=a.b.c'}},res);
 if(code!==200||!html)throw Error('admin '+code);process.stdout.write(html);})().catch(e=>{console.error(e);process.exitCode=1;});"""
def render(mode,role):
    return subprocess.check_output(['node','-e',RENDER,mode,role],cwd=ROOT).decode()
def guards():
    for role in ('owner','seller'):
        a=render('off',role);b=render('rollback',role);c=render('on',role)
        assert a==b and 'id="apanel-gifts"' not in a and 'id="apanel-gifts"' in c
        assert 'aria-controls="apanel-gifts"' in c and 'gift-draft-model.js' in c
        for j in ['Склад набору','Можна зібрати','Додати складник','Збережено як чернетку. Залишки не змінено.','Набір змінився. Оновіть картку.']:assert j in c
        for k in ('id="apanel-inv"','id="apanel-pos"','id="crm-contact-inbox"','id="s2-directory"'):assert a.count(k)==c.count(k)==1
    assert 'id="apanel-gifts"' not in render('on','anonymous')
    return 3
def specs(browser,width,role):
    html=render('on',role)
    ctx=browser.new_context(viewport={'width':width,'height':850},service_workers='block')
    p=ctx.new_page();events=[];page_errors=[];n=0
    state={'scope':'s'*43,'available':True,'write':True,'reply':'success','added':None}
    p.on('pageerror',lambda e:page_errors.append(str(e)))
    def co(prod,name,unit,availability,qty=1):return dict(productId=prod,name=name,salesUnit=unit,availableUnits=availability,quantity=qty)
    known=[co('prom-3','Компонент zero','100g',0,2)]
    unknown=[co('prom-5','Компонент unknown','kilogram',None,1)]
    fixture=[
      dict(id=A,name='Чернетка zero',revision=1,sequence=10,updatedAt=NOW,capacity=0,components=known),
      dict(id=B,name='Чернетка unknown',revision=1,sequence=9,updatedAt=NOW,capacity=None,components=unknown)]
    base_skus=[co('prom-3','Компонент zero','100g',0),co('prom-4','Компонент new','piece',5)]
    def mock(route):
      u=urlsplit(route.request.url)
      if u.netloc!='medar.invalid':return route.abort()
      if u.path=='/admin.html':return route.fulfill(content_type='text/html',body=html)
      q=parse_qs(u.query);a=q.get('action',[''])[0]
      if a.startswith('gift-'):
        method=route.request.method;j=route.request.post_data_json if route.request.post_data else None
        h=route.request.headers.get('x-medar-gift-scope');events.append((a,method,q,j,h))
        def ok(x,code=200):return route.fulfill(status=code,json=x)
        if a=='gift-status':return ok(dict(enabled=True,available=state['available'],canWrite=state['write'],scope=state['scope']))
        all_items=([state['added']] if state['added'] else [])+fixture
        if a=='gift-recipes':return ok(dict(recipes=[{k:v for k,v in r.items() if k!='components'} for r in all_items],nextBefore=None))
        if a=='gift-recipe':return ok(dict(recipe=next(r for r in all_items if r['id']==q['id'][0])))
        if a=='gift-skus':
          assert method=='GET'
          ss=base_skus if 'q' not in q else [x for x in base_skus if q['q'][0] in x['name']]
          return ok(dict(items=[{k:v for k,v in x.items() if k!='quantity'} for x in ss],nextBefore=None))
        assert a=='gift-save' and method=='POST' and role=='owner' and set(q)=={'action'}
        if h!=state['scope']:return ok({'error':'staff_changed'},409)
        if state['reply']=='timeout':return route.abort('timedout')
        if state['reply']=='malformed':return ok({'created':True,'id':C,'revision':2},201)
        if state['reply']=='conflict':return ok({'error':'conflict'},409)
        if state['reply']=='unsupported':return ok({'error':'unsupported_item'},422)
        if 'id' in j:
          x=next(r for r in all_items if r['id']==j['id']);x.update(name=j['name'],revision=j['revision']+1)
        else:
          c=[{**next(x for x in base_skus if x['productId']==l['productId']),**l} for l in j['components']]
          x=dict(id=C,name=j['name'],sequence=11,revision=1,updatedAt=NOW,components=c,capacity=min(z['availableUnits']//z['quantity'] for z in c))
          state['added']=x
        replay=state['reply']=='replay'
        return ok(dict(created=not replay,id=x['id'],revision=x['revision']),200 if replay else 201)
      if u.path.startswith('/api/'):return route.fulfill(json={'products':[],'categories':[],'orders':[],'adjustments':[],'nextBefore':None})
      f=(ROOT/u.path.lstrip('/')).resolve()
      return route.fulfill(body=f.read_bytes(),content_type=mimetypes.guess_type(f)[0] or 'application/octet-stream') if f.is_relative_to(ROOT) and f.is_file() else route.fulfill(status=404)
    ctx.route('**/*',mock)
    p.goto(HOST+'/admin.html')
    try:
        pane=p.locator('#apanel-gifts');d=pane.locator('[data-detail]');list_=pane.locator('[data-list]')
        expect(pane).to_be_hidden();assert not events;n+=1
        p.evaluate("switchAdminTab('bom')")
        expect(pane).to_be_visible();expect(p.locator('#apanel-inv')).to_be_hidden();expect(p.locator('#atab-bom')).to_have_attribute('aria-current','page');n+=1
        expect(list_.get_by_role('button')).to_have_count(2);expect(list_).to_contain_text('Можна зібрати: 0');expect(list_).to_contain_text('Можна зібрати: Немає актуальних даних');n+=1
        list_.get_by_text('Чернетка unknown').click();expect(d).to_contain_text('Можна зібрати: Немає актуальних даних')
        expect(d).to_contain_text('1 кг');expect(d).not_to_contain_text('Можна зібрати: 0');n+=1
        d.get_by_role('button',name='Закрити').click();expect(d).to_be_hidden()
        assert p.evaluate('document.activeElement.dataset.key')==B;n+=1
        list_.get_by_text('Чернетка zero').click();expect(d).to_contain_text('2 100 г');expect(d).to_contain_text('Можна зібрати: 0');n+=1
        status=pane.locator('[data-feedback]')
        if role=='owner':
            d.get_by_role('button',name='Редагувати').click()
            d.get_by_label('Пошук').fill('new');d.get_by_label('Пошук').press('Enter')
            expect(d.get_by_label('Товар / SKU').locator('option')).to_have_count(1)
            assert any(a=='gift-skus' and q.get('q')==['new'] for a,_,q,_,_ in events);n+=1
            state['reply']='conflict';d.get_by_role('button',name='Зберегти чернетку').click()
            expect(d).to_contain_text('Набір змінився. Оновіть картку.');expect(status).not_to_contain_text('Збережено');n+=1
            d.get_by_role('button',name='Оновити').click();expect(d).to_contain_text('2 100 г');n+=1
            pane.locator('[data-new]').click();d.get_by_label('Назва').fill('Нова локальна чернетка');d.get_by_label('Товар / SKU').select_option('prom-4')
            d.get_by_role('button',name='Додати складник').click();expect(d.get_by_label('Кількість')).to_be_focused();d.get_by_label('Кількість').fill('2')
            assert d.get_by_label('Товар / SKU').locator("option[value='prom-4']").count()==0;n+=1
            state['reply']='malformed';d.get_by_role('button',name='Зберегти чернетку').click()
            expect(d).to_contain_text('Спробуйте ще раз.');expect(status).not_to_contain_text('Збережено')
            last=[e for e in events if e[0]=='gift-save'][-1];assert last[3]['components']==[dict(productId='prom-4',salesUnit='piece',quantity=2)] and last[4]==state['scope'];n+=1
            state['reply']='timeout';d.get_by_role('button',name='Спробувати ще раз').click()
            expect(d).to_contain_text('Спробуйте ще раз.');expect(status).not_to_contain_text('Збережено')
            assert last==[e for e in events if e[0]=='gift-save'][-1];n+=1
            state['reply']='replay';d.get_by_role('button',name='Спробувати ще раз').click()
            expect(status).to_have_text('Збережено як чернетку. Залишки не змінено.');expect(d).to_contain_text('Можна зібрати: 2')
            assert last==[e for e in events if e[0]=='gift-save'][-1];n+=1
            d.get_by_role('button',name='Редагувати').click();state['scope']='n'*43;state['reply']='success'
            d.get_by_role('button',name='Зберегти чернетку').click();expect(d).to_be_hidden();expect(list_.get_by_role('button')).to_have_count(3)
            assert [e for e in events if e[0]=='gift-save'][-1][4]=='s'*43;n+=1
        else:
            expect(pane.locator('[data-new]')).to_be_hidden();assert d.get_by_role('button',name='Редагувати').count()==0
            assert {'gift-save','gift-skus'}.isdisjoint([e[0] for e in events]);n+=1
        assert p.evaluate('document.documentElement.scrollWidth<=innerWidth'),f'overflow at {width}';n+=1
        p.evaluate("switchAdminTab('inv')");expect(pane).to_be_hidden();expect(p.locator('#apanel-inv')).to_be_visible();n+=1
        state['available']=False;before=len(events);p.evaluate("switchAdminTab('bom')")
        expect(pane.locator('[data-list-state]')).to_have_text('Немає актуальних даних')
        expect(pane.locator('[data-new]')).to_be_hidden();assert [e[0] for e in events[before:]]==['gift-status'];n+=1
        state['available']=True;state['write']=False
        pane.locator('[data-refresh]').click();expect(list_.get_by_text('Чернетка zero')).to_be_visible()
        expect(pane.locator('[data-new]')).to_be_hidden();list_.get_by_text('Чернетка zero').click()
        expect(d).to_contain_text('Можна зібрати: 0');assert not d.get_by_role('button',name='Редагувати').count();n+=1
        assert not page_errors,page_errors
        assert p.evaluate("!JSON.stringify([localStorage,sessionStorage]).includes('Нова локальна чернетка')")
    finally:ctx.close()
    return n

if __name__=='__main__':
    print(guards(),'gift route and rollback checks passed')
    with sync_playwright() as pw:
        b=pw.chromium.launch(executable_path=os.getenv('CHROMIUM_PATH'),args=['--no-sandbox','--disable-dev-shm-usage'])
        try:print(sum(specs(b,w,r) for w in (320,390,1440) for r in ('owner','seller')),'gift UI checks passed')
        finally:b.close()
