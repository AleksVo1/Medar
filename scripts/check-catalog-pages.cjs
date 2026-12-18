// Deterministic offline paging/URL contract. No customers, services or DB.
'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm'),path=require('node:path');
function setup(query='') {
  const s={URLSearchParams,ui:{filters:{}},store:{products:[]},published:{maxPrice:()=>1000},catalogPending:false,
    catalogSortOptions:()=>['popular','price_asc','price_desc','rating'].map(val=>({val})),
    escapeDeliveryText:x=>x.replaceAll('&','&amp;'),location:{hash:'#/catalog'+(query?'?'+query:'')},calls:[]};
  s.history={state:null,replaceState:(_,__,href)=>{s.location.hash=href;s.calls.push(['replace',href]);},pushState:(_,__,href)=>{s.location.hash=href;s.calls.push(['push',href]);}};
  vm.runInNewContext(fs.readFileSync(path.join(__dirname,'catalog-page-runtime.cjs'),'utf8'),s);
  s.readCatalogLocation(new URLSearchParams(query));
  return s;
}
const rows=Array.from({length:296},(_,i)=>i+1);
test('all sizes cover each record exactly once and render only the selected slice',()=>{
  for(const size of [10,20,30,40,50]){
    const s=setup('size='+size),visited=[];
    for(let p=1; p<=Math.ceil(rows.length/size); p++){
      s.ui.catalogPage=p;const win=s.catalogWindow(rows);
      assert.ok(win.items.length<=size);visited.push(...win.items);
    }
    assert.deepEqual(visited,rows);
  }
});
test('20 by default; invalid inputs cannot render unlimited rows',()=>{
  for(const q of ['', 'size=0&page=bad','size=501&page=-1','size=Infinity&page=Infinity','size=300&page=0']){
    const s=setup(q);assert.equal(s.ui.catalogSize,20);assert.equal(s.ui.catalogPage,1);assert.equal(s.catalogWindow(rows).items.length,20);
  }
});
test('deep link waits for data and clamps only after receiving a result',()=>{
  const s=setup('page=15');s.catalogPending=true;
  assert.equal(s.catalogWindow([]).items.length,0);assert.equal(s.ui.catalogPage,15);assert.equal(s.calls.length,0);
  s.catalogPending=false;assert.deepEqual(s.catalogWindow(rows).items,rows.slice(280));
  s.catalogWindow(rows.slice(0,25));assert.equal(s.ui.catalogPage,2);assert.deepEqual(s.calls,[['replace','#/catalog?page=2']]);
  s.catalogWindow([]);assert.equal(s.ui.catalogPage,1);assert.equal(s.catalogPager(s.catalogWindow([])),'');
});
test('filter, text, sort, size and page round-trip across history/reload without interpreting text as markup',()=>{
  const s=setup('cat=2&consistency=cream&vol=100&q='+encodeURIComponent('<x> + "мед"')+'&inStock=1&sort=price_desc&maxPrice=600&size=30&page=2');
  const url=s.catalogHref(3);const restored=setup(url.split('?')[1]);
  assert.equal(restored.ui.catalogPage,3);assert.equal(restored.ui.catalogSize,30);
  assert.deepEqual(restored.ui.filters,s.ui.filters);
  assert.ok(!url.includes('"')&&!url.includes('<'));
});
test('pager remains bounded on large lists and exposes names and selection',()=>{
  const s=setup('page=155'),text=s.catalogPager({page:155,pages:601});
  assert.equal((text.match(/data-page=/g)||[]).length,6);
  assert.match(text,/aria-current="page">155/);assert.match(text,/>Попередня</);assert.match(text,/>Наступна</);
  assert.match(s.catalogPager({page:1,pages:15}),/aria-disabled="true" data-direction="prev"/);
  assert.match(s.catalogPager({page:15,pages:15}),/aria-disabled="true" data-direction="next"/);
});
