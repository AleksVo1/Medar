'use strict';
const assert=require('node:assert/strict');
const {test}=require('node:test');
const {readFileSync}=require('node:fs');
const {runInNewContext}=require('node:vm');
const {handlerFactory}=require('../api/medar-admin');
const owner='11111111-1111-4111-8111-111111111111',seller='22222222-2222-4222-8222-222222222222';
const id='o'.repeat(32),requestId='12345678-1234-4234-9234-123456789abc';
const ready={available:true,mode:'sandbox',pickupCrm:true,pickupAvailable:true,deliveryAvailable:true};
const storedReceipt={id,status:'unpaid',mode:'sandbox'};
const checkout=readFileSync(require.resolve('../checkout/card-checkout.js'),'utf8');
function client(replies,stored=new Map()){
  const calls=[],window={};
  runInNewContext(checkout,{window,document:{readyState:'loading',addEventListener(){}},URL,URLSearchParams,AbortSignal,
    sessionStorage:{getItem(k){return stored.get(k)},setItem(k,v){stored.set(k,v)},removeItem(k){stored.delete(k)}},
    fetch:async (url,init)=>{calls.push({url,init});const r=replies.shift();if(!r)throw Error('unexpected request');
      return Response.json(r.json??r,{status:r.http??200});}});
  return {api:window.MedarCardCheckout,calls,stored};
}
const lines=[{productId:'nuts-mix',variantIndex:0,quantity:1}],fulfillment={recipient:{name:'Synthetic Customer',phone:'+380501230000'}};
const start=(c,carrier='pickup')=>c.api.startCatalog(requestId,lines,carrier,fulfillment);
test('unchanged flag-off availability accepts legacy receipt, does not invent number',async()=>{
  const c=client([{available:true,mode:'sandbox'},storedReceipt]);
  assert.equal(await c.api.catalogAvailability(),true);assert.equal(c.api.pickupReady(),true);assert.equal(await start(c),id);
  assert.equal(c.api.pickupNumber(id),'');assert.equal(c.stored.size,0);
});
test('unavailable CRM blocks all carriers without legacy fallback',async()=>{
  const c=client([{...ready,pickupAvailable:false,deliveryAvailable:false},storedReceipt]);
  assert.equal(await c.api.catalogAvailability(),true);assert.equal(c.api.pickupReady(),false);
  await assert.rejects(start(c));assert.equal(c.calls.length,1);await assert.rejects(start(c,'novaposhta'));assert.equal(c.calls.length,1);
});
test('successful server order persists reference only, receipt survives reload',async()=>{
  const c=client([ready,{adjustments:[]},{...storedReceipt,orderNumber:'M-10001'},storedReceipt]);
  await c.api.catalogAvailability();assert.equal(await start(c),id);assert.equal(c.api.pickupNumber(id),'M-10001');
  assert.equal(await c.api.codStatus(id),'unpaid');
  assert.deepEqual(JSON.parse(c.stored.get('medar-pickup-receipt')),{id,number:'M-10001'});
  assert.equal(client([],c.stored).api.pickupNumber(id),'M-10001');assert.equal(c.api.pickupNumber('x'.repeat(32)),'');
  assert.equal(JSON.parse(c.calls[2].init.body).requestId,requestId);assert.equal(c.calls[2].init.credentials,'same-origin');
});
test('unverified responses never show a new CRM number, retry uses the same request id',async()=>{
  const c=client([ready,{adjustments:[]},{http:503,json:{error:'unavailable'}},storedReceipt,{...storedReceipt,mode:'live',orderNumber:'M-9'},{...storedReceipt,orderNumber:'M-88'}]);
  await c.api.catalogAvailability();for(let i=0;i<3;i++){await assert.rejects(start(c));assert.equal(c.api.pickupNumber(id),'');}
  assert.equal(await start(c),id);
  for(const call of c.calls.filter(x=>x.init.body))assert.equal(JSON.parse(call.init.body).requestId,requestId);
});
test('insufficient stock keeps the defined error and does not record a receipt',async()=>{
  const c=client([ready,{adjustments:[]},{http:409,json:{error:'insufficient_stock'}},{adjustments:[{productId:'nuts-mix',availableUnits:0}]}]);await c.api.catalogAvailability();
  await assert.rejects(start(c),/insufficient_stock/);assert.equal(c.api.pickupNumber(id),'');
});
test('pickup absolute remaining quantity counts repeated items once without mutating public stock',async()=>{
  const c=client([ready,{adjustments:[{productId:'nuts-mix',availableUnits:1}]},storedReceipt]);
  await c.api.catalogAvailability();await c.api.refreshPickupStock();assert.equal(c.api.pickupAdvice(lines),'ok');
  assert.equal(c.api.pickupAdvice([lines[0],lines[0]]),'low');
  await assert.rejects(c.api.startCatalog(requestId,[lines[0],lines[0]],'pickup',fulfillment),/insufficient_stock/);
  assert.equal(c.calls.filter(x=>x.init.body).length,0);
  // Delivery and pickup share the same inventory ledger.
  await assert.rejects(c.api.startCatalog(requestId,[lines[0],lines[0]],'novaposhta',fulfillment),/insufficient_stock/);
});
test('new attempt fails closed on stock API failure; recovering the exact prior ID is exempt',async()=>{
  const c=client([ready,{adjustments:[]},{http:503,json:{error:'unavailable'}}]);
  await c.api.catalogAvailability();await assert.rejects(start(c));
  const retry=client([ready,{adjustments:[{productId:'nuts-mix',availableUnits:0}]},{...storedReceipt,orderNumber:'M-7'}],c.stored);
  await retry.api.catalogAvailability();await retry.api.refreshPickupStock();assert.equal(retry.api.pickupAdvice(lines),'low');
  await assert.rejects(retry.api.startCatalog('different-request-id',lines,'pickup',fulfillment),/insufficient_stock/);
  assert.equal(await start(retry),id);assert.equal(retry.api.uncertainPickup(),'');
  const fail=client([ready,{http:503,json:{error:'unavailable'}}]);await fail.api.catalogAvailability();await assert.rejects(start(fail));assert.equal(fail.api.pickupAdvice(lines),'unavailable');assert.equal(fail.calls.filter(x=>x.init.body).length,0);
});
async function admin({flag,role,cookie=true}){
  const env={MEDAR_CRM_PICKUP_ENABLED:flag,SUPABASE_URL:'https://example.supabase.co',SUPABASE_PUBLISHABLE_KEY:'sb_publishable_fixture',MEDAR_OWNER_IDS:owner,MEDAR_SELLER_IDS:seller};
  const res={headers:{},setHeader(k,v){this.headers[k]=v},end(body=''){this.body=body}};
  await handlerFactory(env,async()=>Response.json({id:role,email_confirmed_at:'2026-12-18'}))(
    {method:'GET',headers:cookie?{cookie:'__Host-medar-session=fake.test.role'}:{}},res);
  return res;
}
test('both verified staff roles see optional shared queue with legacy table and no caching',async()=>{
  for(const role of [owner,seller]){const r=await admin({flag:'true',role});assert.equal(r.statusCode,200);
    for(const id of ['apanel-ord','crm-pickups','admin-ord-body','kpi-rev'])assert.equal(r.body.split('id="'+id+'"').length,2);
    assert.match(r.headers['Cache-Control'],/private, no-store/);assert.doesNotMatch(r.body,/Тестовий режим/);}
});
test('disabled, unauthenticated or unassigned users are not given CRM panel',async()=>{
  for(const cfg of [{flag:'false',role:owner},{flag:'true',cookie:false},{flag:'true',role:'unassigned'}]){
    const r=await admin(cfg);assert.doesNotMatch(r.body,/id="crm-pickups"|crm-orders\.js/);}
});

test('postal CRM remains available when pickup is disabled',async()=>{
 const c=client([{...ready,pickupAvailable:false},{adjustments:[]},{...storedReceipt,orderNumber:'M-9'}]);
 await c.api.catalogAvailability();assert.equal(c.api.carrierReady('pickup'),false);assert.equal(c.api.carrierReady('novaposhta'),true);
 assert.equal(await start(c,'novaposhta'),id);assert.equal(c.api.pickupNumber(id),'M-9');
});
