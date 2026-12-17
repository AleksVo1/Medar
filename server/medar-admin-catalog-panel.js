'use strict';

// Bind the read-only catalogue to the existing inventory table. Do not add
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
  return panel;
};
