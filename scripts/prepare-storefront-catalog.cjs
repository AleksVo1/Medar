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
const unavailable = '<section class="max-w-[760px] mx-auto px-4 sm:px-6 py-16 text-center"><div class="bento-surface rounded-[32px] p-8 space-y-4"><h1 class="section-title text-3xl font-extrabold">Товар недоступний</h1><a href="#/catalog" class="btn-ink inline-block px-6 py-3 rounded-full text-sm font-bold">До каталогу</a></div></section>';
swap('const prod = foundProduct || store.products[0];','const prod = foundProduct?.ch?.site ? foundProduct : null;');
swap("if (foundProduct && /^[0-9]{1,3}$/.test(variant||'') && prod.variants[Number(variant)]) {",
  "if (prod && /^[0-9]{1,3}$/.test(variant||'') && prod.variants[Number(variant)]) {");
swap('main.innerHTML = viewProduct(prod);','main.innerHTML = prod ? viewProduct(prod) : '+JSON.stringify(unavailable)+';');
swap("        if (ui.prodDetailTab === 'reviews') {","        if (prod && ui.prodDetailTab === 'reviews') {");
swap('const isNoindex = noindexPaths.includes(path);',"const isNoindex = noindexPaths.includes(path) || (path.startsWith('/product/') && !prod);");
swap('    function viewHome() {\n      const bestsellers = getHomeBestsellers();',
  '    function viewHome() {\n      if (!store.products.some(p=>p.ch?.site)) return '+JSON.stringify(
    '<section class="max-w-[1320px] mx-auto px-4 sm:px-6 py-14"><div class="bento-surface rounded-[32px] p-8 sm:p-12 space-y-4"><h1 class="section-title text-3xl font-extrabold">Медова крамничка «Медар»</h1><p class="text-sm text-[#52525B]">У каталозі поки немає товарів.</p><a class="btn-ink inline-block px-6 py-3 rounded-full text-sm font-bold" href="#/catalog">До каталогу</a></div></section>'
  )+';\n      const bestsellers = getHomeBestsellers();');
swap('      const img = document.getElementById(\'hero-bg-img\');\n      if (!img) return;', 
     "      const img = document.getElementById('hero-bg-img');\n      if (!img) return;\n      const spot=document.getElementById('hero-spot-link')?.parentElement?.parentElement;\n      if (spot) spot.hidden=!s||!getP(s.prodId)?.ch?.site;\n      if(!s||!getP(s.prodId)?.ch?.site)return;");
swap("    function emptyCatalogHtml() {\n      return `<div",
  '    function emptyCatalogHtml() {\n      if (!store.products.some(p=>p.ch?.site)) return '+JSON.stringify(
    '<div class="sm:col-span-2 xl:col-span-3 bento-surface rounded-[28px] p-8 text-center"><p class="text-base font-extrabold">У каталозі поки немає товарів.</p></div>'
  )+';\n      return `<div');
fs.writeFileSync(target,html);
