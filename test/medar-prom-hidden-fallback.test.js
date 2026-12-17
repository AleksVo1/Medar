'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const script=fs.readFileSync(require.resolve('../assets/prom-catalog.js'),'utf8');

function setup(result) {
  const ctx={window:{}, location:{hostname:'localhost'}, setTimeout, clearTimeout, AbortController, fetch:async()=>result};
  vm.runInNewContext(script,ctx);
  return ctx.window.MedarPublished;
}
const local=[
  {id:'prom-45',name:'Застарілий товар з Prom',variants:[{stock:7,price:18}]},
  {id:'nuts-mix',name:'Застаріла картка горіхів',variants:[{stock:4,price:8}]},
  {id:'prom-local',name:'Власний локальний товар',variants:[{stock:3,price:42}]}
];

test('canonical IDs cannot fall back to browser-local products before or after an unavailable/empty public response',async()=>{
  for (const response of [
    {ok:false},
    {ok:true,json:async()=>({products:[],categories:[]})}
  ]) {
    const store=setup(response);
    const before=JSON.stringify(local);
    assert.equal(store.merge(local).map(row=>row.id).join(),'prom-local');
    assert.equal(await store.load(),false);
    assert.equal(store.merge([...local]).map(row=>row.id).join(),'prom-local');
    assert.equal(JSON.stringify(local),before);
  }
});

test('only the server-provided visible canonical entry wins; a hidden row with a local copy still stays hidden',async()=>{
  const store=setup({ok:true,json:async()=>({
    categories:[{id:'4',name:'Горіхи',parentId:null}],
    products:[{id:'nuts-mix',sku:'NUT-MIX',name:'Актуальні горіхи',categoryId:'4',priceMinor:18000,salesUnit:'piece'}]
  })});
  assert.equal(await store.load(),true);
  const projected=store.merge(local);
  assert.equal(projected.map(row=>row.id).join(),'nuts-mix,prom-local');
  assert.equal(projected[0].name,'Актуальні горіхи');
  assert.equal(projected[0].variants[0].stock,0);
  assert.equal(local[1].variants[0].stock,4);
  assert.equal(projected[1].variants[0].stock,3);
});

test('catalog refresh atomically replaces visible products, deduplicates requests and keeps stock private',async()=>{
 const cat={id:'4',name:'Горіхи',parentId:null};
 const first={id:'nuts-mix',sku:'NUT-MIX',name:'Горіхи',categoryId:'4',priceMinor:48000,salesUnit:'piece',inStock:false};
 let result={products:[first],categories:[cat]},requests=0;
 const ctx={window:{MedarStore:{CATEGORIES:[]}},location:{hostname:'localhost'},setTimeout,clearTimeout,AbortController,
  fetch:async()=>{requests++;return result===null?{ok:false}:{ok:true,json:async()=>result};}};
 vm.runInNewContext(script,ctx);
 const api=ctx.window.MedarPublished;
 const [a,b]=await Promise.all([api.load(),api.load()]);
 assert(a&&b);assert.equal(requests,1);
 assert.equal(api.meta(api.merge(local)[0]).inStock,false);
 result={products:[{...first,priceMinor:49900,inStock:true,stockQuantityMilli:123000,costMinor:39999}],categories:[cat]};
 assert.equal(await api.load(),true);
 const p=api.merge(local)[0];
 assert.equal(p.variants[0].price,499);
 assert.equal(p.variants[0].stock,0);
 assert.equal(api.meta(p).inStock,true);
 assert(!JSON.stringify(p).includes('39999'));assert(!Object.hasOwn(api.meta(p),'stockQuantityMilli'));
 assert.equal(await api.load(),false);assert.equal(api.categories([{cat:'4'}]).filter(c=>c.id==='4').length,1);
 result=null;assert.equal(await api.load(),false);assert.equal(api.has('nuts-mix'),true);
 result={products:[],categories:[cat]};assert.equal(await api.load(),true);
 assert.equal(api.has('nuts-mix'),false);assert.equal(api.merge(local).map(p=>p.id).join(),'prom-local');
});
