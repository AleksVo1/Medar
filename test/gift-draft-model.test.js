'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const m=require('../admin-preview/gift-draft-model');
const requestId='ff8d8e5e-9879-444f-afe9-32bed879552b',id='08e21511-48bc-4eb6-94a5-0f832cbbf88a';
const unit={productId:'prom-124',salesUnit:'100g',quantity:2};
const x={requestId,name:' local fixture ',components:[unit]};
const summary={id,name:'Fixture',capacity:0,sequence:4,revision:1,updatedAt:'2026-12-19T08:00:00.000Z'};
const product={productId:'prom-124',name:'Fixture',availableUnits:0,salesUnit:'100g'};
test('active owner or seller are distinct even when server write hint is true',()=>{
 const raw={enabled:true,available:true,scope:'x'.repeat(43),canWrite:true};
 assert.equal(m.parseStatus(raw,'owner').canWrite,true);
 assert.equal(m.parseStatus(raw,'seller').canWrite,false);
 assert.equal(m.parseStatus(raw,'guest'),null);
 for(const y of [{enabled:false},{available:false},{scope:'foo'},{canWrite:'true'}])assert.equal(m.parseStatus({...raw,...y},'owner'),null);
});
test('ordered SKU projection drops noncontract fields and distinguishes known zero from null',()=>{
 const a={...product,privateCost:99},b={...product,productId:'prom-200',availableUnits:null};
 assert.deepEqual(m.parseSkus({items:[a,b],nextBefore:null}).items,[product,b]);
 const full=Array.from({length:50},(_,i)=>({...product,productId:'prom-'+(100+i)}));
 assert.equal(m.parseSkus({items:full,nextBefore:'prom-149'}).nextBefore,'prom-149');
 assert.equal(m.parseSkus({items:[a,b],nextBefore:'prom-300'}),null);
 assert.equal(m.parseSkus({items:[b,a],nextBefore:null}),null);
 assert.equal(m.parseSkus({items:[a],nextBefore:null},a.productId),null);
 assert.equal(m.parseSkus({items:[{...a,availableUnits:-1}],nextBefore:null}),null);
 assert.equal(m.parseSkus({items:[],nextBefore:a.productId}),null);
});
test('recipe list cursor is strict and next null never implies available capacity',()=>{
 const b={...summary,id:requestId,sequence:3,capacity:null};
 assert.deepEqual(m.parseRecipes({recipes:[summary,b],nextBefore:null}).recipes,[summary,b]);
 const full=Array.from({length:25},(_,i)=>({...summary,sequence:25-i,id:'00000000-0000-0000-0000-'+String(i).padStart(12,'0')}));
 assert.equal(m.parseRecipes({recipes:full,nextBefore:1}).nextBefore,1);
 assert.equal(m.parseRecipes({recipes:[b,summary],nextBefore:null}),null);
 assert.equal(m.parseRecipes({recipes:[summary,b],nextBefore:2}),null);
 assert.equal(m.parseRecipes({recipes:[summary],nextBefore:null},4),null);
 assert.equal(m.parseRecipes({recipes:[summary,{...summary,sequence:3}],nextBefore:null}),null);
});
test('retained stale component preserves exact identifier and quantity',()=>{
 const c={...product,availableUnits:null,quantity:2,privateCost:3};
 const raw={recipe:{...summary,capacity:null,components:[c]}};
 assert.deepEqual(m.parseRecipe(raw,id).components,[{...product,availableUnits:null,quantity:2}]);
 assert.equal(m.parseRecipe(raw,requestId),null);
 assert.equal(m.parseRecipe({recipe:{...summary,components:[c,c]}},id),null);
 assert.equal(m.parseRecipe({recipe:{...summary,components:[c]}},id),null);
 const blocked={...c,productId:'prom-200',availableUnits:1};
 assert.equal(m.parseRecipe({recipe:{...summary,components:[c,blocked]}},id).capacity,0);
});
test('draft payload is immutable, projects only identifier/quantity and keeps explicit untouched stale component',()=>{
 const body=m.draftBody({...x,components:[{...unit,existing:true,ignored:999},{...unit,productId:'nuts-mix',salesUnit:'piece',quantity:1}],id,revision:2});
 assert.deepEqual(body,{requestId,name:'local fixture',components:[{productId:'nuts-mix',salesUnit:'piece',quantity:1},unit],id,revision:2});
 assert.throws(()=>{body.components[0].quantity=99;});
 assert.throws(()=>{body.components.push(unit);});
 assert.deepEqual(m.draftBody({...x,components:[{...unit,availableUnits:null}]}).components,[unit]);
});
test('never infer a variant or silently coerce a bad stock amount',()=>{
 for(const c of [{...unit,productId:'old-row'},{...unit,salesUnit:'pack'},{...unit,quantity:0},{...unit,quantity:1.5},{...unit,quantity:100},{...unit,quantity:'2'}])assert.equal(m.draftBody({...x,components:[c]}),null);
 for(const v of [{id},{revision:2},{id,revision:0},{requestId:'08e21511-48bc-1eb6-94a5-0f832cbbf88a'},{name:'a'},{name:'no\ncontrol'},{components:[unit,unit]},{components:[]}])assert.equal(m.draftBody({...x,...v}),null);
});
test('only corresponding ack/replay and exact revision can clear active attempt',()=>{
 const b=m.draftBody(x);
 assert.deepEqual(m.decideSave(201,{created:true,id,revision:1},b),{state:'saved',id,revision:1});
 assert.deepEqual(m.decideSave(200,{created:false,id,revision:1},b),{state:'saved',id,revision:1});
 assert.deepEqual(m.decideSave(200,{created:true,id,revision:1},b),{state:'retry_same'});
 assert.deepEqual(m.decideSave(503,{},b),{state:'retry_same'});
 assert.deepEqual(m.decideSave(0,null,b),{state:'retry_same'});
 assert.deepEqual(m.decideSave(409,{error:'staff_changed'},b),{state:'staff_changed'});
 assert.deepEqual(m.decideSave(409,{error:'conflict'},b),{state:'conflict'});
 assert.deepEqual(m.decideSave(422,{error:'unsupported_item'},b),{state:'edit'});
 assert.deepEqual(m.decideSave(403,{},b),{state:'access_denied'});
 const edit=m.draftBody({...x,id,revision:2});
 assert.deepEqual(m.decideSave(201,{created:true,id,revision:2},edit),{state:'retry_same'});
 assert.deepEqual(m.decideSave(201,{created:true,id:requestId,revision:3},edit),{state:'retry_same'});
 assert.deepEqual(m.decideSave(201,{created:true,id,revision:3},edit),{state:'saved',id,revision:3});
});
