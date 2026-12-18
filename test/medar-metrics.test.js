'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs');
const metrics=require('../server/medar-metrics'),panel=require('../server/medar-admin-metrics-panel');
const valid={mode:'sandbox',day:'2026-12-18',orderCount:4,deliveryCount:1,pickupCount:1,cardCount:2,realRevenueMinor:null};
const read=o=>metrics({rpc:async name=>{assert.equal(name,'order_metrics_v1');return o;},send:(s,b)=>({s,b}),fail:(s,b)=>({s,b})});
test('only safe read-only aggregates projected, unknown revenue distinct from confirmed zero orders',async()=>{
  assert.deepEqual(await read({...valid,privateNote:'not returned'}),{s:200,b:valid});
  assert.equal((await read({...valid,orderCount:0,deliveryCount:0,pickupCount:0,cardCount:0})).s,200);
  for(const row of [null,{...valid,mode:'live'},{...valid,realRevenueMinor:100},{...valid,day:'today'},
    {...valid,pickupCount:-1},{...valid,orderCount:1},{...valid,cardCount:2.5},{...valid,orderCount:2**54}]){
    assert.equal((await read(row)).s,503);
  }
});
test('local and CRM HTML never render unverified sales totals, and no count is guessed',()=>{
  const html=fs.readFileSync(require.resolve('../.github/medar-private/panel.html'),'utf8');
  for(const enabled of [true,false]){
    const x=panel(html,enabled);
    assert.match(x,/id="kpi-rev"[^>]*>—</);assert.match(x,/id="kpi-ord"[^>]*>—</);
    assert.doesNotMatch(x,/Онлайн \+ Каса Одеса|НП • Укрпошта • Каса|kpi-(rev|ord)'\)\.textContent\s*=|M2 24L14/);
    assert.equal(x.includes('/admin-preview/crm-metrics.js'),enabled);
    assert.match(x,/kpi-low'\)\.textContent/);
  }
});
