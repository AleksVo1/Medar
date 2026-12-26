'use strict';
const fs=require('node:fs'),path=require('node:path');
module.exports = function connectCatalogPages(swap) {
  swap("        if (!samePage || params.has('cat')) ui.filters.cat = params.get('cat') || 'all';\n        if (params.has('consistency')) ui.filters.consistency = params.get('consistency') || 'all';",
       '        readCatalogLocation(params);');
  swap("      const {path} = parseRoute();\n      if(path==='/')", "      const {path} = parseRoute();\n      const restoreCatalogFocus=path==='/catalog'?keepCatalogFocus():null;\n      if(path==='/')");
  swap("if (!document.getElementById('filter-drawer')?.classList.contains('hidden')) openFilterDrawer();", "if (!document.getElementById('filter-drawer')?.classList.contains('hidden')) openFilterDrawer();\n      restoreCatalogFocus?.();");
  const helpers=fs.readFileSync(path.join(__dirname,'catalog-page-runtime.cjs'),'utf8');
  swap('    function viewCatalog() {\n      const list = getFilteredProducts();',
       helpers+'\n    function viewCatalog() {\n      const list = getFilteredProducts(), panel=catalogWindow(list,filteredGiftSets());');
  swap('            <span id="cat-count" class="text-xs font-semibold text-[#6E6E73] tabular">Знайдено: ${list.length}</span>\n', '');
  swap('<div id="catalog-grid" class=', '<div id="catalog-grid" role="region" tabindex="-1" aria-label="Каталог продукції" class=');
  swap("              ${list.length ? list.map(productCardHtml).join('') : emptyCatalogHtml()}\n            </div>",
       `              \${panel.items.length ? panel.items.map(productCardHtml).join('') : emptyCatalogHtml()}
            </div>
            <div id="catalog-footer">
              <div class="medar-pg-summary">
                <span id="cat-count" role="status" class="text-xs font-semibold text-[#6E6E73] tabular">Знайдено: \${totalCount}</span>
                <div class="medar-pg-size">
                  <span>Показати товари</span>
                  <div class="medar-pg-size-wrap">
                    <button type="button" id="catalog-page-size" class="medar-pg-size-btn" aria-haspopup="listbox" aria-expanded="false" aria-controls="catalog-page-size-menu" onclick="toggleCatalogSizeMenu(event)">
                      <span id="catalog-page-size-label">\${ui.catalogSize}</span>
                      <svg class="medar-pg-size-chev" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 9l6 6 6-6"/></svg>
                    </button>
                    <div id="catalog-page-size-menu" class="medar-pg-size-menu" role="listbox" hidden>
                      \${[10,20,30,40,50].map(n=>'<button type="button" role="option" data-size="'+n+'" aria-selected="'+(ui.catalogSize===n)+'" onclick="pickCatalogSize('+n+')"><span>'+n+'</span><svg class="medar-pg-size-check" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 13l4 4L19 7"/></svg></button>').join('')}
                    </div>
                  </div>
                </div>
              </div>
              <nav id="catalog-pager" onclick="changeCatalogPage(event)" aria-label="Каталог продукції">\${catalogPager(panel)}</nav>
            </div>`);
  swap("      if (key === 'cat') history.replaceState(null, '', val === 'all' ? '#/catalog' : '#/catalog?cat=' + encodeURIComponent(val));\n      ui.filters[key] = val;",
       "      ui.filters[key] = val;\n      ui.catalogPage = 1;\n      writeCatalogLocation(key === 'q' || key === 'maxPrice' ? 'replaceState' : 'pushState');");
  swap("      history.replaceState(null, '', '#/catalog');\n      ui.filters =", "      ui.catalogPage = 1;\n      ui.filters =");
  swap("sort: 'popular' };\n      renderRoute();", "sort: 'popular' };\n      writeCatalogLocation('pushState');\n      renderRoute();");
  swap("      if (grid) grid.innerHTML = list.length ? list.map(productCardHtml).join('') : emptyCatalogHtml();",
       `      if (!grid) return;
      const panel=catalogWindow(list,filteredGiftSets());
      grid.innerHTML=panel.items.length ? panel.items.map(productCardHtml).join('') : emptyCatalogHtml();
      document.getElementById('catalog-pager').innerHTML=catalogPager(panel);`);
  swap('  <link rel="stylesheet" href="./assets/prom-catalog.css?v=bee1" />',
       `  <link rel="stylesheet" href="./assets/prom-catalog.css?v=bee1" />
  <style>
    #catalog-grid{scroll-margin-top:6rem}
    #catalog-footer{display:grid;gap:.85rem;padding:1rem 0;border-top:1px solid #EAE0D2}
    .medar-pg-summary{display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:.5rem}
    #catalog-pager{display:flex;align-items:center;justify-content:center;flex-wrap:wrap;gap:.2rem}
    #catalog-pager:empty{display:none}
    .medar-pg-size{display:inline-flex;align-items:center;gap:.5rem;font-size:.75rem;font-weight:600;color:#52525b}
    .medar-pg-size-wrap{position:relative;display:inline-block}
    .medar-pg-size-btn,.medar-pg-link{background:#fff;color:#1D1814;border:1px solid #EAE0D2;border-radius:999px;font:inherit;transition:border-color .15s ease,background-color .15s ease,color .15s ease,box-shadow .15s ease}
    .medar-pg-size-btn{display:inline-flex;align-items:center;justify-content:space-between;gap:.45rem;min-height:40px;min-width:68px;padding:0 .8rem 0 .95rem;font-size:.8rem;font-weight:700;cursor:pointer;box-shadow:0 2px 8px -4px rgba(28,25,23,.08)}
    .medar-pg-size-btn:hover,.medar-pg-size-btn[aria-expanded=true]{border-color:#B86B14;background:#FFFBF3}
    .medar-pg-size-chev{width:14px;height:14px;color:#6E6359;flex:none;transition:transform .16s ease}
    .medar-pg-size-btn[aria-expanded=true] .medar-pg-size-chev{transform:rotate(180deg);color:#B86B14}
    .medar-pg-size-menu{position:absolute;right:0;bottom:calc(100% + 6px);z-index:35;min-width:88px;padding:5px;border-radius:16px;background:#fff;border:1px solid #EAE0D2;box-shadow:0 14px 36px -12px rgba(28,25,23,.18),0 2px 6px rgba(28,25,23,.04);display:grid;gap:2px}
    .medar-pg-size-menu[hidden]{display:none!important}
    .medar-pg-size-menu button{display:flex;align-items:center;justify-content:space-between;gap:8px;width:100%;padding:7px 10px;border:0;border-radius:11px;background:transparent;color:#1D1814;font-size:.8rem;font-weight:600;cursor:pointer;text-align:left;transition:background-color .12s ease,color .12s ease}
    .medar-pg-size-menu button:hover{background:#FAF6EF}
    .medar-pg-size-menu button[aria-selected=true]{background:#FEF3C7;color:#92400E;font-weight:700}
    .medar-pg-size-check{width:13px;height:13px;flex:none;opacity:0}
    .medar-pg-size-menu button[aria-selected=true] .medar-pg-size-check{opacity:1}
    .medar-pg-link{display:inline-flex;align-items:center;justify-content:center;min-width:44px;min-height:44px;padding:0 .45rem;font-size:.875rem;font-weight:700}
    .medar-pg-link[aria-current=page]{color:#fff;background:#111113;border-color:#111113}
    .medar-pg-link[aria-disabled]{background:#f4f4f5;color:#61616b}
    .medar-pg-numbers{display:inline-flex;align-items:center;justify-content:center;gap:.2rem}
    @media (max-width:560px){#catalog-pager{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:.35rem}#catalog-pager:empty{display:none}.medar-pg-numbers{grid-column:1/-1;grid-row:1;gap:.1rem;flex-wrap:wrap}.medar-pg-link{font-size:.75rem;padding-inline:.3rem}.medar-pg-size{font-size:.75rem}#catalog-pager [data-direction]{grid-row:2}}
    .medar-pg-link:focus-visible,.medar-pg-size-btn:focus-visible,.medar-pg-size-menu button:focus-visible{outline:2px solid #97510a;outline-offset:2px}
    .medar-pg-gap{padding:0 .1rem}
  </style>`);
};
