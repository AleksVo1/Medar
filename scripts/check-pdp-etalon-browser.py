"""Offline product detail and quick-view contract checks with synthetic catalog and calls."""
import os
from pathlib import Path
from runpy import run_path
from urllib.parse import urlsplit
from playwright.sync_api import expect, sync_playwright

base = run_path(str(Path(__file__).with_name('check-mini-card-browser.py')))
origin = base['ORIGIN']
products = base['DATA']['products']
products[0].update(description='Короткий опис із даних товару.', salesUnit='100g',
                   imageUrls=['https://images.prom.ua/pdp-1.webp','https://images.prom.ua/pdp-2.webp'])


def check(browser, width):
    ctx = browser.new_context(viewport={'width':width,'height':900},reduced_motion='reduce')
    requests,errors = [],[]
    def route(r):
        request=r.request
        url=urlsplit(request.url)
        if not url.netloc=='medar.test':
            if url.netloc=='images.prom.ua':
                image=base['ROOT']/'assets'/('prod_nuts.webp' if url.path.endswith('-2.webp') else 'prod_acacia.webp')
                return r.fulfill(path=str(image))
            return r.abort()
        if url.path=='/api/medar-contact':
            requests.append(request.method)
            return r.abort()
        if request.method not in ('GET','HEAD'):return r.abort()
        return base['route'](r)
    ctx.route('**/*',route)
    p=ctx.new_page()
    p.on('pageerror',lambda e:errors.append(str(e)))
    try:
        p.goto(origin+'/#/product/prom-1')
        buy=p.locator('#pdp-buy-box')
        expect(buy).to_be_visible()
        expect(p.locator('h1')).to_have_text('Мед 1')
        expect(p.locator('.medar-pdp-lead')).to_have_text(products[0]['description'])
        expect(p.locator('.medar-pdp-caption')).to_have_text('100 г')
        expect(p.locator('.medar-pdp-buy-column')).to_have_css('position','sticky' if width >=1024 else 'static')
        add=p.locator('#medar-pdp-add')
        expect(add).to_have_css('background-color','rgb(28, 25, 23)')
        expect(add).to_have_text('Додати у кошик')
        expect(p.get_by_role('button',name='Додати у кошик',exact=True)).to_have_count(1)
        assert not p.locator('.medar-pdp-sticky').count()
        assert not p.get_by_role('button',name='Купити зараз',exact=False).count()
        assert not p.get_by_role('button',name='Купити в 1 клік',exact=False).count()
        expect(p.locator('#medar-pdp-total')).to_have_text('5100 ₴')
        dec=p.locator('#medar-pdp-dec'); inc=p.locator('#medar-pdp-inc')
        expect(dec).to_be_disabled()
        inc.click()
        expect(inc).to_be_focused()
        expect(p.locator('#medar-pdp-total')).to_have_text('10200 ₴')
        dec.click()
        expect(dec).to_be_disabled()
        expect(inc).to_be_focused()
        expect(p.locator('#medar-pdp-details [aria-pressed=true]')).to_have_css('background-color','rgb(28, 25, 23)')
        p.locator('.medar-pdp-review-jump').click()
        expect(p.locator('#medar-product-tab-reviews')).to_be_focused()
        expect(p.locator('#medar-reviews-panel')).to_be_visible()
        assert p.evaluate('location.hash')=='#/product/prom-1'

        gallery=p.locator('.medar-pdp-gallery')
        first, second = gallery.locator('[data-pdp-thumb="0"]'), gallery.locator('[data-pdp-thumb="1"]')
        frame, fir, sec = gallery.locator('#medar-pdp-photo').bounding_box(), first.bounding_box(), second.bounding_box()
        assert frame['width']>2*fir['width'] and frame['height']>2*fir['height'],(width,frame,fir)
        if width >= 1024:
            assert fir['x']+fir['width']<=frame['x'] and abs(fir['x']-sec['x'])<=1 and sec['y']>fir['y']+fir['height'],(width,frame,fir,sec)
        else:
            assert fir['y']>=frame['y']+frame['height'] and abs(fir['y']-sec['y'])<=1 and sec['x']>fir['x']+fir['width'],(width,frame,fir,sec)
        second.click()
        expect(second).to_be_focused()
        expect(second).to_have_attribute('aria-current','true')
        expect(p.locator('#medar-pdp-photo')).to_have_attribute('src',products[0]['imageUrls'][1])
        p.wait_for_function("document.getElementById('medar-pdp-photo').naturalWidth>0")
        zoom=p.get_by_role('button',name='Збільшити фото')
        zoom.press('Enter')
        viewer=p.locator('#medar-pdp-lightbox[open]')
        expect(viewer).to_be_visible()
        expect(viewer.locator('#medar-lb-close')).to_be_focused()
        p.keyboard.press('Escape')
        expect(viewer).to_have_count(0)
        expect(zoom).to_be_focused()
        cards=p.locator('#related-products-grid [data-mini-id]')
        assert cards.evaluate_all("xs=>new Set(xs.map(x=>x.dataset.miniId)).size===xs.length")
        assert not p.locator('#related-products-grid [data-mini-id="prom-3"]').count()

        p.goto(origin+'/#/product/prom-3')
        expect(buy).to_be_visible()
        expect(p.locator('#medar-pdp-restock')).to_be_hidden()
        assert not p.locator('a[href="#pdp-buy-box"],a[href="#related-products-title"]').count()
        expect(p.get_by_role('button',name='Додати у кошик',exact=True)).to_have_count(0)
        buy.get_by_role('button',name='Дивитись доступні товари нижче ↓').click()
        expect(p.locator('#related-products-title')).to_be_focused()
        assert p.evaluate('location.hash')=='#/product/prom-3'
        expect(buy).to_be_visible()

        p.goto(origin+'/#/catalog')
        card=p.locator('#catalog-grid [data-mini-id="prom-1"]')
        opener=card.locator('.medar-product-card__name')
        opener.click()
        quick=p.locator('.medar-mini-dialog[open]')
        expect(quick).to_be_visible()
        assert p.evaluate('location.hash')=='#/catalog'
        qa=quick.get_by_role('button',name='Додати',exact=True)
        qa.click()
        expect(quick.locator('.medar-mini-dialog__qty')).to_have_text('1 у кошику')
        qi=quick.get_by_role('button',name='Збільшити кількість')
        qd=quick.get_by_role('button',name='Зменшити кількість')
        qi.click()
        expect(quick.locator('.medar-mini-dialog__qty')).to_have_text('2 у кошику')
        qd.click();qd.click()
        expect(qa).to_be_visible()
        expect(qa).to_be_focused()
        p.keyboard.press('Escape')
        expect(opener).to_be_focused()
        card.locator('.medar-product-card__photo').click()
        expect(quick).to_be_visible()
        quick.get_by_role('link',name='Мед 1').click()
        expect(quick).to_have_count(0)
        expect(buy).to_be_visible()
        assert p.evaluate('location.hash')=='#/product/prom-1'
        assert p.evaluate('document.documentElement.scrollWidth<=innerWidth+1')
        assert not errors and not requests,(errors,requests)
        print(f'PASS {width}: single authorized CTA/quantity, wide gallery and ordered thumbs with CDN blocked, lightbox, reviews jump, no callback, stable route, mini quick view real fixture cart/stepper/focus')
    finally:
        ctx.close()


if __name__=='__main__':
    with sync_playwright() as pw:
        browser=pw.chromium.launch(executable_path=os.environ.get('CHROMIUM_PATH') or None,args=['--no-sandbox'])
        for width in (320,390,1024,1440):check(browser,width)
        browser.close()
