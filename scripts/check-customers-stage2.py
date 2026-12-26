"""Compiled private Medar panel with isolated synthetic staff and fictional data. No external services."""
import os,json,mimetypes,subprocess
from pathlib import Path
from urllib.parse import urlsplit,parse_qs
from playwright.sync_api import sync_playwright,expect
ROOT=Path(__file__).resolve().parents[1];H='https://medar.invalid'
U='15e7fd4b-bf4b-40fc-b54b-c128bb18007f';M='91666b99-91f2-4cb7-a88b-8eae9f85d4ce';N='80ed666e-cbbb-4824-9827-cb03d1a55a3b';O='35612c51-ae68-4a64-be03-f72ca03790e5'
P2='9734db37-4333-4794-95e3-dc61943b8e9c'
D='2026-12-10T09:00:00Z';SECRET='+380000000111';UPDATED='+380000000222'
MANUAL='Додані вручну';NOTES='Внутрішні нотатки';ADD_NOTE='Додати нотатку';CONFLICT='Запис змінився. Оновіть картку.'
RENDER="""const {handlerFactory}=require('./api/medar-admin');
const o='35612c51-ae68-4a64-be03-f72ca03790e5',s='91666b99-91f2-4cb7-a88b-8eae9f85d4ce',mode=process.argv[3];
const env={SUPABASE_URL:'https://medar-test.supabase.co',SUPABASE_PUBLISHABLE_KEY:'sb_publishable_fixture',MEDAR_OWNER_IDS:o,MEDAR_SELLER_IDS:s,MEDAR_CRM_PICKUP_ENABLED:process.argv[2],MEDAR_CONTACT_ENABLED:process.argv[4]};
if(mode==='enabled'||mode==='rollback'||mode==='untrusted-disable-string')env.MEDAR_CRM_CUSTOMERS_ENABLED='true';
if(mode==='rollback')env.MEDAR_CRM_CUSTOMERS_DISABLED='true';
if(mode==='untrusted-disable-string')env.MEDAR_CRM_CUSTOMERS_DISABLED='TRUE';
if(mode==='untrusted-enable-string')env.MEDAR_CRM_CUSTOMERS_ENABLED='TRUE';
let status,body;
const res={setHeader(){},set statusCode(v){status=v;},end(v){body=v;}};
const auth=async url=>{
 if(url!=='https://medar-test.supabase.co/auth/v1/user')throw Error('unexpected URL');
 return {ok:true,status:200,json:async()=>({id:process.argv[1]==='owner'?o:s,email_confirmed_at:'date'})};
};
(async()=>{await handlerFactory(env,auth)({method:'GET',headers:process.argv[1]==='anonymous'?{}:{cookie:'__Host-medar-session=test.payload.signature'}},res);if(status!==200||!body)throw Error('admin '+status);process.stdout.write(body);})().catch(e=>{console.error(e);process.exitCode=1;});"""
def render(role,pickup,mode='enabled',contact='true'):
    return subprocess.check_output(['node','-e',RENDER,role,pickup,mode,contact],cwd=ROOT).decode()
def rollout_checks():
    n=0
    for pickup in ('true','false'):
        for contact in ('true','false'):
            for role in ('owner','seller'):
                old=render(role,pickup,'off',contact)
                replacement=render(role,pickup,'enabled',contact)
                assert render(role,pickup,'rollback',contact)==old
                assert render(role,pickup,'untrusted-enable-string',contact)==old
                assert render(role,pickup,'untrusted-disable-string',contact)==replacement
                assert replacement.count('id="s2-directory"')==1 and 'id="s2-directory"' not in old
                assert ('/admin-preview/crm-customers.js?' in old)==(pickup=='true')
                assert '/admin-preview/crm-customers.js?' not in replacement
                assert '/admin-preview/crm-customers-stage2.js' not in old
                assert replacement.count('id="crm-contact-inbox"')==(1 if contact=='true' else 0)
                if contact=='true':
                    start='<details id="crm-contact-inbox">'
                    assert old.split(start,1)[1].split('</details>',1)[0]==replacement.split(start,1)[1].split('</details>',1)[0]
                for copy in (MANUAL,NOTES,ADD_NOTE,CONFLICT):assert copy in replacement and copy not in old
                n+=1
    assert 'id="s2-directory"' not in render('anonymous','true')
    subprocess.run(['node','-e',"""const f=require('./server/medar-admin-customers-panel');const s='fixture unchanged';if(f(s,true,{})!==s)throw Error('missing copy');"""],cwd=ROOT,check=True)
    return n+2
