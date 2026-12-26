'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const source=fs.readFileSync(require.resolve('../shared-data.js'),'utf8');
function state(x){
 const ctx={window:{},localStorage:{getItem:()=>x?JSON.stringify(x):null,setItem:()=>{throw Error('load must not write');}}};
 vm.runInNewContext(source,ctx);
 return JSON.parse(JSON.stringify(ctx.window.MedarStore.load()));
}
test('fresh or valid empty Medar catalogue no longer reseeds sample stock, carts or orders',()=>{
 const clean=state(null);
 for(const k of ['products','orders','cart','logs'])assert.deepEqual(clean[k],[]);
 assert.deepEqual(state({products:[],orders:[{id:'user-1'}]}).orders,[{id:'user-1'}]);
});
test('exact demo ID/SKU retires stale lines but preserves real products, orders and manually set SKU',()=>{
 const x=state({products:[{id:'nuts-mix',sku:'NUT-MIX'},{id:'wax-candle',sku:'REAL-WAX'},{id:'prod-new',sku:'P-1'}],
  cart:[{type:'prod',prodId:'nuts-mix'},{type:'prod',prodId:'prod-new'},{type:'box',comps:[{prodId:'nuts-mix'}]},{type:'box',comps:[{prodId:'wax-candle'}]}],
  boxSlots:[{prodId:'nuts-mix'},{prodId:'prod-new'},null],
  logs:[{id:'own-log'}],orders:[{id:'own-order',items:[{prodId:'nuts-mix'}]}]});
 assert.deepEqual(x.products.map(p=>p.id),['wax-candle','prod-new']);
 assert.deepEqual(x.boxSlots,[null,{prodId:'prod-new'},null]);
 assert.deepEqual(x.cart,[{type:'prod',prodId:'prod-new'},{type:'box',comps:[{prodId:'wax-candle'}]}]);
 assert.equal(x.orders[0].items[0].prodId,'nuts-mix');
 assert.equal(x.logs[0].id,'own-log');
});
test('DEFAULT_LOGO uses WebP, FREE_SHIPPING is 1000, and load() normalizes legacy PNG logo without writing',()=>{
 const ctx={window:{},localStorage:{getItem:()=>null,setItem:()=>{throw Error('load must not write');}}};
 vm.runInNewContext(source,ctx);
 assert.equal(ctx.window.MedarStore.DEFAULT_LOGO,'./assets/logo_medar.webp?v=honey3d2');
 assert.equal(ctx.window.MedarStore.FREE_SHIPPING,1000);
 const legacy=state({products:[],branding:{logoUrl:'./assets/logo_medar.png?v=honey3d1'}});
 assert.equal(legacy.branding.logoUrl,'./assets/logo_medar.webp?v=honey3d2');
 const customUrl='https://cdn.example.org/custom-logo.png';
 const custom=state({products:[],branding:{logoUrl:customUrl}});
 assert.equal(custom.branding.logoUrl,customUrl);
});
test('prepared storefront build retains sellable helpers, clean / links without #/, and valid script syntax',()=>{
 const os=require('node:os'),path=require('node:path'),{execFileSync}=require('node:child_process');
 const tmp=path.join(os.tmpdir(),'medar-build-check-'+process.pid+'.html');
 try{
  fs.copyFileSync(path.resolve(__dirname,'../index.html'),tmp);
  execFileSync(process.execPath,[path.resolve(__dirname,'../scripts/prepare-storefront-catalog.cjs'),tmp]);
  const built=fs.readFileSync(tmp,'utf8');
  assert.match(built,/function isProductSellable\(p\)/);
  assert.match(built,/function isCulinaryTasteProduct\(p\)/);
  assert.doesNotMatch(built,/href="#\//);
  for(const m of built.matchAll(/<script(?![^>]*src=)(?![^>]*application\/ld\+json)[^>]*>([\s\S]*?)<\/script>/gi)){
   assert.doesNotThrow(()=>new vm.Script(m[1]));
  }
 }finally{
  try{fs.unlinkSync(tmp);}catch{}
 }
});
