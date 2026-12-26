'use strict';
// Render the existing storefront without demo product offers. Keep the existing
// contact/legal sections and don't require republishing them as source edits.
const fs=require('node:fs');
const target=process.argv[2];
if(!target)throw Error('Usage: node prepare-storefront-catalog.cjs <output-index>');
let html=fs.readFileSync(target,'utf8');
function swap(before,after){
  if(html.split(before).length!==2)throw Error('Storefront template changed: '+before.slice(0,90));
  html=html.replace(before,()=>after);
}
require('./connect-visible-hold.cjs')(swap);
const unavailable = '<section class="max-w-[760px] mx-auto px-4 sm:px-6 py-16 text-center"><div class="bento-surface rounded-[32px] p-8 space-y-4"><h1 class="section-title text-3xl font-extrabold">Товар недоступний</h1><a href="/catalog" class="btn-ink inline-block px-6 py-3 rounded-full text-sm font-bold">До каталогу</a></div></section>';
swap('const prod = foundProduct || store.products[0];','const prod = foundProduct?.ch?.site ? foundProduct : null;');
swap("if (foundProduct && /^[0-9]{1,3}$/.test(variant||'') && prod.variants[Number(variant)]) {",
  "if (prod && /^[0-9]{1,3}$/.test(variant||'') && prod.variants[Number(variant)]) {");
swap('main.innerHTML = viewProduct(prod);','main.innerHTML = prod ? viewProduct(prod) : '+JSON.stringify(unavailable)+';');
swap("        if (ui.prodDetailTab === 'reviews') {","        if (prod && ui.prodDetailTab === 'reviews') {");
swap('const isNoindex = noindexPaths.includes(path);',"const isNoindex = noindexPaths.includes(path) || (path.startsWith('/product/') && !prod);");
// Keep the original landing page. An empty catalog should only remove
// the product-dependent controls, not the homepage layout or its copy.
swap('      const bestsellers = getHomeBestsellers();',
  '      const bestsellers = getHomeBestsellers();\n      const showBox = boxPool.some(id => getP(id)?.ch?.site && getP(id)?.variants?.length);');
function when(start, end, condition) {
  const a=html.indexOf(start), b=html.indexOf(end,a+start.length);
  if(a<0||b<0||html.indexOf(start,a+start.length)!==-1)throw Error('Home section changed: '+start);
  const before=html.slice(a,b);
  swap(before,'${'+condition+' ? `'+before+'` : \'\'}\n');
}
when('                <button onclick="document.getElementById(\'home-box-builder\')',
     '              </div>\n            </div>', 'showBox');
// Keep a stable, initially hidden rail; populate it when the public catalog arrives.
when('      <!-- 3. COMPACT GIFT BOX BUILDER','      <!-- 4. MOTIVATION','showBox');
swap('        if (!p) return \'\';\n        const qty = getStock(p, 0);',
     '        if (!p?.ch?.site || !p.variants?.length) return \'\';\n        const qty = getStock(p, 0);');
// Keep the image carousel usable, falling back to live in-stock catalog items when demo slides are absent.
when('            <div class="absolute inset-x-4 bottom-4 z-10">',
     '          </div>\n        </div>\n      </section>',
     'heroSlides.some(slide => getP(slide.prodId)?.ch?.site && getP(slide.prodId)?.variants?.[slide.vIdx]) || getHomeBestsellers().length > 0');
swap(`      document.getElementById('hero-spot-label').textContent = s.label;
      document.getElementById('hero-spot-title').textContent = s.title;
      document.getElementById('hero-spot-sub').textContent = s.sub;
      document.getElementById('hero-spot-price').textContent = s.price;
      document.getElementById('hero-spot-link').href = \`#/product/\${s.prodId}\`;`, `      const link = document.getElementById('hero-spot-link');
      const spot = link?.parentElement?.parentElement;
      const heroFallback = getHomeBestsellers();
      const rawHero = getP(s.prodId);
      const product = (rawHero?.ch?.site && rawHero.variants?.[s.vIdx] ? rawHero : null) || heroFallback[ui.heroSlide] || heroFallback[0] || null;
      const vIdx = product?.id === s.prodId && product.variants?.[s.vIdx] ? s.vIdx : 0;
      const variant = product?.ch?.site && product.variants?.[vIdx];
      if (spot) spot.hidden = !variant;
      if (link && variant) {
        const spotPrice = effectiveUnitPrice(product, variant);
        document.getElementById('hero-spot-label').textContent = product.id === s.prodId ? s.label : (product.catName || 'Вибір тижня');
        document.getElementById('hero-spot-title').textContent = product.name;
        document.getElementById('hero-spot-sub').textContent = variant.label || (canRequest(product, vIdx, 1) ? 'В наявності' : '');
        document.getElementById('hero-spot-price').textContent = spotPrice + ' ₴';
        link.href = routeHref(\`/product/\${encodeURIComponent(product.id)}\`);
        link.dataset.heroProdId = product.id;
        link.dataset.heroVIdx = String(vIdx);
      }`);
