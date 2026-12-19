'use strict';
// No storefront copy is activated without explicit approval of its exact text.
const approved=Object.freeze({});
module.exports=function connectRestock(swap){
  const viewport='  <meta name="viewport" content="width=device-width, initial-scale=1.0" />';
  const json=JSON.stringify(approved).replace(/</g,'\\u003c');
  swap(viewport,viewport+'\n  <script>('+require('./restock-bootstrap.cjs').toString()+')('+json+');</script>\n  <link rel="stylesheet" href="./assets/restock-email.css" />');
  const old="    function renderRoute() {";
  swap(old,`    function restockSkuFor(p,vi) {
      if(!p?.ch?.site||!published.has(p.id)||!(/^(nuts-mix|prom-[0-9]{1,24})$/.test(p.id))||vi!==0||p.variants?.length!==1)return null;
      const live=published.meta(p);
      return live?.availableUnits===0&&live.inStock===false?p.id:null;
    }
${old}`);
  const seo="const isNoindex = noindexPaths.includes(path) || (path.startsWith('/product/') && !prod);";
  swap(seo,seo.slice(0,-1)+' || window.MedarRestockUi?.isPath(path);');
  const main="      const main = document.getElementById('app-main');\n      let activeProduct = null;";
  swap(main,`      const main = document.getElementById('app-main');
      const restock=window.MedarRestockUi;
      const prior=path.startsWith('/product/')&&samePage?main.querySelector('#medar-pdp-restock'):null;
      const priorFocus=prior?.contains(document.activeElement)?document.activeElement:null;
      if(!path.startsWith('/product/')||!samePage)restock?.leavePdp();
      let activeProduct = null;`);
  const route="      } else if (path.startsWith('/product/')) {\n        const pid = path.replace('/product/', '');";
  swap(route,`      } else if (restock?.isPath(path)) {
        let host=main.querySelector('#medar-restock-link');
        if(!host){
          main.innerHTML='<section class="max-w-[760px] mx-auto px-4 sm:px-6 py-16"><div id="medar-restock-link" class="medar-restock-slot bento-surface rounded-[32px] p-8"></div></section>';
          host=main.querySelector('#medar-restock-link');
        }
        restock.link(host);
${route}`);
  const rail="        initInfiniteRail('related-products-grid');";
  swap(rail,`        restock?.pdp(main.querySelector('#medar-pdp-restock'),restockSkuFor(prod,prod?(ui.selVar[prod.id]??0):null),prior,priorFocus);
${rail}`);
};
