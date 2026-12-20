"""Published-product image editor, actual protected panel, isolated browser with all traffic intercepted."""
import base64, hashlib, mimetypes, os, runpy
from pathlib import Path
from urllib.parse import urlsplit, parse_qs
from playwright.sync_api import expect,sync_playwright

here=Path(__file__).resolve()
base=runpy.run_path(str(here.with_name('check-unified-orders-browser.py')))
public,origin=base['PUBLIC'],base['ORIGIN']
image=(public/'assets/prod_acacia.webp').read_bytes()
other=(public/'assets/prod_nuts.webp').read_bytes()

def run(browser,w):
    ctx=browser.new_context(viewport={'width':w,'height':900},service_workers='block')
    page=ctx.new_page();page.set_default_timeout(4500)
    errors=[];calls=[];pictures={};ai_fails=False
    page.on('pageerror',lambda e:errors.append(str(e)))
    initial=['https://images.prom.ua/one.webp','https://images.prom.ua/two.webp']
    row=dict(id='nuts-mix',sku='NUT-MIX',name='Горіхи в меді акації',description='Горіхи',categoryId='1',salesUnit='piece',
             priceMinor=48000,costMinor=15000,stockQuantityMilli=10000,published=True,revision=1,imageUrls=initial.copy())
    def serve(r):
        q=r.request;u=urlsplit(q.url);params=parse_qs(u.query);action=params.get('action',[''])[0]
        if u.hostname=='images.prom.ua':return r.fulfill(body=image,content_type='image/webp')
        if u.hostname!='medar.test':return r.abort()
        if u.path=='/admin.html':return r.fulfill(content_type='text/html',body=base['panel']('owner'))
        if u.path.startswith('/api/'):
            if 'photo' in params:return r.fulfill(content_type='image/jpeg',body=pictures[params['photo'][0]])
            if action=='stock':return r.fulfill(status=404,json={'error':'not_found'})
            if action=='pickup-stock':return r.fulfill(json={'adjustments':[]})
            if q.method=='GET' and u.path in ('/api/medar-products-admin','/api/medar-prom-catalog'):
                return r.fulfill(json={'products':[row],'categories':[{'id':'1','parentId':None,'name':'Мед'}]})
            if q.method in ('POST','PATCH'):
                data=q.post_data_json;calls.append((u.path,action,data))
                if u.path.endswith('/medar-ai'):
                    if ai_fails:return r.fulfill(status=429,json={'error':'rate_limit'})
                    return r.fulfill(json={'image':{'mime':'image/webp','data':base64.b64encode(other).decode()}})
                if action=='photo':
                    data=base64.b64decode(data['data'],validate=True);assert data.startswith(b'\xff\xd8') and len(data)<=1024*1024
                    name=row['id']+'.'+hashlib.sha256(data).hexdigest()+'.jpg'
                    pictures[name]=data;return r.fulfill(json={'url':'/api/medar-prom-catalog?photo='+name})
                if q.method=='PATCH':
                    assert data['revision']==row['revision']
                    row.update(data);row['revision']+=1;return r.fulfill(json={'product':row})
            return r.fulfill(json={})
        f=(public/(u.path.lstrip('/') or 'index.html')).resolve()
        if not f.is_relative_to(public) or not f.is_file():return r.fulfill(status=404)
        return r.fulfill(content_type=mimetypes.guess_type(str(f))[0] or 'application/octet-stream',body=f.read_bytes())
    ctx.route('**/*',serve)
    try:
        page.goto(origin+'/admin.html#inv')
        modal=page.locator('#edit-product-modal'); edit=page.locator('[data-published-id="nuts-mix"] [data-catalog-action="edit"]')
        edit.click(); expected=page.locator('#ep-photo-thumbs button')
        expect(expected).to_have_count(2)
        assert modal.evaluate('el=>el.scrollWidth<=el.clientWidth+1')
        expected.nth(1).click();page.locator('#ep-photo-generate').click()
        expect(page.locator('#ep-photo-candidate')).to_be_visible()
        assert calls[-1][2]['source']=={'id':'nuts-mix','url':initial[1]} and len(calls)==1
        expect(modal.locator('button[type=submit]')).to_be_disabled()
        page.locator('#ep-photo-discard').click();expect(expected).to_have_count(2)
        ai_fails=True;page.locator('#ep-photo-generate').click()
        expect(page.locator('#ep-photo-notice')).to_contain_text('Ліміт');expect(expected).to_have_count(2)
        ai_fails=False;page.locator('#ep-photo-generate').click();page.locator('#ep-photo-accept').click()
        expect(expected).to_have_count(3)
        modal.get_by_role('button',name='Скасувати',exact=True).click();expect(modal).to_be_hidden()
        assert row['imageUrls']==initial and not pictures
        edit.click();expect(expected).to_have_count(2)
        files=page.locator('#ep-photo-files')
        with page.expect_file_chooser() as chooser:page.locator('#ep-photo-pick').click()
        chooser.value.set_files([{'name':'a.webp','mimeType':'image/webp','buffer':image},{'name':'b.webp','mimeType':'image/webp','buffer':other}])
        expect(expected).to_have_count(4)
        page.locator('#ep-photo-generate').click();expect(page.locator('#ep-photo-candidate')).to_be_visible()
        assert set(calls[-1][2]['source'])=={'data'} and not pictures
        page.locator('#ep-photo-accept').click();expect(expected).to_have_count(5)
        modal.locator('button[type=submit]').click();expect(modal).to_be_hidden()
        assert row['revision']==2 and row['imageUrls'][:2]==initial and len(row['imageUrls'])==5
        assert len([c for c in calls if c[1]=='photo'])==3 and calls[-1][0]=='/api/medar-products-admin'
        page.reload();edit.click();expect(expected).to_have_count(5)
        assert expected.nth(2).locator('img').get_attribute('src')==row['imageUrls'][2]
        # A slow provider response must not attach to a later editor session.
        page.evaluate("""() => {
          const native=window.fetch;
          window.fetch=async (...args)=>{
            const reply=await native(...args);
            if(String(args[0])==='/api/medar-ai' && args[1]?.method==='POST')
              await new Promise(done=>{window.releasePhotoFetch=done});
            return reply;
          };
        }""")
        page.locator('#ep-photo-generate').click()
        page.wait_for_function("typeof window.releasePhotoFetch==='function'")
        modal.get_by_role('button',name='Скасувати',exact=True).click()
        edit.click();page.evaluate('window.releasePhotoFetch()')
        expect(page.locator('#ep-photo-candidate')).to_be_hidden()
        expect(page.locator('#ep-photo-generate')).to_be_enabled()
        assert row['revision']==2 and len(pictures)<=3
        # Name and quick-view in the catalogue must accept a stored first photo.
        row['imageUrls']=[row['imageUrls'][2],*initial]
        page.goto(origin+'/#/product/nuts-mix')
        expect(page.locator('#medar-pdp-photo')).to_have_attribute('src',row['imageUrls'][0])
        page.wait_for_function("document.querySelector('#medar-pdp-photo')?.naturalWidth>0")
        page.goto(origin+'/#/catalog')
        card=page.locator('#catalog-grid [data-mini-id="nuts-mix"]')
        expect(card.locator('.prod-photo')).to_have_attribute('src',row['imageUrls'][0])
        card.locator('.medar-product-card__name').click()
        dialog=page.locator('.medar-mini-dialog[open]')
        expect(dialog.locator('img')).to_have_attribute('src',row['imageUrls'][0])
        expect(dialog.locator('img')).to_be_visible()
        assert not errors,errors
        print('PASS',w,'remote selection, regenerate, decline, failed AI, multi-upload, cancel, explicit save and reopen')
    finally:ctx.close()
if __name__=='__main__':
    with sync_playwright() as f:
        b=f.chromium.launch(executable_path=os.getenv('CHROMIUM_PATH'),args=['--no-sandbox','--disable-dev-shm-usage'])
        try:
            for width in (320,1280):run(b,width)
        finally:b.close()