def run(b,w,role):
    html=render(role,'true' if role=='owner' else 'false')
    ctx=b.new_context(viewport={'width':w,'height':850},service_workers='block');p=ctx.new_page();events=[];errors=[];state={'scope':'m'*43,'available':True,'writable':True,'reply':'success','phone':SECRET,'name':'Зразок Мануальний','rev':1,'notes':[]};n=0
    state['paging']=False
    def record(src,full=False):
        c={'id':M if src=='manual' else U,'source':src,'name':state['name'] if src=='manual' else 'Зразок Самовивіз','orderCount':0 if src=='manual' else 1,'lastOrderAt':None if src=='manual' else D,'revision':state['rev'] if src=='manual' else 1}
        c['phone' if full else 'phoneLast4']=state['phone'] if full else state['phone'][-4:]
        return c
    def mock(route):
        req=route.request;url=urlsplit(req.url)
        if url.netloc!='medar.invalid':return route.abort()
        assert SECRET.lstrip('+') not in req.url and 'example.invalid' not in req.url
        q=parse_qs(url.query);a=q.get('action',[None])[0];j=req.post_data_json if req.post_data else None
        if url.path=='/admin.html':return route.fulfill(content_type='text/html',body=html)
        if a and (a.startswith('crm-customer') or a in ['customers','customer-history']):
            events.append((a,req.method,j,q))
            def satisfy(x,code=200):return route.fulfill(status=code,json=x)
            if a=='crm-customers-status':return satisfy({'enabled':True,'available':state['available'],'canWrite':role=='owner' and state['writable'],'scope':state['scope']})
            if a=='crm-customer-search':
                assert req.method=='POST' and set(q)=={'action'}
                if state['paging'] and j['source']=='manual' and j.get('query')=='Зразок':
                    cursor=j.get('before')
                    page={'customers':[record('manual')],'nextBefore':None} if cursor else {
                        'customers':[dict(record('manual'),id=P2,name='Зразок Перший',phoneLast4='2222')],
                        'nextBefore':10}
                    return satisfy(page)
                return satisfy({'customers':[record(j['source'])],'nextBefore':None})
            if a=='crm-customer-detail':
                src=q['source'][0];assert q['id'][0]==(M if src=='manual' else U)
                return satisfy({'customer':record(src,True),'notes':state['notes'] if src=='manual' else [],'nextBefore':None})
            if a=='crm-customer-history':
                assert q['id']==[U]
                return satisfy({'orders':[{'id':O,'number':'M-123','state':'issued','mode':'sandbox','createdAt':D,'totalMinor':10000,'lines':[{'productId':'prom-1','variantIndex':0,'quantity':1,'salesUnit':'piece','name':'Мед'}]}],'nextBefore':None})
            assert a in ['crm-customer-update','crm-customer-create','crm-customer-note'],a
            assert role=='owner'
            if req.headers.get('x-medar-customer-scope')!=state['scope']:return satisfy({'error':'staff_changed'},409)
            if state['reply']=='timeout':return route.abort('timedout')
            if state['reply']=='conflict':return satisfy({'error':'conflict'},409)
            replay=state['reply']=='replay'
            if a.endswith('note'):
                state['notes']=[{'id':N,'body':j['body'],'sequence':4,'createdAt':D,'authorRole':'owner'}];note=N
            else:
                state['name']=j['name'];state['phone']=j['phone'];note=None
            state['rev']+=1
            return satisfy({'created':not replay,'id':M,'source':'manual','revision':state['rev'],'noteId':note},200 if replay else 201)
        if url.path.startswith('/api/'):return route.fulfill(json={'products':[],'categories':[],'orders':[],'adjustments':[],'nextBefore':None})
        f=(ROOT/url.path.lstrip('/')).resolve()
        return route.fulfill(body=f.read_bytes(),content_type=mimetypes.guess_type(str(f))[0] or 'application/octet-stream') if f.is_relative_to(ROOT) and f.is_file() else route.fulfill(status=404)
    ctx.route('**/*',mock);p.on('pageerror',lambda e:errors.append(str(e)));p.goto(H+'/admin.html')
    try:
        def navigate(label):
            if p.locator('#ms-open').is_visible():
                p.locator('#ms-open').click()
            p.get_by_role('button',name=label,exact=True).click()
        navigate('Замовлення')
        expect(p.locator('#apanel-ord')).to_be_visible()
        expect(p.locator('#crm-customers')).to_be_hidden()
        expect(p.locator('#crm-contact-inbox')).to_be_hidden()
        assert not events, "opening Orders must not fetch customer data"
        orders_url=p.url
        navigate('Клієнти')
        expect(p.locator('#apanel-ord')).to_be_hidden()
        expect(p.locator('#crm-customers')).to_be_visible()
        expect(p.locator('#ms-crumb-tab')).to_have_text('Клієнти')
        customer_url=p.url
        assert orders_url!=customer_url
        n+=1
        d=p.locator('#s2-directory');lst=d.locator('[data-list]');card=d.locator('[data-card]');q=d.locator('[data-search] input')
        expect(lst.locator('button[data-id]')).to_have_count(1);expect(lst).not_to_contain_text(SECRET);assert not any(a in ['customers','customer-history'] for a,*_ in events);n+=1
        assert p.locator('#crm-contact-inbox').count()==1 and p.locator('#crm-contact-inbox').get_attribute('open') is None;n+=1
        before=len(events);q.fill('З');d.locator('[data-search] button').click();assert len(events)==before;n+=1
        q.fill(SECRET[3:]);d.locator('[data-search] button').click();expect(lst.locator('button[data-id]')).to_have_count(1);assert any(a=='crm-customer-search' and j.get('query')==SECRET for a,_,j,_ in events);n+=1
        lst.locator('button[data-id]').click();expect(card).to_contain_text(SECRET);expect(card).to_contain_text('M-123');assert not card.get_by_text('Редагувати').count();n+=1
        expect(d.locator('[data-source=manual]')).to_have_text(MANUAL)
        d.locator('[data-source=manual]').click();expect(lst).to_contain_text('Зразок Мануальний');expect(card).to_be_hidden();expect(q).to_have_value('');n+=1
        lst.locator('button[data-id]').click();expect(card).to_contain_text(SECRET);expect(card).not_to_contain_text('M-123');n+=1
        if role=='owner':
            state['paging']=True
            q.fill('Зразок');d.locator('[data-search] button').click()
            expect(lst.locator('button[data-id]')).to_have_count(1)
            expect(lst.get_by_role('button',name='Зразок Перший',exact=False)).to_be_visible()
            expect(d.locator('[data-more]')).to_be_visible()
            d.locator('[data-more]').click()
            selected=lst.locator('[data-id="'+M+'"]')
            expect(lst.locator('button[data-id]')).to_have_count(2);selected.click()
            expect(card).to_contain_text(SECRET)
            searches=sum(a=='crm-customer-search' for a,*_ in events)
            card.get_by_role('button',name='Редагувати').click();card.get_by_label('Покупець').fill('Зразок Із Варіанта');card.get_by_label('Телефон').fill('0000000222')
            state['reply']='timeout';card.get_by_role('button',name='Зберегти').click();expect(card).to_contain_text('Спробуйте ще раз.');first=[j for a,_,j,_ in events if a=='crm-customer-update'][-1];n+=1
            state['reply']='replay';card.get_by_role('button',name='Зберегти').click();expect(card.get_by_role('heading',name='Зразок Із Варіанта')).to_be_visible();assert first==[j for a,_,j,_ in events if a=='crm-customer-update'][-1];n+=1
            expect(q).to_have_value('Зразок');expect(lst.locator('button[data-id]')).to_have_count(2)
            expect(selected).to_contain_text('Зразок Із Варіанта');expect(selected).to_contain_text('••• 0222')
            expect(selected).not_to_contain_text(UPDATED);expect(selected).not_to_contain_text(SECRET)
            expect(selected).to_have_attribute('aria-expanded','true')
            assert card.evaluate("c=>c.parentElement.matches('.s2-columns')")
            assert searches==sum(a=='crm-customer-search' for a,*_ in events);n+=1
            card.get_by_role('button',name=ADD_NOTE).click();card.get_by_label(NOTES).fill('Рядок <приклад>');state['reply']='success';card.get_by_role('button',name='Зберегти').click();expect(card).to_contain_text('Рядок <приклад>');n+=1
            expect(q).to_have_value('Зразок');expect(lst.locator('button[data-id]')).to_have_count(2)
            assert searches==sum(a=='crm-customer-search' for a,*_ in events)
            expect(selected).to_have_attribute('aria-expanded','true')
            assert card.evaluate("c=>c.parentElement.matches('.s2-columns')");n+=1
            card.get_by_role('button',name=ADD_NOTE).click();card.get_by_label(NOTES).fill('Не зберігати');state['reply']='conflict';card.get_by_role('button',name='Зберегти').click();expect(card).to_contain_text(CONFLICT);expect(card.get_by_role('button',name='Зберегти')).to_be_disabled();n+=1
            card.get_by_role('button',name='Оновити').click();expect(card).not_to_contain_text('Не зберігати');n+=1
            card.get_by_role('button',name='Редагувати').click();card.get_by_label('Покупець').fill('Інший контакт')
            state['reply']='success';card.get_by_role('button',name='Зберегти').click();expect(card).to_be_hidden()
            expect(lst.locator('button[data-id]')).to_have_count(1);expect(q).to_have_value('Зразок')
            expect(lst).to_contain_text('Зразок Перший');expect(lst).not_to_contain_text(SECRET)
            assert searches==sum(a=='crm-customer-search' for a,*_ in events);n+=1
            state['paging']=False
            d.locator('[data-source=pickup]').click()
            p.locator('#customer-new, #s2-directory [data-new]').click()
            expect(d.locator('[data-source=manual]')).to_have_attribute('aria-pressed','true')
            expect(card.get_by_label('Покупець')).to_be_focused();n+=1
            card.get_by_label('Покупець').fill('Новий Контакт');card.get_by_label('Телефон').fill(SECRET);state['scope']='z'*43;state['reply']='success';card.get_by_role('button',name='Зберегти').click();expect(card).to_be_hidden();expect(lst.locator('button[data-id]')).to_have_count(1);n+=1
        else:
            expect(p.locator('#customer-new, #s2-directory [data-new]')).to_be_hidden();assert not card.get_by_text('Редагувати').count() and not card.get_by_text(ADD_NOTE).count();n+=1
        state['phone']=SECRET
        p.evaluate("window.dispatchEvent(new Event('medar:staff-access-denied'))");expect(card).to_be_hidden();expect(lst).to_be_empty();expect(q).to_have_value('');n+=1
        state['available']=False;before=len(events)
        navigate('Замовлення');navigate('Клієнти');expect(d.locator('[data-list-status]')).to_have_text('Немає актуальних даних')
        assert [a for a,*_ in events[before:]]==['crm-customers-status'];expect(lst).to_be_empty();n+=1
        state['available']=True;state['writable']=False
        d.locator('[data-refresh]').click();expect(lst.locator('button[data-id]')).to_have_count(1)
        expect(p.locator('#customer-new, #s2-directory [data-new]')).to_be_hidden();lst.locator('button[data-id]').click();expect(card).to_contain_text(SECRET)
        assert not card.get_by_role('button',name=ADD_NOTE).count() and not card.get_by_role('button',name='Редагувати').count();n+=1
        assert not any(a=='crm-customer-history' and args.get('id')==[M] or a in ['customers','customer-history'] for a,_,_,args in events);n+=1
        # Leave while private detail is open: even the inactive DOM must not retain it.
        navigate('Замовлення');expect(lst).to_be_empty();expect(card).to_be_empty()
        expect(p.locator('#ms-crumb-tab')).to_have_text('Замовлення')
        p.go_back();expect(lst.locator('button[data-id]')).to_have_count(1)
        expect(p).to_have_url(customer_url);expect(p.locator('#apanel-ord')).to_be_hidden()
        p.reload();expect(lst.locator('button[data-id]')).to_have_count(1);expect(card).to_be_hidden()
        p.go_forward();expect(p.locator('#apanel-ord')).to_be_visible();expect(lst).to_be_empty()
        expect(p).to_have_url(orders_url)
        assert p.evaluate("!JSON.stringify([localStorage,sessionStorage]).includes('+380000000111')");assert not errors,errors;n+=1
    finally:ctx.close()
    return n
if __name__=='__main__':
 with sync_playwright() as pw:
    print(rollout_checks(),'customer rollout matrix checks passed')
    b=pw.chromium.launch(executable_path=os.getenv('CHROMIUM_PATH'),args=['--no-sandbox','--disable-dev-shm-usage'])
    try:print(sum(run(b,w,r) for w in (320,390,1440) for r in ('owner','seller')),'customer UI checks passed')
    finally:b.close()