swap('    function addHeroSpotToCart() { const s = heroSlides[ui.heroSlide]; addProductToCart(s.prodId, s.vIdx); }',
     '    function addHeroSpotToCart() {\n      const link = document.getElementById(\'hero-spot-link\');\n      const s = heroSlides[ui.heroSlide];\n      const pid = link?.dataset?.heroProdId || s.prodId;\n      const vi = link?.dataset?.heroVIdx != null ? Number(link.dataset.heroVIdx) : s.vIdx;\n      addProductToCart(pid, vi);\n    }');
swap("    function emptyCatalogHtml() {\n      return `<div",
  '    function emptyCatalogHtml() {\n      if (!store.products.some(p=>p.ch?.site)) return '+JSON.stringify(
    '<div class="sm:col-span-2 xl:col-span-3 bento-surface rounded-[28px] p-8 text-center"><p class="text-base font-extrabold">У каталозі поки немає товарів.</p></div>'
  )+';\n      return `<div');
// The imported catalog contains no matching published SKU for this retired
// course. Keep the existing Apitherapy category link, not a price or cart CTA.
const retiredStart='              <div class="rounded-[22px] bg-white/[0.06] border border-white/10 p-4 flex items-center justify-between gap-3">';
const apitherapyLink='              <a href="#/catalog?cat=apitherapy" class="block text-center';
const offerStart=html.indexOf(retiredStart), offerEnd=html.indexOf(apitherapyLink,offerStart+retiredStart.length);
if(offerStart<0 || offerEnd<0 || !html.slice(offerStart,offerEnd).includes('href="#/product/api-course-joints"'))
  throw Error('Retired storefront offer changed');
swap(html.slice(offerStart,offerEnd),'');
swap('    function renderRoute() {', `    function renderRoute() {
      const oldCoursePath = parseRoute().path.replace(/\\/$/, '');
      if (oldCoursePath === '/product/api-course-joints') {
        navigateToRoute('/catalog?cat=apitherapy', true);
        return;
      }`);
require('./connect-published-catalog.cjs')(swap,when);
require('./connect-catalog-pages.cjs')(swap);
// Keep the non-pickup checkout intact. Pickup needs the durable CRM contract, not just COD readiness.
swap('src="./checkout/card-checkout.js"', 'src="./checkout/card-checkout.js?crm=11"');
swap('  <script src="./checkout/card-checkout.js?crm=11"></script>',
  '  <script src="./checkout/card-checkout.js?crm=11"></script>\n  <script src="./checkout/draft-hold.js?v=4"></script>');
const pickupGuard = "sharedCartKind()==='shared' && checkoutPayment()==='cod' && ui.checkout.carrier==='pickup'";
// Expand existing branches only. The public checkout's labels and messages remain untouched.
swap('      const eligible=Boolean(supportedCheckoutItems());',
     `      const pickupFlow=(${pickupGuard}), svc=window.MedarCardCheckout;
      const pickupBlocked=pickupFlow && catalogAvailable!==null && svc?.pickupReady?.()===false;
      const draft=window.MedarDraftHold, draftId=draft?.canUse(store.cart);
      const advice=pickupFlow && !draftId && !svc?.uncertainPickup?.() ? (svc?.pickupAdvice?.(supportedCheckoutItems()) ?? 'ok') : 'ok';
      const eligible=Boolean(supportedCheckoutItems()) && (draft?.checkoutReady(store.cart) ?? true) && !pickupBlocked && advice==='ok';`);
