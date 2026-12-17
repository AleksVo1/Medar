'use strict';
// Bind the public projection to the existing templates. Each swap is guarded
// by prepare-storefront-catalog.cjs; a template mismatch stops the build.
module.exports = function connectPublishedCatalog(swap, when) {
  swap('<script src="./shared-data.js"></script>', `<script src="./shared-data.js"></script>
  <script src="./assets/prom-catalog.js"></script>
  <link rel="stylesheet" href="./assets/prom-catalog.css" />`);
  swap('    let store = MedarStore.load();', `    let store = MedarStore.load();
    let localProducts = store.products;
    let catalogPending = true;
    const published = window.MedarPublished;
    store.products = published.merge(localProducts);
    function mergeCatalog() {
      const previousMax = published.maxPrice(store.products);
      store.products = published.merge(localProducts);
      if (ui.filters.maxPrice === previousMax) ui.filters.maxPrice = published.maxPrice(store.products);
    }
    function refreshCatalog() {
      mergeCatalog();
      const {path} = parseRoute();
      if (path === '/' || path === '/catalog' || path.startsWith('/product/')) renderRoute();
      if (path === '/checkout') renderPaymentControls();
      if (!document.getElementById('search-modal')?.classList.contains('hidden')) renderSearchModal();
      if (!document.getElementById('filter-drawer')?.classList.contains('hidden')) openFilterDrawer();
    }`);
  swap('        window.MedarComments?.applyProducts(store.products);', `        localProducts = store.products;
        mergeCatalog();`);
  swap('MedarStore.save(store);', 'MedarStore.save({...store,products:localProducts});');
  swap(`    void window.MedarComments?.loadProducts().then(loaded => {
      if (!loaded) return;
      window.MedarComments.applyProducts(store.products);
      renderRoute();
    });`, `    void published.load().then(loaded => {
      catalogPending = false;
      if (loaded || parseRoute().path.startsWith('/product/') || parseRoute().path === '/catalog') refreshCatalog();
    });
    let lastCatalogRefresh=0;
    function refreshOpenedCatalog() {
      const path=parseRoute().path;
      if (document.visibilityState!=='visible'||!(path==='/'||path==='/catalog'||path.startsWith('/product/'))||
          document.activeElement?.matches('input, textarea, select, [contenteditable="true"]'))return;
      if (Date.now()-lastCatalogRefresh<1000)return;
      lastCatalogRefresh=Date.now();
      void published.load().then(changed=>{if(changed&&!catalogPending)refreshCatalog();});
    }
    window.addEventListener('focus',refreshOpenedCatalog);
    window.addEventListener('pageshow',event=>{if(event.persisted)refreshOpenedCatalog();});
    if (store.products.length) void window.MedarComments?.loadProducts().then(loaded => {
      if (loaded) refreshCatalog();
    });`);

  // The cart and box builder can reference stale records separately from the
  // product list. Exclude those references from display and checkout without
  // rewriting the persisted cart, local products or gift slots.
  swap('    function cartTotals() {', `    function isCanonicalRef(item) {
      return published.isCanonicalId(item?.prodId) ||
        (item?.type === 'box' && Array.isArray(item.comps) && item.comps.some(part => published.isCanonicalId(part?.prodId)));
    }
    function visibleCart() { return store.cart.filter(item => !isCanonicalRef(item)); }
    function cartTotals() {`);
  swap('store.cart.forEach(item => {', 'visibleCart().forEach(item => {');
  swap('    function viewCart() {\n      if (!store.cart.length) {',
       '    function viewCart() {\n      if (!visibleCart().length) {');
  swap('    function viewCheckout() {\n      if (!store.cart.length) {',
       '    function viewCheckout() {\n      if (!visibleCart().length) {');
  swap('${store.cart.map((it, i) => {','${store.cart.map((it, i) => {\n                if (isCanonicalRef(it)) return \'\';');
  swap('${store.cart.map(it => {','${visibleCart().map(it => {');
  swap(`      if (!store.cart.length || store.cart.length>20 || ui.promoApplied || !deliverySettings[c.carrier]) return null;
      if (!store.cart.every(it=>it.type==='prod' && getP(it.prodId)?.variants[it.vIdx] &&
          Number.isInteger(it.qty) && it.qty>=1 && it.qty<=99)) return null;
      return store.cart.map(it=>({productId:it.prodId,variantIndex:it.vIdx,quantity:it.qty}));`,
       `      const cart = visibleCart();
      if (!cart.length || cart.length>20 || ui.promoApplied || !deliverySettings[c.carrier]) return null;
      if (!cart.every(it=>it.type==='prod' && getP(it.prodId)?.variants[it.vIdx] &&
          Number.isInteger(it.qty) && it.qty>=1 && it.qty<=99)) return null;
      return cart.map(it=>({productId:it.prodId,variantIndex:it.vIdx,quantity:it.qty}));`);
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
  swap('const crossSells = [...priorityProds, ...extraProds].slice(0, 8);',
       'const crossSells = [...priorityProds, ...extraProds].filter(p=>!published.isCanonicalId(p.id)).slice(0, 8);');

  swap('if (!samePage) {productComments = null;selectedLinkVariant=null;}', `if (!samePage) {
        productComments = null;
        selectedLinkVariant = null;
        ui.prodDetailImgIdx = 0;
        ui.prodDetailTab = 'desc';
        ui.prodQty = 1;
      }`);
  // An unknown product stays non-indexable even while the catalogue is loading.
  swap('main.innerHTML = prod ? viewProduct(prod) : ', `main.innerHTML = prod ? viewProduct(prod) :
          catalogPending ? '<div class="prom-loading" aria-busy="true"></div>' : `);
  swap('function emptyCatalogHtml() {', `function emptyCatalogHtml() {
      if (catalogPending && !store.products.length) return '<div class="prom-loading" aria-busy="true"></div>';`);
  swap('const SEO_BASE_URL = \'https://aleksvo1.github.io/Medar/\';', "const SEO_BASE_URL = location.origin + '/';");
  swap('      document.title = title;', `      const details = published.meta(prod);
      if (details) { title = details.title; desc = details.summary; }
      const url = prod ? SEO_BASE_URL + '#/product/' + encodeURIComponent(prod.id) : SEO_BASE_URL;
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
       '...published.categories(store.products).map(c => ({ id:c.id, l:c.label, depth:c.depth || 0 }))');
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
  swap('if (q && !p.name.toLowerCase().includes(q)', 'if (q && !published.meta(p)?.search.includes(q) && !p.name.toLowerCase().includes(q)');
  swap('p.ch.site && (!q ||', 'p.ch.site && (!q || published.meta(p)?.search.includes(q) || published.meta(p)?.description.toLowerCase().includes(q) ||');

  // Imported items display their source gallery, real unit/price and attributes.
  // Omit invented ratings, taste data, and a redundant single-option picker.
  swap('<article class="bento-product rounded-[28px] p-5 flex flex-col justify-between">',
       '<article class="bento-product rounded-[28px] p-5 flex flex-col justify-between" ${published.has(p.id) ? \'data-prom-card\' : \'\'}>');
  swap('<img src="${p.img}" alt="${p.name}" class="prod-photo ', '<img loading="lazy" decoding="async" referrerpolicy="no-referrer" src="${p.img}" alt="${p.name}" class="prod-photo ');
  swap('<img src="${p.img}" alt="${p.name}" class="${p.blend ? \'max-h-11',
       '<img loading="lazy" referrerpolicy="no-referrer" src="${p.img}" alt="${p.name}" class="${p.blend ? \'max-h-11');
  swap('${v.label} • ${p.sub}', '${v.label}${p.sub ? " • " + p.sub : ""}');
  swap("const pill = qty === 0 ? 'Немає' : qty < 5 ? \`Лише \${qty} шт.\` : p.badge;",
       "const publicStock=published.meta(p)?.inStock;\n      const pill = published.has(p.id) ? (publicStock ? 'В наявності' : 'Немає') : qty === 0 ? 'Немає' : qty < 5 ? \`Лише \${qty} шт.\` : p.badge;");
  swap("${qty < 5 ? 'bg-[#FEE2E2] text-[#B91C1C]' : 'bg-white text-[#111113] shadow-sm'}",
       "${publicStock ? 'bg-[#ECFDF5] text-[#047857]' : qty < 5 ? 'bg-[#FEE2E2] text-[#B91C1C]' : 'bg-white text-[#111113] shadow-sm'}");
  swap("if (f.inStockOnly && !p.variants.some((v, i) => getStock(p, i) > 0)) return false;",
       "if (f.inStockOnly && !(published.has(p.id) ? published.meta(p)?.inStock : p.variants.some((v, i) => getStock(p, i) > 0))) return false;");
  swap("<span class=\"font-semibold ${qtyAvail > 0 ? 'text-[#047857]' : 'text-[#DC2626]'}\">${qtyAvail > 0 ? `В наявності (${qtyAvail} шт.)` : 'Немає в наявності'}</span>",
       "<span class=\"font-semibold ${(isPublished ? published.meta(p)?.inStock : qtyAvail > 0) ? 'text-[#047857]' : 'text-[#DC2626]'}\">${isPublished ? (published.meta(p)?.inStock ? 'В наявності' : 'Немає в наявності') : qtyAvail > 0 ? `В наявності (${qtyAvail} шт.)` : 'Немає в наявності'}</span>");
  swap('const relatedBase = getRelatedProducts(p);','const relatedBase = getRelatedProducts(p).slice(0,8);');
  swap('const order = pairingPriority[p.cat] ||', 'const order = (published.has(p.id) ? [p.cat] : pairingPriority[p.cat]) ||');
  swap('const vi = ui.selVar[p.id] ?? 0;\n      const v = p.variants[vi] || p.variants[0];\n      const qtyAvail',
       'const vi = ui.selVar[p.id] ?? 0;\n      const isPublished = published.has(p.id);\n      const v = p.variants[vi] || p.variants[0];\n      const qtyAvail');
  swap('<section class="max-w-[1320px] mx-auto px-4 sm:px-6 space-y-8 lg:space-y-12">\n        <!-- Breadcrumbs -->',
       '<section class="max-w-[1320px] mx-auto px-4 sm:px-6 space-y-8 lg:space-y-12" ${isPublished ? \'data-prom-detail\' : \'\'}>\n        <!-- Breadcrumbs -->');
  swap('<p>${p.desc}</p>', '<p style="white-space:pre-line">${p.desc}</p>');
  swap('<img src="${activeImg}" alt="${p.name}"', '<img referrerpolicy="no-referrer" src="${activeImg}" alt="${p.name}"');
  swap('<img src="${im}" alt=""', '<img loading="lazy" referrerpolicy="no-referrer" src="${im}" alt=""');
  swap('<div class="flex gap-2.5">\n                ${imgs.map', '<div class="flex gap-2.5 prom-thumbs">\n                ${imgs.map');
  swap('<span class="font-bold text-[#111113]">★ ${p.rating} (${p.reviewsCount} відгуків)</span>\n          <span class="opacity-30">•</span>',
       '${isPublished ? \'\' : `<span class="font-bold text-[#111113]">★ ${p.rating} (${p.reviewsCount} відгуків)</span><span class="opacity-30">•</span>`}');
  when('            <!-- Taste Profile Bars -->','          </div>\n        </div>\n\n        <!-- Product Tabs -->','!isPublished');
  when('            <!-- Variant / Volume Selector (compact on mobile) -->','            <!-- Price + Qty + Buy Actions -->','!isPublished');
  when('                <div class="inline-flex items-center gap-3 bg-white rounded-full px-3 py-1.5 border border-black/[0.07]">','              </div>\n              <div class="grid grid-cols-1 sm:grid-cols-2 gap-2.5">','!isPublished');
  swap('${v.price * ui.prodQty} ₴', '${isPublished ? v.price : v.price * ui.prodQty} ₴${isPublished ? " / " + v.label : ""}');
};
