"""Local synthetic mini-card portraits, honest placeholders, saved hearts and SKU/cart actions."""
import os
from pathlib import Path
from runpy import run_path
from playwright.sync_api import expect, sync_playwright
base=run_path(str(Path(__file__).with_name('check-mini-card-browser.py')))
DATA=base['DATA']; DATA['products'][0].update(priceMinor=48000,inStock=True,availableUnits=2,description='Акацієвий мед із горіхами')
OUT=os.environ.get('MEDAR_CARD_SCREENSHOTS')
def check(browser,width):
    ctx=browser.new_context(viewport={'width':width,'height':880});ctx.route('**/*',base['route'])
    page=ctx.new_page();errors=[];page.on('pageerror',lambda e:errors.append(str(e)))
    try:
        page.goto(base['ORIGIN']+'/#/catalog')
        get=lambda product='prom-1':page.locator(f'#catalog-grid [data-mini-id="{product}"]').first
        c=get();expect(c).to_be_visible()
        expect(c.locator('.mc-placeholder')).to_contain_text('Фото оновлюється')
        assert c.locator('img').count()==0
        assert c.locator('.medar-product-card__photo').evaluate('(p)=>Math.abs(p.clientHeight/p.clientWidth-1.25)<0.02')
        assert c.locator('.medar-product-card__stock').inner_text()=='В наявності (2 шт.)'
        assert not c.locator('.mc-rating').count()
        if OUT:
            p=Path(OUT);p.mkdir(parents=True,exist_ok=True)
            c.screenshot(path=p/f'Medar-card-{width}.png')
        fav=c.locator('[data-mini-action=favorite]');fav.click();expect(fav).to_have_attribute('aria-pressed','true')
        page.reload();expect(fav).to_have_attribute('aria-pressed','true')
        fav.click();expect(fav).to_have_attribute('aria-pressed','false')
        q=c.locator('[data-mini-action=quick]');q.focus();q.press('Enter');expect(page.locator('dialog[open]')).to_be_visible()
        page.keyboard.press('Escape');expect(page.locator('dialog[open]')).to_have_count(0);expect(q).to_be_focused()
        c.locator('[data-mini-action=add]').click();expect(c.locator('.mc-stepper')).to_contain_text('1 у кошику')
        c.locator('[data-mini-action=inc]').click();expect(c.locator('[data-mini-action=inc]')).to_be_disabled()
        expect(page.locator('#nav-cart-count')).to_have_text('2')
        c.locator('[data-mini-action=dec]').click();c.locator('[data-mini-action=dec]').click()
        expect(page.locator('#nav-cart-count')).to_have_text('0');expect(c.locator('[data-mini-action=add]')).to_be_enabled()
        expect(get('prom-3').locator('[data-mini-action=add]')).to_be_disabled()
        page.evaluate("location.hash='#/product/prom-2'")
        rel=page.locator('#related-products-grid [data-mini-id]').first
        expect(rel).to_be_visible()
        assert rel.locator('.medar-product-card__photo').evaluate('(p)=>Math.abs(p.clientHeight/p.clientWidth-1)<0.02')
        assert page.evaluate('document.documentElement.scrollWidth<=innerWidth+1')
        assert not errors,errors
        print('PASS',width,'catalog portrait / recommendations square, numeric availability, photo fallback, no fabricated rating, favorite persists, quick open/Escape/focus, stepper/cap/removal, no overflow or client errors')
    finally: ctx.close()
if __name__=='__main__':
    with sync_playwright() as pw:
        b=pw.chromium.launch(executable_path=os.environ.get('CHROMIUM_PATH') or None,args=['--no-sandbox'])
        for width in [320,390,1440]:check(b,width)
        b.close()
