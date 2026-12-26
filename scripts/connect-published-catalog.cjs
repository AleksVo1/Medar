'use strict';
// Bind the public projection to the existing templates. Each swap is guarded
// by prepare-storefront-catalog.cjs; a template mismatch stops the build.
module.exports = function connectPublishedCatalog(swap, when) {
  swap('<script src="./shared-data.js"></script>', `<script src="./shared-data.js"></script>
  <script src="./assets/shared-stock.js"></script>
  <script src="./assets/prom-catalog.js?v=photos2"></script>
  <link rel="stylesheet" href="./assets/prom-catalog.css?v=bee1" />
  <link rel="stylesheet" href="./assets/card-mini-dialog.css?v=2" />`);
  swap('    let store = MedarStore.load();', `    let store = MedarStore.load();
    let localProducts = store.products;
    let catalogPending = true;
    const published = window.MedarPublished;
    store.products = published.merge(localProducts);
    function mergeCatalog() {
      const previousMax = published.maxPrice(store.products);
      store.products = published.merge(localProducts);
      if (window.MedarI18n?.getLang?.() === 'ru') window.MedarI18n.applyProductTranslations('ru');
      if (ui.filters.maxPrice === previousMax) ui.filters.maxPrice = published.maxPrice(store.products);
    }
    function refreshCatalog() {
      mergeCatalog();
      if (typeof syncGiftNavVisibility === 'function') syncGiftNavVisibility();
      const {path} = parseRoute();
      if(path==='/') { refreshHomeBestsellers(); if(typeof refreshHomeGiftSets==='function')refreshHomeGiftSets(); if(typeof renderHeroSlideDom==='function')renderHeroSlideDom(); updateNavCartCount(); }
      else if (['/cart', '/checkout', '/catalog'].includes(path) || path.startsWith('/product/')) {
        const typing = document.activeElement?.matches?.('input, textarea, select, [contenteditable="true"]');
        if (!typing || path !== '/checkout') renderRoute();
        else updateNavCartCount();
      }
      else updateNavCartCount();
      if (!document.getElementById('search-modal')?.classList.contains('hidden')) renderSearchModal();
      if (!document.getElementById('filter-drawer')?.classList.contains('hidden')) openFilterDrawer();
    }`);
  swap('        window.MedarComments?.applyProducts(store.products);', `        localProducts = store.products;
        mergeCatalog();
        if(parseRoute().path==='/') { refreshHomeBestsellers();updateNavCartCount();renderHeroSlideDom();renderBoxBuilderDom();return; }`);
  swap('MedarStore.save(store);', 'MedarStore.save({...store,products:localProducts});');
  swap(`    void window.MedarComments?.loadProducts().then(loaded => {
      if (!loaded) return;
      window.MedarComments.applyProducts(store.products);
      renderRoute();
    });`, `    const reloadSharedStock=(force=false)=>window.MedarSharedStock?.load({force}) ?? Promise.resolve(false);
    void published.load().then(() => {
      catalogPending = false;
      refreshCatalog();
    });
    function refreshSharedStock(force=false) {
      // This async path must not replace checkout fields or the payment result.
      const canRender=()=>{
        const path=parseRoute().path;
        return !catalogPending && (['/', '/catalog', '/cart'].includes(path)||path.startsWith('/product/'));
      };
      if(!force && (document.visibilityState!=='visible' || !canRender()))return;
      void reloadSharedStock(force).then(changed=>{
        if(changed && canRender())refreshCatalog();
      });
    }
    refreshSharedStock(true);
    const onSharedStockRoute=()=>{
      const route=parseRoute();
      if(route.path!=='/order-success')refreshSharedStock();
      else if(route.params.has('cod'))refreshSharedStock(true);
    };
    window.addEventListener('hashchange',onSharedStockRoute);
    window.addEventListener('popstate',onSharedStockRoute);
    window.addEventListener('medar:routechange',onSharedStockRoute);
    window.addEventListener('pageshow',event=>{if(event.persisted)refreshSharedStock(true);});
    document.addEventListener('visibilitychange',()=>refreshSharedStock());
    setInterval(()=>refreshSharedStock(),15000);
    let lastCatalogRefresh=Date.now();
    function refreshOpenedCatalog() {
      const path=parseRoute().path;
      if (document.visibilityState!=='visible'||!(['/', '/catalog', '/cart', '/checkout'].includes(path)||path.startsWith('/product/'))||
          document.activeElement?.matches('input, textarea, select, [contenteditable="true"]'))return;
      refreshSharedStock();
      if (Date.now()-lastCatalogRefresh<(path==='/'?30000:1000))return;
      lastCatalogRefresh=Date.now();
      void published.load().then(changed=>{if(changed&&!catalogPending)refreshCatalog();});
      if (typeof refreshAllStorefrontSettings === 'function') refreshAllStorefrontSettings();
    }
    window.addEventListener('focus',refreshOpenedCatalog);
    window.addEventListener('pageshow',event=>{if(event.persisted)refreshOpenedCatalog();});
    window.MedarStore?.onAdminSync?.((payload)=>{
      lastCatalogRefresh=0;
      const section=payload?.section||'all';
      if(['all','catalog','discounts'].includes(section)){
        void published.load().then(()=>{catalogPending=false;refreshCatalog();});
        refreshSharedStock(true);
      }
      if(typeof refreshAllStorefrontSettings==='function')refreshAllStorefrontSettings(section);
      if(['all','translations','catalog'].includes(section))window.MedarI18n?.reloadTranslations?.();
    });
    if (store.products.length) void window.MedarComments?.loadProducts().then(loaded => {
      if (loaded) refreshCatalog();
    });`);

  // Resolve published product lines from the current projection. A stale
  // reference can be removed but must not reveal or order a hidden product.
  swap('    function cartTotals() {', `    function isCanonicalRef(item) {
      return published.isCanonicalId(item?.prodId) ||
        (item?.type === 'box' && Array.isArray(item.comps) && item.comps.some(part => published.isCanonicalId(part?.prodId)));
    }
    function visibleItem(it) {
      if (!isCanonicalRef(it)) return true;
      return it.type === 'prod' && published.has(it.prodId) && it.vIdx === 0 &&
        Number.isInteger(it.qty) && it.qty >= 1 && it.qty <= 99;
    }
    function visibleCart() { return store.cart.filter(visibleItem); }
    function cartTotals() {`);
  swap('store.cart.forEach(item => {', 'visibleCart().forEach(item => {');
  swap('${store.cart.map((it, i) => {', `\${store.cart.map((it, i) => {
                if (!visibleItem(it)) return \`<div class="bento-surface rounded-[26px] p-4 flex justify-between"><span>Товар недоступний</span><button onclick="removeCartItem(\${i})" title="Видалити">✕</button></div>\`;`);
  swap('      return store.cart.map((it, i) => {', `      return store.cart.map((it, i) => {
        if (!visibleItem(it)) return '';`);
  swap('store.boxSlots.forEach(sl => {\n        if (sl && getP(sl.prodId)) {',
       'store.boxSlots.forEach(sl => {\n        if (sl && !isCanonicalRef(sl) && getP(sl.prodId)) {');
  swap('slotsEl.innerHTML = store.boxSlots.map((sl, i) => {\n        if (sl && getP(sl.prodId)) {',
       'slotsEl.innerHTML = store.boxSlots.map((sl, i) => {\n        if (sl && !isCanonicalRef(sl) && getP(sl.prodId)) {');
  swap('    function pickBoxItem(id) {\n      const idx = store.boxSlots.findIndex(s => !s);',
       '    function pickBoxItem(id) {\n      if (published.isCanonicalId(id)) return;\n      const idx = store.boxSlots.findIndex(s => !s || isCanonicalRef(s));');
  swap('if (store.boxSlots.some(s => !s)) return;',
       'if (store.boxSlots.some(s => !s || isCanonicalRef(s))) return;');
  // Imported items have no online inventory and cannot be an upsell.
  swap('const showBox = boxPool.some(id => getP(id)?.ch?.site && getP(id)?.variants?.length);',
       'const showBox = boxPool.some(id => !published.isCanonicalId(id) && getP(id)?.ch?.site && getP(id)?.variants?.length);');
  swap("if (!p?.ch?.site || !p.variants?.length) return '';", "if (!p?.ch?.site || !p.variants?.length || published.isCanonicalId(id)) return '';");
  // Published products use the same canRequest gate as detail cards and cart.

  swap('if (!samePage) {productComments = null;selectedLinkVariant=null;}', `if (!samePage) {
        productComments = null;
        selectedLinkVariant = null;
        ui.prodDetailImgIdx = 0;
        ui.prodDetailTab = 'desc';
        ui.prodQty = 1;
      }`);
  // An unknown product stays non-indexable even while the catalogue is loading.
  swap('main.innerHTML = prod ? viewProduct(prod) : ', `main.innerHTML = prod ? viewProduct(prod) :
          catalogPending ? beeLoaderHtml('Завантажуємо сторінку товару…', 'prom-loading prom-loading--page') : `);
  swap('function emptyCatalogHtml() {', `function emptyCatalogHtml() {
      if (catalogPending && !store.products.length) return beeLoaderHtml('Завантажуємо каталог…', 'prom-loading');`);
  swap('const SEO_BASE_URL = \'https://aleksvo1.github.io/Medar/\';', "const SEO_BASE_URL = location.origin + '/';");
  swap('      document.title = title;', `      const details = published.meta(prod);
      if (details) { title = details.title; desc = details.summary; }
      const url = prod ? (useHashRouting() ? SEO_BASE_URL + '#/product/' + encodeURIComponent(prod.id) : SEO_BASE_URL + 'product/' + encodeURIComponent(prod.id)) : SEO_BASE_URL;
      const image = toAbsoluteSeoUrl(prod?.img);
      document.head.querySelector('link[rel="canonical"]').href = url;
      setMetaTag('property', 'og:url', url);
      setMetaTag('property', 'og:image', image);
      setMetaTag('name', 'twitter:image', image);
      document.title = title;`);
  swap('name: prod.name,','name: details?.name || prod.name,');
  swap('sku: prod.sku || prod.id,','sku: details?.sku || prod.sku || prod.id,');
  swap("description: prod.desc || prod.sub || '',","description: details?.description || prod.desc || prod.sub || '',");

  // Match category descendants and preserve the site's existing category shortcuts.
  swap('...(MedarStore.CATEGORIES || []).map(c => ({ id: c.id, l: c.label }))',
       '...published.categories(store.products).map(c => ({ id:c.id, l:escapeDeliveryText(window.MedarI18n?.category(c.id, decodeDisplayText(c.label)) || decodeDisplayText(c.label)), depth:c.depth || 0 }))');
  swap('p.ch.site && p.cat === cid','p.ch.site && published.matches(p,cid)');
  swap("f.cat !== 'all' && p.cat !== f.cat","f.cat !== 'all' && !published.matches(p,f.cat)");
  swap('<span class="leading-snug">${c.l}</span>', '<span class="leading-snug" style="overflow-wrap:anywhere;padding-inline-start:${Math.min(c.depth || 0,3)*10}px">${c.l}</span>');
  swap("if (params.has('cat')) ui.filters.cat = params.get('cat') || 'all';",
       "if (!samePage || params.has('cat')) ui.filters.cat = params.get('cat') || 'all';");
  swap('    function setFilter(key, val) {', `    function setFilter(key, val) {
      if (key === 'cat') history.replaceState(null, '', val === 'all' ? '#/catalog' : '#/catalog?cat=' + encodeURIComponent(val));`);
  swap('    function resetFilters() {', `    function resetFilters() {
      history.replaceState(null, '', '#/catalog');`);
  swap('        maxPrice: 800,', '        maxPrice: published.maxPrice(store.products),');
  swap("cat: 'all', maxPrice: 800,", "cat: 'all', maxPrice: published.maxPrice(store.products),");
  swap('min="150" max="800" step="10"', 'min="0" max="${published.maxPrice(store.products)}" step="10"');
  swap("setFilter('maxPrice', 800)", "setFilter('maxPrice', ${published.maxPrice(store.products)})");
  swap('value="${f.q}"', 'value="${escapeDeliveryText(f.q)}"');
  swap('if (q && !p.name.toLowerCase().includes(q)', 'if (q && !window.MedarI18n?.matchesSearch(p,q) && !published.meta(p)?.search.includes(q) && !p.name.toLowerCase().includes(q)');
  swap('p.ch.site && (!q ||', 'p.ch.site && (!q || window.MedarI18n?.matchesSearch(p,q) || published.meta(p)?.search.includes(q) || published.meta(p)?.description.toLowerCase().includes(q) ||');

  // Imported items display their source gallery, real unit/price and attributes.
  // The reusable product card is emitted separately by prepare-storefront-catalog.
  swap('<img src="${p.img}" alt="${p.name}" class="${p.blend ? \'max-h-11',
       '<img loading="lazy" referrerpolicy="no-referrer" src="${p.img}" alt="${p.name}" class="${p.blend ? \'max-h-11');
  swap('const v = p.variants[0], qty = getStock(p, 0);', `const v = p.variants[0], qty = getStock(p, 0);
              const available = canRequest(p,0,1);
              const availability = published.has(p.id) ? published.availabilityLabel(p) :
                available ? (Number.isSafeInteger(qty) ? 'В наявності ('+qty+' шт.)' : 'В наявності') : 'Немає в наявності';`);
  swap('<div class="text-xs text-[#6E6E73] truncate">${v.label} • ${p.sub}</div>',
       '<div class="text-xs font-semibold ${available ? \'text-[#047857]\' : \'text-[#DC2626]\'}">${availability}</div>');
  // Set customer input through a text node, never through generated markup.
  swap('Нічого не знайдено за запитом «${inp.value}»',
       'Нічого не знайдено за запитом «<span data-search-no-results-query></span>»');
  swap('      `;\n    }\n\n    // =========================================================================\n    // CUSTOM 2026 LIQUID GLASS DROPDOWNS & API PICKERS',
       '      `;\n      const queryLabel = body.querySelector("[data-search-no-results-query]");\n      if (queryLabel) queryLabel.textContent = inp.value;\n    }\n\n    // =========================================================================\n    // CUSTOM 2026 LIQUID GLASS DROPDOWNS & API PICKERS');
  swap("if (f.inStockOnly && !p.variants.some((v, i) => getStock(p, i) > 0)) return false;",
       "if (f.inStockOnly && !(published.has(p.id) ? published.meta(p)?.inStock : p.variants.some((v, i) => getStock(p, i) > 0))) return false;");
  swap('const relatedBase = getRelatedProducts(p);','const relatedBase = getRelatedProducts(p).slice(0,8);');
  swap('const order = pairingPriority[p.cat] ||', 'const order = (published.has(p.id) ? [p.cat] : pairingPriority[p.cat]) ||');
  swap('const vi = ui.selVar[p.id] ?? 0;\n      const v = p.variants[vi] || p.variants[0];\n      const qtyAvail',
       'const vi = ui.selVar[p.id] ?? 0;\n      const isPublished = published.has(p.id);\n      const v = p.variants[vi] || p.variants[0];\n      const qtyAvail');
  swap('<p>${p.desc}</p>', '<p style="white-space:pre-line">${p.desc}</p>');
  swap('<img src="${im}" alt=""', '<img loading="lazy" referrerpolicy="no-referrer" src="${im}" alt=""');
  when('            <!-- Taste Profile Bars -->','          </div>\n        </div>\n\n        <!-- Product Tabs -->','!isPublished');
  when('            <!-- Variant / Volume Selector (compact on mobile) -->','            <!-- Price + Qty + Buy Actions -->','!isPublished');


};
