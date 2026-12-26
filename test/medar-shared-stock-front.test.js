'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {readFileSync}=require('node:fs');
const vm=require('node:vm');
const source=name=>readFileSync(require.resolve('../assets/'+name),'utf8');
const row=(over={})=>({id:'nuts-mix',name:'Sample',categoryId:'1',availableUnits:10,inStock:true,priceMinor:5000,salesUnit:'piece',...over});
const publicSnapshot=(over)=>({categories:[{id:'1',parentId:null,name:'Мед'}],products:[row(over)]});
function harness(replies,over,hostname='medar.example'){
  const window={},calls=[];
  const ctx=vm.createContext({window,JSON,URL,location:{hostname},AbortSignal,AbortController,setTimeout,clearTimeout,Date,
    sessionStorage:new Proxy({},{get(){throw Error('stock should stay out of sessionStorage')}}),
    localStorage:new Proxy({},{get(){throw Error('stock should stay out of localStorage')}}),
    async fetch(path,opts){
      calls.push([path,opts]);
      if(path==='/api/medar-prom-catalog')return Response.json(publicSnapshot(over));
      const response=replies.shift();
      if(response instanceof Promise)return response;
      if(typeof response==='number')return Response.json({error:'unavailable'},{status:response});
      if(response===undefined)throw Error('missing fixture');
      return Response.json({adjustments:response});
    }});
  vm.runInContext(source('shared-stock.js'),ctx);vm.runInContext(source('prom-catalog.js'),ctx);
  return {stock:window.MedarSharedStock,publicCatalog:window.MedarPublished,calls};
}
const qty=(availableUnits,x={})=>({productId:'nuts-mix',availableUnits,...x});
test('availability reflects original v1 pickup allocation and clamps to newer verified base stock',async()=>{
  const h=harness([[qty(4)],[qty(9)],[qty(0)]],{availableUnits:6});
  await h.publicCatalog.load();const [p]=h.publicCatalog.merge([]);
  assert.equal(h.publicCatalog.availabilityLabel(p),'В наявності (6 шт.)');
  await h.stock.load();assert.equal(h.publicCatalog.availabilityLabel(p),'В наявності (4 шт.)');
  await h.stock.load({force:true});assert.equal(h.publicCatalog.meta(p).availableUnits,6);
  await h.stock.load({force:true});assert.equal(h.publicCatalog.meta(p).inStock,false);
  assert.equal(h.publicCatalog.availabilityLabel(p),'Немає в наявності');
  assert.equal(p.variants[0].stock,0);
  assert.ok(h.calls.filter(([url])=>url.includes('pickup-stock')).every(([,opts])=>opts.credentials==='omit'&&!opts.method));
});
test('valid v2 allows a reservation to expire or cancel; response replaces snapshot, never subtracts twice',async()=>{
  const h=harness([[qty(8,{reservedUnits:1,issuedUnits:1})],[]]);
  await h.publicCatalog.load();const [p]=h.publicCatalog.merge([]);
  await h.stock.load();assert.equal(h.publicCatalog.meta(p).availableUnits,8);
  assert.equal(h.stock.get('nuts-mix').reservedUnits,1);
  await h.stock.load({force:true});assert.equal(h.publicCatalog.meta(p).availableUnits,10);
  assert.equal(h.stock.get('nuts-mix'),undefined);
});
test('invalid or unreachable overlay does not turn prior zero availability into a positive claim',async()=>{
  const h=harness([[qty(0)],503,[qty(12),qty(0)], [qty(1,{reservedUnits:-1,issuedUnits:0})]]);
  await h.stock.load();
  for(let i=0;i<3;i++){assert.equal(await h.stock.load({force:true}),false); assert.equal(h.stock.get('nuts-mix').availableUnits,0);}
});
test('mutation refresh queues one fresh GET behind pending snapshot; active view polling is bounded',async()=>{
  let resolve;
  const h=harness([new Promise(r=>{resolve=r}),[qty(7)]]);
  const first=h.stock.load(),ordinary=h.stock.load(),mutation=h.stock.load({force:true});
  assert.equal(first,ordinary);
  assert.equal(mutation,h.stock.load({force:true}));
  resolve(Response.json({adjustments:[qty(10)]}));
  await first; await mutation;
  assert.equal(h.stock.get('nuts-mix').availableUnits,7);
  assert.equal(await h.stock.load(),false);
  assert.equal(h.calls.length,2);
});
test('GitHub Pages/static host and legacy backend remain untouched',async()=>{
  const h=harness([],{},'aleksvo1.github.io');
  assert.equal(await h.stock.load({force:true}),false);assert.equal(h.calls.length,0);
  const legacy=harness([503]);await legacy.publicCatalog.load();const [p]=legacy.publicCatalog.merge([]);
  await legacy.stock.load();assert.equal(legacy.stock.verified(),false);
  assert.equal(legacy.publicCatalog.availabilityLabel(p),'В наявності (10 шт.)');
});

test('complete inventory refresh handles restock, sale and release on an open product',async()=>{
  const replies=[15,0,18].map(n=>Promise.resolve(Response.json({
    complete:true,adjustments:[qty(n,{reservedUnits:0,issuedUnits:0})]
  })));
  const h=harness(replies,{availableUnits:0,inStock:false});
  await h.publicCatalog.load();
  const [product]=h.publicCatalog.merge([]);
  for(const n of [15,0,18]){
    await h.stock.load({force:true});
    assert.equal(h.publicCatalog.meta(product).availableUnits,n);
    assert.equal(h.publicCatalog.meta(product).inStock,n>0);
  }
});
