'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const retired='Перевірена пасіка-партнер';
const read=p=>fs.readFileSync(require.resolve(p),'utf8');
const source=read('../shared-data.js');

test('legacy origin: read cleanly, preserve facts and unrelated data, persist on normal save',()=>{
  const products=[
    {id:'p1',origin:'Одещина • '+retired,desc:retired,stock:8},
    {id:'p2',origin:'Одещина / Карпати • '+retired},
    {id:'p3',origin:retired},
    {id:'p4',origin:'Закарпаття • інша бджолина ферма'},
    {id:'p5',origin:'Партія: '+retired+' (2020)'},
    {id:'p6'},
    {id:'p7',origin:null},
  ];
  let persisted=JSON.stringify({products,orders:[{id:'kept',note:retired}]});
  let writes=0;
  const ctx={window:{},localStorage:{getItem:()=>persisted,setItem:(k,v)=>{persisted=v;writes++;}}};
  vm.runInNewContext(source,ctx);
  const {load,save}=ctx.window.MedarStore;
  const expected=products.map((p,i)=>i<3?{...p,origin:['Одещина','Одещина / Карпати',''][i]}:p);
  assert.deepEqual(JSON.parse(JSON.stringify(load().products)),expected);
  assert.equal(writes,0);
  const detached=JSON.parse(persisted); // A stale form might still call save().
  save(detached);
  assert.deepEqual(JSON.parse(persisted).products,expected);
  assert.deepEqual(JSON.parse(persisted).orders,detached.orders);
  assert.deepEqual(detached.products,products);
  save(load());
  assert.deepEqual(JSON.parse(persisted).products,expected);
});

test('new admin drafts and offline copy no longer introduce a partner origin; runtime panel still assembles',()=>{
  const source=read('../.github/medar-private/panel.html');
  assert.ok(!source.includes(retired));
  const processed=require('../server/medar-ai-panel')(source);
  assert.ok(!processed.includes(retired));
  const fn=processed.match(/function buildAdminProduct\([\s\S]*?(?=\n    function createProduct\()/)[0];
  const prod=vm.runInNewContext(fn+"\nbuildAdminProduct({id:'new',cat:'honey'})",{catMap:{},GOOGLE_RESTRICTED_CATS:new Set()});
  assert.equal(prod.origin,'');
});
