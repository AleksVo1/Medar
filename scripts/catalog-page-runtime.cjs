// Inserted in the storefront's script scope by connect-catalog-pages.cjs.
// The catalog grid renders the current window, after existing filters and sorting.
function catalogPageSize(value) {
  return [10,20,30,40,50].includes(Number(value)) ? Number(value) : 20;
}
function readCatalogLocation(params) {
  const f=ui.filters, price=params.get('maxPrice'), max=published.maxPrice(store.products);
  f.q=params.get('q') || '';
  for (const key of ['cat','consistency','vol']) f[key]=params.get(key) || 'all';
  f.inStockOnly=params.get('inStock')==='1';
  const sort=params.get('sort');
  f.sort=catalogSortOptions().some(o=>o.val===sort) ? sort : 'popular';
  f.maxPrice=price!==null && /^\d{1,9}$/.test(price) ? (catalogPending? Number(price) : Math.min(Number(price),max)) : max;
  ui.catalogSize=catalogPageSize(params.get('size'));
  const n=Number(params.get('page'));
  ui.catalogPage=Number.isSafeInteger(n) && n>0 ? n : 1;
}
function catalogHref(page, size=ui.catalogSize) {
  const params=new URLSearchParams(), f=ui.filters;
  for (const key of ['cat','consistency','vol']) if(f[key]!=='all')params.set(key,f[key]);
  if(f.q)params.set('q',f.q);
  if(f.inStockOnly)params.set('inStock','1');
  if(f.sort!=='popular')params.set('sort',f.sort);
  if(f.maxPrice!==published.maxPrice(store.products))params.set('maxPrice',String(f.maxPrice));
  if(size!==20)params.set('size',String(size));
  if(page!==1)params.set('page',String(page));
  const route = '/catalog'+(params.size?'?'+params.toString():'');
  return typeof routeHref === 'function' ? routeHref(route) : '#'+route;
}
function writeCatalogLocation(mode) {
  const href=catalogHref(ui.catalogPage);
  const current = (typeof useHashRouting === 'function' && !useHashRouting())
    ? (location.pathname + location.search)
    : location.hash;
  if(href!==current)history[mode](history.state,'',href);
}
function catalogWindow(list,gifts=[]) {
  const pages=Math.max(1,Math.ceil((list.length+gifts.length)/ui.catalogSize)),page=Math.min(ui.catalogPage,pages);
  // A direct link must survive the empty pre-fetch catalog.
  if(!catalogPending && page!==ui.catalogPage) {
    ui.catalogPage=page;
    writeCatalogLocation('replaceState');
  }
  const start=(page-1)*ui.catalogSize;
  return {page,pages,gifts:gifts.slice(start,start+ui.catalogSize),items:list.slice(Math.max(0,start-gifts.length),Math.max(0,start+ui.catalogSize-gifts.length))};
}
function catalogPager({page,pages}) {
  if(pages<2)return '';
  function link(n,value,label,direction) {
    if(n<1||n>pages)return '<span class="medar-pg-link" role="link" aria-disabled="true" data-direction="'+direction+'">'+value+'</span>';
    if(!direction && n===page)return '<span class="medar-pg-link" aria-current="page">'+n+'</span>';
    return '<a class="medar-pg-link" href="'+escapeDeliveryText(catalogHref(n))+'" data-page="'+n+'"'+
      (label?' aria-label="'+label+'"':'')+(direction?' data-direction="'+direction+'"':'')+'>'+value+'</a>';
  }
  const numbers=[...new Set([1,page-1,page,page+1,pages])].filter(n=>n>=1&&n<=pages).sort((a,b)=>a-b);
  let prior=0;
  const body=numbers.map(n=>{
    const gap=prior&&n-prior>1?'<span class="medar-pg-gap" aria-hidden="true">…</span>':'';
    prior=n;return gap+link(n,n);
  }).join('');
  return link(page-1,'Попередня',null,'prev')+'<span class="medar-pg-numbers">'+body+'</span>'+link(page+1,'Наступна',null,'next');
}
function changeCatalogPage(event) {
  const a=event.target.closest('a[data-page]');
  if(!a||event.defaultPrevented||event.button!==0||event.metaKey||event.ctrlKey||event.shiftKey||event.altKey)return;
  event.preventDefault();
  ui.catalogPage=Number(a.dataset.page);
  writeCatalogLocation('pushState');
  renderCatalogGridOnly();
  const grid=document.getElementById('catalog-grid');
  grid.focus({preventScroll:true});
  grid.scrollIntoView({block:'start',behavior:'instant'});
}
function closeCatalogSizeMenu() {
  const btn=document.getElementById('catalog-page-size');
  const menu=document.getElementById('catalog-page-size-menu');
  if(btn)btn.setAttribute('aria-expanded','false');
  if(menu)menu.hidden=true;
}
function toggleCatalogSizeMenu(event) {
  event?.stopPropagation?.();
  const btn=document.getElementById('catalog-page-size');
  const menu=document.getElementById('catalog-page-size-menu');
  if(!btn||!menu)return;
  const open=menu.hidden;
  menu.hidden=!open;
  btn.setAttribute('aria-expanded',String(open));
}
function pickCatalogSize(value) {
  closeCatalogSizeMenu();
  changeCatalogSize(value);
  document.getElementById('catalog-page-size')?.focus();
}
function changeCatalogSize(value) {
  const control=document.getElementById('catalog-page-size');
  const interacting=document.activeElement===control;
  ui.catalogSize=catalogPageSize(value);
  ui.catalogPage=1;
  writeCatalogLocation('pushState');
  renderCatalogGridOnly();
  const label=document.getElementById('catalog-page-size-label');
  if(label)label.textContent=String(ui.catalogSize);
  document.querySelectorAll('#catalog-page-size-menu [data-size]').forEach(el=>{
    el.setAttribute('aria-selected',String(Number(el.dataset.size)===ui.catalogSize));
  });
  if(interacting)control?.scrollIntoView({block:'nearest',behavior:'instant'});
}
if(typeof window !== 'undefined' && typeof document !== 'undefined' && !window.__medarCatalogSizeBound){
  window.__medarCatalogSizeBound=true;
  document.addEventListener('click',e=>{if(!e.target.closest?.('.medar-pg-size-wrap'))closeCatalogSizeMenu();});
  document.addEventListener('keydown',e=>{
    if(!e.target.closest?.('.medar-pg-size-wrap'))return;
    const btn=document.getElementById('catalog-page-size'),menu=document.getElementById('catalog-page-size-menu');
    if(e.key==='Escape'){e.preventDefault();closeCatalogSizeMenu();btn?.focus();return;}
    if(!['ArrowDown','ArrowUp','Home','End'].includes(e.key))return;
    e.preventDefault();if(menu.hidden)toggleCatalogSizeMenu();
    const options=[...menu.querySelectorAll('[data-size]')];
    let i=options.indexOf(document.activeElement);
    i=e.key==='Home'?0:e.key==='End'?options.length-1:(i+(e.key==='ArrowDown'?1:-1)+options.length)%options.length;
    options[i]?.focus();
  });
}
// Refreshes can replace the active control while catalog/stock requests settle.
// Restore only the same control in the same container, never a different product.
function keepCatalogFocus() {
  const a=document.activeElement;
  const drawer=a?.closest('#mobile-filter-body');
  if(!drawer&&!a?.closest('#app-main'))return ()=>{};
  const scope=drawer?'mobile-filter-body':'app-main';
  const card=a.closest('.medar-product-card');
  const product=card?.querySelector('.medar-product-card__photo')?.getAttribute('href');
  const keys=['id','href','onclick','onchange','oninput','data-page','data-direction'];
  const signature=keys.map(k=>a.getAttribute(k));
  if(!signature.some(Boolean))return ()=>{};
  const start=a.matches('input[type="text"],textarea')?a.selectionStart:null,end=start!==null?a.selectionEnd:null;
  return ()=>{
    if(a.isConnected)return;
    const root=document.getElementById(scope);
    let next=null;
    for(const candidate of root?.querySelectorAll('button,a,input,select,textarea,[tabindex]')||[]) {
      if(candidate.tagName!==a.tagName||!keys.every((k,i)=>candidate.getAttribute(k)===signature[i])||
         !candidate.getClientRects().length)continue;
      if(product&&candidate.closest('.medar-product-card')?.querySelector('.medar-product-card__photo')?.getAttribute('href')!==product)continue;
      next=candidate;break;
    }
    if(!next&&card)next=document.getElementById('catalog-grid');
    if(next){next.focus({preventScroll:true});if(start!==null&&next.setSelectionRange)next.setSelectionRange(start,end);}
  };
}
