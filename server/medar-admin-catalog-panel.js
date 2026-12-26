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
              <span id="admin-inv-shown" class="text-[11px] font-semibold text-[#71717A]"></span>
            </div>
            <div class="px-4 py-2.5 border-b border-[#F0ECE6] bg-[#FAF9F6]/60 flex flex-wrap items-center gap-2">
              <input id="admin-inv-search" type="search" placeholder="Пошук за назвою, SKU або групою..."
                oninput="const q=document.getElementById('admin-q');if(q)q.value=this.value;renderAdmin()"
                class="text-xs rounded-xl px-3 py-2 border border-[#E4E4E7] bg-white flex-1 min-w-[180px] focus:outline-none focus:border-[#C87A14]" />
              <select id="admin-inv-group" aria-label="Фільтр по групах" onchange="renderAdmin()"
                class="text-xs rounded-xl px-3 py-2 border border-[#E4E4E7] bg-white text-[#18181B] min-w-[160px] max-w-[260px] focus:outline-none focus:border-[#C87A14]">
                <option value="">Усі групи</option>
              </select>
              <select id="admin-inv-sort" aria-label="Сортування товарів" onchange="renderAdmin()"
                class="text-xs rounded-xl px-3 py-2 border border-[#E4E4E7] bg-white text-[#18181B] min-w-[170px] focus:outline-none focus:border-[#C87A14]">
                <option value="default">Сортування: за замовчуванням</option>
                <option value="name-asc">Назва: А → Я</option>
                <option value="name-desc">Назва: Я → А</option>
                <option value="price-asc">Ціна: спочатку дешевші</option>
                <option value="price-desc">Ціна: спочатку дорожчі</option>
                <option value="stock-asc">Залишок: спочатку менше</option>
                <option value="stock-desc">Залишок: спочатку більше</option>
                <option value="sku-asc">SKU: А → Я</option>
              </select>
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
  replace('</head>', '  <link rel="stylesheet" href="/admin-preview/catalog-stock.css?v=photos1">\n</head>');
  replace('  <script src="/admin-preview/integrated.js" defer></script>', `  <script src="/admin-preview/product-photos.js?v=1" defer></script>
  <script src="/admin-preview/catalog-admin.js?v=photos2" defer></script>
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
  replace('<img id="ep-img-preview"', '<img data-local-edit id="ep-img-preview"');
  replace('          <div class="flex-1 w-full space-y-2">\n            <div data-local-edit', `          <div class="flex-1 w-full min-w-0 space-y-2">
            <section id="ep-gallery" data-shared-edit aria-labelledby="ep-photo-title">
              <strong id="ep-photo-title">Фото товару</strong>
              <div id="ep-photo-thumbs" role="group" aria-labelledby="ep-photo-title"></div>
              <div class="med-photo-actions">
                <button type="button" id="ep-photo-pick">Завантажити фото</button>
                <input id="ep-photo-files" type="file" accept="image/jpeg,image/png,image/webp" multiple hidden>
                <button type="button" id="ep-photo-generate">Згенерувати фото (ШІ)</button>
                <button type="button" id="ep-photo-remove" aria-label="Видалити фото" title="Видалити фото">✕</button>
              </div>
              <div id="ep-photo-candidate" hidden>
                <img id="ep-photo-before" alt="Фото товару">
                <img id="ep-photo-after" alt="ШІ-фото">
                <div class="med-photo-actions">
                  <button type="button" id="ep-photo-accept">Додати</button>
                  <button type="button" id="ep-photo-discard">Скасувати</button>
                </div>
              </div>
              <span id="ep-photo-notice" role="status" aria-live="polite"></span>
              <details>
                <summary>Посилання</summary>
                <textarea id="ep-published-photos" aria-label="Посилання" rows="2" class="w-full rounded-xl border border-[#E4E4E7] px-3.5 py-2.5"></textarea>
              </details>
            </section>
            <div data-local-edit`);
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
            <label for="ep-published-stock" class="block font-semibold text-[#52525B]">Обліковий залишок до вирахування резервів і попередніх видач<span id="ep-published-stock-unit"></span></label>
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
        <div id="ep-ru-block" data-shared-edit class="rounded-2xl border border-[#E4DED3] bg-[#FAF8F5] p-3.5 space-y-2.5">
          <div class="flex items-center justify-between gap-2 flex-wrap">
            <span class="text-xs font-bold text-[#1C1917]">Російська версія (RU)</span>
            <button id="ep-ai-ru-btn" type="button" class="px-3 py-1.5 rounded-full bg-white border border-[#D6CFC5] hover:border-[#B86B14] text-[11px] font-bold text-[#1C1917] cursor-pointer transition">Перекласти на RU (ШІ)</button>
          </div>
          <div class="space-y-1">
            <label for="ep-name-ru" class="block text-[11px] font-semibold text-[#52525B]">Назва (RU)</label>
            <input id="ep-name-ru" type="text" maxlength="300" placeholder="Необов’язково — якщо порожньо, на сайті буде українська"
              class="w-full rounded-xl bg-white border border-[#E4E4E7] px-3.5 py-2 text-xs focus:outline-none focus:border-[#B86B14]" />
          </div>
          <div class="space-y-1">
            <label for="ep-desc-ru" class="block text-[11px] font-semibold text-[#52525B]">Опис (RU)</label>
            <textarea id="ep-desc-ru" rows="3" maxlength="12000" placeholder="Опис товару російською…"
              class="w-full rounded-xl bg-white border border-[#E4E4E7] px-3.5 py-2 text-xs focus:outline-none focus:border-[#B86B14]"></textarea>
          </div>
          <p id="ep-ru-status" class="text-[11px] text-[#78716C]" hidden></p>
        </div>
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