swap('message || (available===null?', "message || (available===null || (advice==='loading' && !pickupBlocked)?");
swap("        available!==true?(cod?", "        (available!==true || pickupBlocked || advice==='unavailable')?(cod?");
swap("sharedCartKind()==='shared' && store.cart.some(it=>!canRequest(getP(it.prodId),it.vIdx,it.qty))?", "(advice==='low' || !draftId && sharedCartKind()==='shared' && store.cart.some(it=>!canRequest(getP(it.prodId),it.vIdx,it.qty)))?");
swap('if(catalogAvailable===true && sharedCardAvailable===true)return;',
     `if(catalogAvailable===true && sharedCardAvailable===true && (window.MedarCardCheckout?.catalogFresh?.() ?? true)){
          if(${pickupGuard})await window.MedarCardCheckout?.refreshPickupStock?.();
          renderPaymentControls();return;
        }`);
swap('        catalogAvailabilityRequest=null;',
     '        catalogAvailabilityRequest=null;\n        if('+pickupGuard+')await window.MedarCardCheckout?.refreshPickupStock?.();');

// Replace only the card renderer. Other storefront content (including static
// GitHub Pages source) stays byte-for-byte untouched by this card transform.
const cardStart='    function productCardHtml(p) {';
const cardNext='    function getHomeBestsellers() {';
const a=html.indexOf(cardStart), b=html.indexOf(cardNext,a+cardStart.length);
if(a<0 || b<0 || html.indexOf(cardStart,a+1)!==-1)
  throw Error('Storefront product card changed');
swap(html.slice(a,b), '    ('+require('./card-mini-interactions.cjs').toString()+')();\n'+require('./storefront-product-card.cjs').toString()
  .split('\n').map(line=>'    '+line).join('\n') + '\n\n');
// Remove only the redundant count link beside the home bestseller arrows.
const countLink=html.match(/<a href="#\/catalog"[^>]*>\s*<span>Увесь каталог \(<span data-catalog-count>[^<]*<\/span>\)<\/span>\s*<svg[^>]*>[^<]*<path[^>]*\/><\/svg>\s*<\/a>/g);
if (countLink?.length !== 1) throw Error('Expected one home bestseller count link');
swap(countLink[0], '');
swap("      const total=section.querySelector('[data-catalog-count]');\n      if(total)total.textContent=store.products.filter(p=>p.ch.site).length;\n", '');
// The featured and basket suggestion tiles have their own renderer. Keep their
// handlers; quantity controls still use plus/minus.
swap('<button onclick="addHeroSpotToCart()" class="btn-ink w-10 h-10 rounded-full flex items-center justify-center text-lg font-medium cursor-pointer" title="Додати у кошик">+</button>',
     '<button type="button" onclick="addHeroSpotToCart()" class="btn-ink medar-mini-add rounded-full cursor-pointer" title="Додати у кошик" aria-label="Додати у кошик">Додати</button>');
swap('class="btn-ink w-8 h-8 rounded-full text-sm font-bold shrink-0 cursor-pointer" title="Додати">+</button>',
     'class="btn-ink w-8 h-8 rounded-full text-sm font-bold shrink-0 cursor-pointer flex items-center justify-center leading-none" title="Додати" aria-label="Додати у кошик">+</button>');
require('./connect-repeat-order.cjs')(swap);
require('./connect-restock.cjs')(swap);
html = html
  .replace(/href="#\/"/g, 'href="/"')
  .replace(/href="#\/((?:catalog|product\/|contacts|cart|checkout|order-success|terms|payment-returns|privacy|repeat)[^"]*)"/g, 'href="/$1"')
  .replace('href="#${href}"', 'href="${routeHref(href)}"')
  .replace(/(<(?:link|script|img)\b[^>]*?\b(?:href|src)=")\.\//g, '$1/')
  .replace(/href="\.\/((?:blog|bdzhilka)\/[^"]*)"/g, 'href="/$1"')
  .replace(/url\('\.\/assets\//g, "url('/assets/")
  .replace(/'\.\/assets\/(hero_featured|hero_tabletop|prod_giftbox|logo_medar)\.webp/g, "'/assets/$1.webp");
fs.writeFileSync(target,html);
