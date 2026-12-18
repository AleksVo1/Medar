'use strict';

// Bind the server catalogue to the existing inventory table. Do not add
// projection records to store.products: local SKU handlers use that list.
module.exports = function connectInventoryCatalog(panel) {
  function replace(from, to) {
    const i = panel.indexOf(from);
    if (i < 0 || panel.indexOf(from, i + from.length) !== -1) throw new Error('inventory template mismatch');
    panel = panel.slice(0, i) + to + panel.slice(i + from.length);
  }
  replace('              <div id="admin-filter-pills" class="flex flex-wrap gap-1.5 text-xs"></div>\n            </div>', `              <div id="admin-filter-pills" class="flex flex-wrap gap-1.5 text-xs"></div>
            </div>
            <div id="admin-catalog-status" class="px-4 text-xs text-[#71717A]" hidden>
              <span id="admin-catalog-message" role="status"></span>
              <button id="admin-catalog-retry" type="button" class="py-3 font-semibold underline cursor-pointer" hidden>Спробувати ще раз</button>
            </div>`);
  replace('      let low = 0, gCnt = 0;\n      store.products.forEach(p => { if (p.ch.google) gCnt++; p.variants.forEach((v, i) => { if (getStock(p, i) < 5) low++; }); });',
    `      const catalog = window.MedarAdminCatalog;
      const inventoryLocal = catalog ? catalog.localRows(store.products) : store.products;
      const inventoryCount = inventoryLocal.length + (catalog?.count() || 0);
      const gCnt = store.products.filter(p => p.ch.google).length;
      let low = 0;
      inventoryLocal.forEach(p => { p.variants.forEach((v, i) => { if (getStock(p, i) < 5) low++; }); });`);
  replace('`${store.products.length} активних SKU в базі`', '`${inventoryCount} активних SKU в базі`');
  replace('`Усі товари (${store.products.length})`', '`Усі товари (${inventoryCount})`');
  replace('      const rows = store.products.filter(p => (!q', '      const rows = inventoryLocal.filter(p => (!q');
  replace("      document.getElementById('admin-inv-body').innerHTML = rows.map(p => {", `      const inventoryBody = document.getElementById('admin-inv-body');
      inventoryBody.innerHTML = rows.map(p => {`);
  replace("      }).join('') || `<tr><td colspan=\"\${own ? 6 : 5}\" class=\"px-4 py-3 text-[#71717A]\">—</td></tr>`;", `      }).join('');
      catalog?.appendRows(inventoryBody, q, f, own);
      if (!inventoryBody.childElementCount) inventoryBody.innerHTML = \`<tr><td colspan="\${own ? 6 : 5}" class="px-4 py-3 text-[#71717A]">—</td></tr>\`;`);
  replace('<table class="w-full text-left border-collapse text-xs">', '<table id="medar-inventory-table" role="table" class="w-full text-left border-collapse text-xs">');
  replace('<tbody id="admin-inv-body"', '<tbody id="admin-inv-body" role="rowgroup"');
  replace('</head>', '  <link rel="stylesheet" href="/admin-preview/catalog-stock.css?v=1">\n</head>');
  replace('  <script src="/admin-preview/integrated.js" defer></script>', `  <script src="/admin-preview/catalog-admin.js?v=stock1" defer></script>
  <script src="/admin-preview/integrated.js" defer></script>`);
  replace('    /* Scroll inside the dialog, not the page. */', `    #edit-product-modal[data-shared-product] [data-local-edit],
    #edit-product-modal:not([data-shared-product]) [data-shared-edit] { display:none !important; }
    #edit-product-modal [data-catalog-inventory][hidden] { display:none !important; }
    @media (max-width: 400px) {
      #edit-product-modal [data-catalog-inventory] { grid-template-columns:minmax(0,1fr); }
    }
    #edit-product-modal[data-shared-product] #ep-gwarn { display:none !important; }
    #edit-product-modal input, #edit-product-modal textarea { min-width:0; }
    /* Scroll inside the dialog, not the page. */`);
  replace(`            <div class="font-bold text-[#18181B]">Фотографія товару та ШІ-генерація</div>
            <div class="flex flex-wrap gap-2">`, `            <div data-local-edit class="font-bold text-[#18181B]">Фотографія товару та ШІ-генерація</div>
            <div data-local-edit class="flex flex-wrap gap-2">`);
  replace('            <input id="ep-img-url" type="text"', '            <input data-local-edit id="ep-img-url" type="text"');
  replace('        <!-- Core Fields -->', `        <div data-shared-edit class="space-y-1">
          <label for="ep-published-photos" class="block font-semibold text-[#52525B]">Фото товару</label>
          <textarea id="ep-published-photos" aria-describedby="ep-published-photo-help" rows="3"
            class="w-full rounded-xl border border-[#E4E4E7] px-3.5 py-2.5"></textarea>
          <p id="ep-published-photo-help" class="text-[#71717A]">Посилання з images.prom.ua, по одному на рядок.</p>
        </div>
        <!-- Core Fields -->`);
  replace(`              <button type="button" onclick="generateAiProductDescription('edit')" class="px-3.5`, `              <button data-local-edit type="button" onclick="generateAiProductDescription('edit')" class="px-3.5`);
  for (const id of ['ep-badge','ep-sub','ep-comp','ep-origin']) {
    const from=`<div class="space-y-1">
              <label for="${id}"`;
    const adjusted=id==='ep-badge'||id==='ep-sub'?from.replace('              <label','            <label'):from;
    replace(adjusted,adjusted.replace('<div class=', '<div data-local-edit class='));
  }
  replace('        <!-- Description & Composition -->', `        <div data-shared-edit class="space-y-1">
          <label for="ep-price" class="block font-semibold text-[#52525B]">Ціна (₴)</label>
          <input id="ep-price" type="number" inputmode="decimal" min="0.01" max="1000000" step="0.01"
            class="w-full rounded-xl border border-[#E4E4E7] px-3.5 py-2.5 tabular" />
        </div>
        <div data-shared-edit data-catalog-inventory class="grid grid-cols-2 gap-2">
          <div class="min-w-0 space-y-1">
            <label for="ep-published-stock" class="block font-semibold text-[#52525B]">На складі<span id="ep-published-stock-unit"></span></label>
            <input id="ep-published-stock" type="number" inputmode="decimal" min="0" max="1000000" step="0.001"
              class="w-full rounded-xl border border-[#E4E4E7] px-3.5 py-2.5 tabular" />
          </div>
          <div class="min-w-0 space-y-1">
            <label for="ep-published-cost" class="block font-semibold text-[#52525B]">Закупівельна ціна (₴)</label>
            <input id="ep-published-cost" type="number" inputmode="decimal" min="0" max="1000000" step="0.01"
              class="w-full rounded-xl border border-[#E4E4E7] px-3.5 py-2.5 tabular" />
          </div>
        </div>
        <div id="ep-stock-breakdown" data-stock-review data-shared-edit hidden></div>
        <!-- Description & Composition -->`);
  replace('        <!-- Variants (Volumes, Prices, Cost, Stock) -->\n        <div class="space-y-2">', '        <!-- Variants (Volumes, Prices, Cost, Stock) -->\n        <div data-local-edit class="space-y-2">');
  replace('        <label class="flex items-center gap-2"><input id="ep-g"', `        <p id="ep-product-status" data-shared-edit role="status" class="text-[#71717A]" hidden></p>
        <label class="flex items-center gap-2"><input id="ep-site" type="checkbox" class="accent-[#C87A14]" /> Показувати на сайті</label>
        <label data-local-edit class="flex items-center gap-2"><input id="ep-g"`);
  replace('    function openEditProductModal(id) {', `    function openEditProductModal(id) {
      if (window.MedarAdminCatalog?.open(id)) return;`);
  replace("      document.getElementById('ep-g').checked = Boolean(p.ch?.google);", `      document.getElementById('ep-g').checked = Boolean(p.ch?.google);
      document.getElementById('ep-site').checked = Boolean(p.ch?.site);`);
  replace('    function closeEditProductModal() {', `    function closeEditProductModal() {
      if (window.MedarAdminCatalog?.close() === false) return;`);
  replace('    function saveEditedProduct(e) {\n      e.preventDefault();', `    function saveEditedProduct(e) {
      e.preventDefault();
      if (window.MedarAdminCatalog?.save()) return;
      if (adminUi.role !== 'owner') return;`);
  replace("      p.ch.google = cat !== 'apitherapy' && document.getElementById('ep-g').checked;", `      p.ch.google = cat !== 'apitherapy' && document.getElementById('ep-g').checked;
      p.ch.site = document.getElementById('ep-site').checked;`);
  replace("      toast(`Товар «\${p.name}» оновлено на вітрині!`, 'ok');", "      toast(`Товар «\${p.name}» збережено.`, 'ok');");
  replace('    function deleteProduct(id, fromModal = false) {', `    function deleteProduct(id, fromModal = false) {
      if (window.MedarAdminCatalog?.remove(id, fromModal)) return;`);
  return panel;
};
