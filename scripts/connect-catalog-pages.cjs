'use strict';
const fs=require('node:fs'),path=require('node:path');
module.exports = function connectCatalogPages(swap) {
  swap("        if (!samePage || params.has('cat')) ui.filters.cat = params.get('cat') || 'all';\n        if (params.has('consistency')) ui.filters.consistency = params.get('consistency') || 'all';",
       '        readCatalogLocation(params);');
  swap("      const {path} = parseRoute();\n      if(path==='/')", "      const {path} = parseRoute();\n      const restoreCatalogFocus=path==='/catalog'?keepCatalogFocus():null;\n      if(path==='/')");
  swap("if (!document.getElementById('filter-drawer')?.classList.contains('hidden')) openFilterDrawer();", "if (!document.getElementById('filter-drawer')?.classList.contains('hidden')) openFilterDrawer();\n      restoreCatalogFocus?.();");
  const helpers=fs.readFileSync(path.join(__dirname,'catalog-page-runtime.cjs'),'utf8');
  swap('    function viewCatalog() {\n      const list = getFilteredProducts();',
       helpers+'\n    function viewCatalog() {\n      const list = getFilteredProducts(), panel=catalogWindow(list);');
  swap('            <span id="cat-count" class="text-xs font-semibold text-[#6E6E73] tabular">Знайдено: ${list.length}</span>\n', '');
  swap('<div id="catalog-grid" class=', '<div id="catalog-grid" role="region" tabindex="-1" aria-label="Каталог продукції" class=');
  swap("              ${list.length ? list.map(productCardHtml).join('') : emptyCatalogHtml()}\n            </div>",
       `              \${panel.items.length ? panel.items.map(productCardHtml).join('') : emptyCatalogHtml()}
            </div>
            <div id="catalog-footer">
              <div class="medar-pg-summary">
                <span id="cat-count" role="status" class="text-xs font-semibold text-[#6E6E73] tabular">Знайдено: \${list.length}</span>
                <label class="medar-pg-size" for="catalog-page-size">Показати товари
                  <select id="catalog-page-size" onchange="changeCatalogSize(this.value)">\${[10,20,30,40,50].map(n=>'<option value="'+n+'"'+(ui.catalogSize===n?' selected':'')+'>'+n+'</option>').join('')}</select>
                </label>
              </div>
              <nav id="catalog-pager" onclick="changeCatalogPage(event)" aria-label="Каталог продукції">\${catalogPager(panel)}</nav>
            </div>`);
  swap("      if (key === 'cat') history.replaceState(null, '', val === 'all' ? '#/catalog' : '#/catalog?cat=' + encodeURIComponent(val));\n      ui.filters[key] = val;",
       "      ui.filters[key] = val;\n      ui.catalogPage = 1;\n      writeCatalogLocation(key === 'q' || key === 'maxPrice' ? 'replaceState' : 'pushState');");
  swap("      history.replaceState(null, '', '#/catalog');\n      ui.filters =", "      ui.catalogPage = 1;\n      ui.filters =");
  swap("sort: 'popular' };\n      renderRoute();", "sort: 'popular' };\n      writeCatalogLocation('pushState');\n      renderRoute();");
  swap("      if (grid) grid.innerHTML = list.length ? list.map(productCardHtml).join('') : emptyCatalogHtml();",
       `      if (!grid) return;
      const panel=catalogWindow(list);
      grid.innerHTML=panel.items.length ? panel.items.map(productCardHtml).join('') : emptyCatalogHtml();
      document.getElementById('catalog-pager').innerHTML=catalogPager(panel);`);
  swap('  <link rel="stylesheet" href="./assets/prom-catalog.css" />',
       `  <link rel="stylesheet" href="./assets/prom-catalog.css" />
  <style>
    #catalog-grid{scroll-margin-top:6rem}
    #catalog-footer{display:grid;gap:.85rem;padding:1rem 0;border-top:1px solid #dfdfe2}
    .medar-pg-summary{display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:.5rem}
    #catalog-pager{display:flex;align-items:center;justify-content:center;flex-wrap:wrap;gap:.2rem}
    #catalog-pager:empty{display:none}
    .medar-pg-size{display:inline-flex;align-items:center;gap:.45rem;font-size:.75rem;font-weight:600;color:#52525b}
    .medar-pg-size select,.medar-pg-link{background:white;color:#111113;border:1px solid #dfdfe2;border-radius:999px;font:inherit}
    .medar-pg-size select{padding:.45rem .6rem;min-height:44px;min-width:44px;scroll-margin-block:6rem 1rem;cursor:pointer}
    .medar-pg-link{display:inline-flex;align-items:center;justify-content:center;min-width:44px;min-height:44px;padding:0 .45rem;font-size:.875rem;font-weight:700}
    .medar-pg-link[aria-current=page]{color:#fff;background:#111113;border-color:#111113}
    .medar-pg-link[aria-disabled]{background:#f4f4f5;color:#61616b}
    .medar-pg-numbers{display:inline-flex;align-items:center;justify-content:center;gap:.2rem}
    @media (max-width:560px){#catalog-pager{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:.35rem}#catalog-pager:empty{display:none}.medar-pg-numbers{grid-column:1/-1;grid-row:1;gap:.1rem;flex-wrap:wrap}.medar-pg-link{font-size:.75rem;padding-inline:.3rem}.medar-pg-size{font-size:.75rem}#catalog-pager [data-direction]{grid-row:2}}
    .medar-pg-link:focus-visible,.medar-pg-size select:focus-visible{outline:2px solid #97510a;outline-offset:2px}
    .medar-pg-gap{padding:0 .1rem}
  </style>`);
};
