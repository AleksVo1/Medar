"""Browser contract tests of both surface adapters (not a test of deployed/compiled store)."""
import os
from pathlib import Path
from playwright.sync_api import sync_playwright
from urllib.parse import urlsplit
BASE=Path(__file__).resolve().parents[1]/'assets'
with sync_playwright() as p:
    b=p.chromium.launch(executable_path=os.getenv('MEDAR_CHROMIUM','/usr/bin/chromium'),args=['--no-sandbox','--disable-dev-shm-usage'])
    n=0
    for w in (320,390,1440):
        page=b.new_page(viewport={'width':w,'height':700})
        def route(r):
            path=urlsplit(r.request.url)
            assert path.netloc=='localhost:41983',path
            if path.path=='/':return r.fulfill(content_type='text/html',body='<meta name="viewport" content="width=device-width, initial-scale=1"><link rel="stylesheet" href="/restock-email.css"><main id="pdp"></main><dialog id="dlg"><div id="qv"></div></dialog>')
            if path.path in ['/restock-email.mjs','/restock-email.css','/restock-surfaces.mjs']:
                return r.fulfill(content_type='text/css' if path.path.endswith('css') else 'text/javascript',body=(BASE/path.path[1:]).read_text())
            if path.path=='/favicon.ico': return r.fulfill(status=204)
            raise AssertionError(path)
        page.route('**/*',route);page.goto('http://localhost:41983/')
        page.evaluate("""async()=>{const {createRestockSurfaces}=await import('/restock-surfaces.mjs');
          window.received=[];const messages=Object.fromEntries(['notify','email','consent','invalid','accepted','failed'].map(x=>[x,x]));
          window.app=createRestockSurfaces({messages,fetcher:async(u,o)=>{let a=new URL(u,location.origin);received.push([o.method,a.searchParams.get('productId'),o.body]);
          if(o.method==='GET')return Response.json({productId:a.searchParams.get('productId'),availability:'out_of_stock',subscriptionAvailable:true});
          return Response.json({status:'accepted'},{status:202});}});dlg.showModal();}""")
        assert page.evaluate("""async()=>{await app.quickView(qv,'exact-q','in_stock');await app.productPage(pdp,null,'out_of_stock');return !received.length}""");n+=1
        assert page.evaluate("""async()=>{await app.quickView(qv,'exact-q','out_of_stock');await app.productPage(pdp,'exact-p','out_of_stock');return JSON.stringify(received.map(r=>r[1]))==='["exact-q","exact-p"]'}""");n+=1
        assert page.evaluate("""async()=>{await app.quickView(qv,'exact-q','out_of_stock');return received.length===2}""");n+=1
        assert page.evaluate("""async()=>{qv.querySelector('button').click();qv.querySelector('input').value='x@example.invalid';await app.quickView(qv,'variant-b','out_of_stock');qv.querySelector('button').click();return qv.querySelector('input').value==='' && received[2][1]==='variant-b'}""");n+=1
        assert page.evaluate("""()=>{let input=qv.querySelector('input');let rect=input.getBoundingClientRect();return rect.width>44&&rect.right<=innerWidth&&rect.left>=0&&input.offsetHeight>=44}""");n+=1
        assert page.evaluate("""()=>{app.closeQuickView();dlg.close();return !qv.childElementCount&&!!pdp.querySelector('button')}""");n+=1
        page.locator('#pdp button').first.click();page.locator('#pdp input').fill('b@example.invalid');page.locator('#pdp button[type=submit]').click();page.get_by_text('accepted').wait_for()
        assert page.evaluate("""()=>{const [m,id,body]=received.at(-1);return m==='POST'&&id===null&&JSON.parse(body).productId==='exact-p'}""");n+=1
        assert page.evaluate("""()=>{app.leaveProductPage();return !pdp.childElementCount}""");n+=1
        page.close()
    b.close();print(f'{n} surface checks passed at 320/390/1440; harness only')
