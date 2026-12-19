"""Loopback only; all API responses synthetic. No customer data or mail."""
from playwright.sync_api import sync_playwright
from pathlib import Path
from urllib.parse import urlsplit, parse_qs
import json, os
MOD=(Path(__file__).resolve().parents[1]/'assets/restock-email.mjs').read_text()
ORIGIN='http://localhost:41981'
with sync_playwright() as pw:
    browser=pw.chromium.launch(executable_path=os.environ.get('MEDAR_CHROMIUM','/usr/bin/chromium'),args=['--no-sandbox','--disable-dev-shm-usage'])
    checks=0
    for width in (320,390,1440):
        page=browser.new_page(viewport={'width':width,'height':800},is_mobile=width<500,has_touch=width<500)
        calls=[]; st={'availability':'out_of_stock','subscriptionAvailable':True}; ack={'code':202,'body':{'status':'accepted'}}
        def mock(route):
            req=route.request
            assert req.url.startswith(ORIGIN+'/'),req.url
            path=urlsplit(req.url)
            if path.path=='/':
                return route.fulfill(content_type='text/html',body='<meta name="viewport" content="width=device-width, initial-scale=1"><main><div id="slot"></div></main>')
            if path.path=='/restock-email.mjs':
                return route.fulfill(content_type='text/javascript',body=MOD)
            if path.path=='/favicon.ico': return route.fulfill(status=204)
            assert path.path=='/api/medar-catalog'
            args=parse_qs(path.query); calls.append((req.method,args,req.post_data_json))
            if req.method=='GET':
                assert args['action']==['restock']
                return route.fulfill(json={'productId':args['productId'][0],**st})
            assert args['action']==['restock-subscribe']
            return route.fulfill(status=ack['code'],json=ack['body'])
        page.route('**/*',mock)
        page.goto(ORIGIN)
        page.evaluate("""async()=>{let {createRestockEmail}=await import('/restock-email.mjs');
          window.opts={messages:Object.fromEntries(['notify','email','consent','invalid','accepted','failed'].map(k=>[k,k]))};
          window.ctl=createRestockEmail(slot,opts);window.make=createRestockEmail;}""")
        def show(sku='test-zero'): page.evaluate('sku=>ctl.show(sku)',sku)
        def submit(email='somebody@example.invalid'):
            page.locator('input').fill(email);page.locator('button[type=submit]').click()
        def openf():
            page.get_by_role('button',name='notify',exact=True).click()
        assert not calls; checks+=1
        for condition in [{'subscriptionAvailable':False},{'subscriptionAvailable':'true'},{'availability':'unknown'},{'availability':'in_stock'},{'productId':'other-id'}]:
            defaults=st.copy();st.update(condition);show();assert page.locator('input').count()==0;st.clear();st.update(defaults); checks+=1
        for bad in ['', '!malformed','a'*97,' space','not/sku']:
            before=len(calls);show(bad);assert page.locator('input').count()==0 and len(calls)==before;checks+=1
        show();assert page.get_by_role('button').count()==1;openf()
        assert page.locator('input').input_value()=='' and page.locator('input').evaluate("e=>e===document.activeElement")
        assert page.locator('label').inner_text()=='email'; checks+=1
        prev=len(calls);submit('not-an-email');page.wait_for_selector('[aria-invalid=true]');assert len(calls)==prev;checks+=1
        submit();page.get_by_text('accepted',exact=True).wait_for()
        assert calls[-1]==('POST',{'action':['restock-subscribe']},{'productId':'test-zero','email':'somebody@example.invalid'})
        assert page.get_by_role('button').count()==0 and page.locator('input').count()==0;checks+=1
        for code,body in [(200,{'status':'accepted'}),(202,{'status':'done'}),(409,{}),(429,{}),(503,{})]:
            ack.update(code=code,body=body);show();openf();submit();page.get_by_text('failed',exact=True).wait_for()
            assert page.get_by_text('accepted',exact=True).count()==0
            assert (page.locator('input').count()==0)==(code in (409,503));checks+=1
        ack.update(code=400,body={'error':'input'});show();openf();submit();page.wait_for_selector('[aria-invalid=true]')
        assert page.locator('input').count()==1 and page.get_by_text('invalid',exact=True).count()==1;checks+=1
        page.evaluate("""async()=>{let old; const hold =new Promise(r=>old=r);
        window.delayed=make(slot,{...opts, fetcher:async url=>{const id=new URL(url,location.origin).searchParams.get('productId');if(id==='old')await hold;
          return Response.json({productId:id,availability:id==='old'?'out_of_stock':'in_stock',subscriptionAvailable:id==='old'});}});
        const stale=delayed.show('old');await delayed.show('new');old();await stale;}""")
        assert page.locator('input,button').count()==0;checks+=1
        page.evaluate("""async()=>{let release;window.subs=0; window.events=[];
          window.block=make(slot,{...opts,onState:(s)=>events.push(s),fetcher: async(url,init)=>{
            if(init.method==='GET')return Response.json({productId:'x',availability:'out_of_stock',subscriptionAvailable:true});
            subs++; await new Promise(r=>release=r);return Response.json({status:'accepted'},{status:202})}});
          await block.show('x',{openForm:true});document.querySelector('input').value='name@example.invalid';
          const form=document.querySelector('form');form.requestSubmit();form.requestSubmit();block.destroy();release();
          await new Promise(r=>setTimeout(r,0));}""")
        assert page.evaluate("subs===1 && !events.includes('accepted') && !slot.childElementCount"); checks+=1
        assert page.evaluate("localStorage.length===0 && sessionStorage.length===0");checks+=1
        page.evaluate("""async()=>{window.link=(await import('/restock-email.mjs')).mountRestockLink;
          window.lmsg=Object.fromEntries(['confirm','cancel','confirmed','cancelled','invalidLink','failed'].map(k=>[k,k]));
          window.linkCalls=[]; window.answer=[200,{status:'confirmed'}];
          window.linkFetch=async(u,init)=>{linkCalls.push([u,init.method,init.body,init.referrerPolicy]);return Response.json(answer[1],{status:answer[0]});};
          window.stoken='x'.repeat(43);window.lMount=hash=>{history.replaceState(null,'',hash);return link(slot,{messages:lmsg,fetcher:linkFetch});};
        }""")
        assert page.evaluate("lMount('#/products')===null");checks+=1
        for kind,end in [('confirm','confirmed'),('cancel','cancelled')]:
            for code,body,msg,closed in [(200,{'status':end},end,True),(200,{'status':'other'},'failed',False),(410,{'error':'invalid_link'},'invalidLink',True),(503,{'error':'unavailable'},'failed',False)]:
                page.evaluate("([kind,code,body])=>{window.answer=[code,body];window.linkCalls=[];lMount('#/restock/'+kind+'/'+stoken)}",[kind,code,body])
                assert page.evaluate("linkCalls.length===0&&!location.hash.includes(stoken)")
                assert page.get_by_role('button',name=kind).count()==1
                page.get_by_role('button',name=kind).click();page.get_by_role('status').get_by_text(msg,exact=True).wait_for()
                calls1=page.evaluate('linkCalls');assert len(calls1)==1 and calls1[0]==['/api/medar-catalog?action=restock-'+kind,'POST',json.dumps({'token':'x'*43},separators=(',',':')),'no-referrer']
                assert (page.get_by_role('button').count()==0)==closed;checks+=1
        for invalid in ['#/restock/confirm','#/restock/cancel/short','#/restock/confirm/'+'x'*44,'#/restock/unexpected/'+'x'*43]:
            assert page.evaluate("h=>{window.linkCalls=[];lMount(h);return linkCalls.length===0&&slot.innerText==='invalidLink'&&!slot.querySelector('button')}",invalid);checks+=1
        page.close()
    browser.close()
    print(f'{checks} browser checks passed at 320/390/1440; loopback interception only')
