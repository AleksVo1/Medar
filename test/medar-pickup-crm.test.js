'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const {handlerFactory}=require('../api/medar-cod');
const owner='10000000-1111-4111-8111-100000000001',seller='20000000-2222-4222-8222-200000000002';
const site='https://medarstore.vercel.app',db='https://fixture.supabase.co';
const reqid='66666666-1111-4333-8111-444444444444';
const item={productId:'fixture',variantIndex:0,quantity:1};
const fulfillment={name:'Тестова Особа',phone:'0500000000',delivery:{}},body={requestId:reqid,carrier:'pickup',items:[item],fulfillment};
const order={id:reqid,number:'M-1',sequence:1,createdAt:'2026-01-01T00:00:00Z',state:'new',paymentState:'unpaid',mode:'sandbox',revision:1,recipient:{name:fulfillment.name,phone:'+380500000000'},
 subtotalMinor:500,discountMinor:0,totalMinor:500,lines:[{name:'Fixture',productId:'fixture',quantity:1,unitPriceMinor:500,salesUnit:'piece',cost_minor:123}],events:[{type:'created',at:'2026-01-01T00:00:00Z',staff_id:seller}],receipt_hash:'private'};
const cookie={cookie:'__Host-medar-session=signed.synthetic.test'};
function fixture(settings={},mock={}){
 const env={VERCEL_ENV:'production',MEDAR_DB_SECRET_KEY:'sb_secret_fixture',SUPABASE_PUBLISHABLE_KEY:'sb_publishable_fixture',SUPABASE_URL:db,MEDAR_OWNER_IDS:owner,MEDAR_SELLER_IDS:seller,MEDAR_CRM_PICKUP_ENABLED:'true',...settings};
 const values={catalog_ready_v2:true,pickup_ready_v2:true,delivery_ready_v1:true,delivery_create_v1:{created:true,status:'unpaid',orderNumber:'M-3'},pickup_create_v1:{created:true,status:'unpaid',orderNumber:'M-1',leak:fulfillment},status:'unpaid',order_v2:{created:true,status:'unpaid'},order_v3:{created:true,status:'unpaid'},pickup_list_v1:{orders:[order],nextBefore:null},pickup_stock_v1:{adjustments:[{productId:'fixture',availableUnits:0,private:123}]},pickup_transition_v1:{order:{...order,state:'ready',revision:2}},pickup_payment_review_v1:{cases:[]},'auth/v1/user':{id:seller,email_confirmed_at:'2026-01-01'},...mock};
 const calls=[];
 const handler=handlerFactory(env,async(url,options)=>{
   const key=url===db+'/auth/v1/user'?'auth/v1/user':url.replace(db+'/rest/v1/rpc/medar_cod_','');
   calls.push({key,args:options.body&&JSON.parse(options.body)});
   const v=values[key]; return v===undefined?new Response(null,{status:404}):Response.json(v);
 });
 const hit=async(action,data,headers={})=>{const res={headers:{},setHeader(k,v){this.headers[k]=v;},end(s){this.body=JSON.parse(s);}};await handler({url:'/api/medar-cod?action='+action,method:data?'POST':'GET',body:data,headers:{origin:site,'content-type':'application/json',...headers}},res);assert.equal(res.headers['Cache-Control'],'private, no-store');return res;};
 return {hit,calls,values};
}
test('opt-in requires both migrations and a ready pickup; default checkout stays legacy',async()=>{
 const off=fixture({MEDAR_CRM_PICKUP_ENABLED:undefined});assert.equal((await off.hit('catalog-start',body)).statusCode,201);assert.deepEqual(off.calls.map(x=>x.key),['order_v2']);
 const partial=fixture({}, {pickup_ready_v2:undefined});assert.deepEqual((await partial.hit('catalog-availability')).body,{available:true,mode:'sandbox',pickupCrm:true,pickupAvailable:false,deliveryAvailable:true});assert.equal((await partial.hit('catalog-start',body)).statusCode,503);assert.ok(!partial.calls.some(x=>x.key==='order_v2'||x.key==='pickup_create_v1'));
 const paused=fixture({MEDAR_CRM_PICKUP_DISABLED:'true'});assert.equal((await paused.hit('catalog-start',body)).statusCode,503);assert.equal(paused.calls.length,0);
});
test('pickup encodes stable retries, public DTO exposes no contact, private UUID or cost',async()=>{
 const f=fixture();const first=await f.hit('catalog-start',body),id=first.body.id;assert.equal(first.statusCode,201);
 assert.deepEqual(first.body,{id,status:'unpaid',mode:'sandbox',orderNumber:'M-1'});
 const initial=f.calls.find(x=>x.key==='pickup_create_v1').args;
 f.values.pickup_create_v1.created=false;
 const replay=await f.hit('catalog-start',{...body,items:[{quantity:1,variantIndex:0,productId:'fixture'}]});
 assert.deepEqual(replay.body,first.body);assert.equal(replay.statusCode,200);assert.equal(f.calls.at(-1).args.p_request_hash,initial.p_request_hash);
 assert.equal(initial.p_phone,'+380500000000');assert.deepEqual((await f.hit('status&id='+id)).body,{status:'unpaid',mode:'sandbox'});
 assert.deepEqual((await f.hit('pickup-stock')).body,{adjustments:[{productId:'fixture',availableUnits:0}]});
});
test('owner and seller list only approved fields; anonymous and unlisted staff cannot query',async()=>{
 for(const id of [seller,owner]){
  const f=fixture({}, {'auth/v1/user':{id,email_confirmed_at:'2026-01-01'}});const out=await f.hit('orders&before=5',null,cookie);
  assert.equal(out.statusCode,200);assert.equal(f.calls.at(-1).args.p_before,5);
  assert.doesNotMatch(JSON.stringify(out.body),/cost_minor|staff_id|receipt_hash/);
 }
 for(const id of [null,reqid]){
  const f=fixture({}, {'auth/v1/user':{id,email_confirmed_at:'2026-01-01'}});
  assert.equal((await f.hit('orders',null,id?cookie:{})).statusCode,id?403:401);assert.ok(!f.calls.some(x=>x.key==='pickup_list_v1'));
 }
});
test('staff writes require same origin + exact action; request cannot impersonate actor',async()=>{
 const f=fixture(), change={id:reqid,revision:1,action:'ready'};
 assert.equal((await f.hit('order-transition',change,{...cookie,origin:'https://other.invalid'})).statusCode,403);
 assert.equal((await f.hit('order-transition',{...change,p_staff:owner},cookie)).statusCode,400);
 assert.equal((await f.hit('order-transition',change,cookie)).statusCode,200);
 assert.deepEqual(f.calls.at(-1).args,{p_id:reqid,p_revision:1,p_action:'ready',p_staff:seller});
 f.values.pickup_transition_v1={error:'conflict'};assert.equal((await f.hit('order-transition',change,cookie)).statusCode,409);
 assert.equal((await f.hit('payment-review')).statusCode,401);assert.deepEqual((await f.hit('payment-review',null,cookie)).body,{cases:[]});
});
test('delivery catalog persists recipient and address in CRM; legacy endpoint remains compatible',async()=>{
 const f=fixture(),data={...body,carrier:'ukrposhta',fulfillment:{...fulfillment,delivery:{city:'Одеса',cityRef:'123',tariff:'standard',point:'Відділення',postcode:'65123'}}};
 assert.equal((await f.hit('catalog-start',data)).statusCode,201);assert.equal(f.calls.at(-1).key,'delivery_create_v1');
 assert.deepEqual(f.calls.at(-1).args.p_delivery,data.fulfillment.delivery);
 assert.equal(f.calls.at(-1).args.p_phone,'+380500000000');
 assert.equal((await f.hit('start',data)).statusCode,201);assert.equal(f.calls.at(-1).key,'order_v2');
});

const draftEnabled={MEDAR_CRM_DRAFTS_ENABLED:'true'};
const clientId='77777777-1111-4333-8111-444444444444';
const reserve={requestId:reqid,clientId,items:[item]};
const windowData={expiresAt:'2026-01-01T00:15:00Z',serverNow:'2026-01-01T00:00:00Z',state:'held'};
const draftMocks={draft_ready_v1:true,draft_reserve_v1:{...windowData,created:true},draft_status_v1:windowData,
 draft_release_v1:{...windowData,state:'released'},pickup_create_v2:{created:true,status:'unpaid',orderNumber:'M-2'},
 pickup_stock_v2:{adjustments:[{productId:'fixture',availableUnits:0,reservedUnits:1,issuedUnits:0,private:123}]}};
test('draft endpoints expose immutable timing and a capability, never raw identifiers',async()=>{
 const f=fixture(draftEnabled,draftMocks), first=await f.hit('draft-reserve',reserve);
 assert.equal(first.statusCode,201);
 const {id}=first.body;
 assert.match(id,/^[A-Za-z0-9_-]{43}$/);assert.deepEqual(first.body,{id,expiresAt:windowData.expiresAt,serverNow:windowData.serverNow});
 assert.doesNotMatch(JSON.stringify(f.calls),new RegExp(reqid+'|'+clientId));
 assert.deepEqual((await f.hit('draft-status&id='+id)).body,windowData);
 assert.equal(f.calls.at(-1).args.p_hash,f.calls[0].args.p_hash);
 f.values.draft_reserve_v1={...windowData,serverNow:'2026-01-01T00:12:00Z',created:false};
 const replay=await f.hit('draft-reserve',reserve);
 assert.equal(replay.statusCode,200);assert.equal(replay.body.expiresAt,first.body.expiresAt);assert.equal(replay.body.id,first.body.id);
 assert.equal((await f.hit('draft-release',{id})).body.state,'released');
});
test('draft endpoints reject cross-origin and invalid inventory without contacting the database',async()=>{
 const f=fixture(draftEnabled,draftMocks);
 assert.equal((await f.hit('draft-reserve',reserve,{origin:'https://other.invalid'})).statusCode,403);
 for(const value of [{...reserve,clientId:'x'},{...reserve,items:[{...item,variantIndex:1}]},{...reserve,items:[item,item]},{...reserve,phone:'+380000000000'}])
  assert.equal((await f.hit('draft-reserve',value)).statusCode,400);
 assert.equal((await f.hit('draft-status&id=bad')).statusCode,404);
 assert.equal(f.calls.length,0);
});
test('active draft requirement never falls back to a legacy order or a fake stock count',async()=>{
 const f=fixture(draftEnabled,draftMocks);
 assert.equal((await f.hit('catalog-start',body)).statusCode,409);assert.equal(f.calls.length,0);
 const {id}= (await f.hit('draft-reserve',reserve)).body;
 assert.equal((await f.hit('catalog-start',{...body,draftId:id})).statusCode,201);
 assert.equal(f.calls.at(-1).key,'pickup_create_v2');assert.equal(f.calls.at(-1).args.p_draft_hash,f.calls[0].args.p_hash);
 f.values.pickup_create_v2={error:'conflict'};
 assert.equal((await f.hit('catalog-start',{...body,draftId:id})).statusCode,409);
 assert.ok(!f.calls.some(c=>c.key==='pickup_create_v1'));
 assert.equal((await f.hit('catalog-availability')).body.draftAvailable,true);
 f.values.draft_ready_v1=undefined;
 assert.equal((await f.hit('catalog-availability')).body.draftAvailable,false);
 assert.equal((await f.hit('pickup-stock')).statusCode,503);
});
test('rich stock projection is also available before enabling drafts; old schema stays compatible',async()=>{
 const f=fixture({},draftMocks);
 assert.deepEqual((await f.hit('pickup-stock')).body,{adjustments:[{productId:'fixture',availableUnits:0,reservedUnits:1,issuedUnits:0}]});
 const old=fixture();
 assert.deepEqual((await old.hit('pickup-stock')).body,{adjustments:[{productId:'fixture',availableUnits:0}]});
 assert.equal((await old.hit('draft-reserve',reserve)).statusCode,503);
});

test('catalog card feed: staff roles see read-only snapshots, no provider or bearer fields',async()=>{
 const o={id:'2'.repeat(32),mode:'sandbox',createdAt:'2026-12-18T17:30:00+00:00',carrier:'ukrposhta',state:'paid',reviewRequired:true,totalMinor:500,lines:[{name:'Мед',quantity:1,unitPriceMinor:500}]};
 const raw={orders:[{...o,token_hash:'hidden',recipient:fulfillment,reference:'hidden',lines:[{...o.lines[0],cost:10}]}],nextBefore:null};
 for(const uid of [owner,seller]) {
  const f=fixture({},{card_orders_v1:raw,'auth/v1/user':{id:uid,email_confirmed_at:'2026-01-01'}});
  const r=await f.hit('card-orders&before='+'a'.repeat(32),null,cookie);
  assert.equal(r.statusCode,200);assert.deepEqual(r.body,{orders:[o],nextBefore:null});
  assert.deepEqual(f.calls,[{key:'auth/v1/user',args:undefined},{key:'card_orders_v1',args:{p_before:'a'.repeat(32)}}]);
 }
 for(const [settings,headers,user,code] of [[{}, {}, seller,401],[{},cookie,reqid,403],[{MEDAR_CRM_PICKUP_ENABLED:'false'},cookie,owner,503],[{MEDAR_CHECKOUT_MODE:'live'},cookie,owner,503],[{},{...cookie,origin:'https://other.invalid'},owner,403]]) {
  const f=fixture(settings,{'auth/v1/user':{id:user,email_confirmed_at:'yes'}});assert.equal((await f.hit('card-orders',null,headers)).statusCode,code);
  assert.equal(f.calls.some(x=>x.key==='card_orders_v1'),false);
 }
 const f=fixture({}, {card_orders_v1:raw});assert.equal((await f.hit('card-orders',{},cookie)).statusCode,405);
 for(const query of ['&before=oops','&extra=1','&before=0&before=0'])assert.equal((await f.hit('card-orders'+query,null,cookie)).statusCode,400);
 for(const raw of [undefined,{orders:[],nextBefore:'a'.repeat(32)},{orders:[{...o,mode:'live'}],nextBefore:null},{orders:[{...o,reviewRequired:null}],nextBefore:null}]){
  f.values.card_orders_v1=raw;assert.equal((await f.hit('card-orders',null,cookie)).statusCode,503);
 }
});

test('contact directory and history independently require verified, listed staff and same-origin reads',async()=>{
 for(const action of ['customers','customer-history&id='+reqid]){
  for(const [headers,user,status] of [
    [{},undefined,401],[{...cookie,'sec-fetch-site':'cross-site'},undefined,403],
    [cookie,{id:reqid,email_confirmed_at:'2026-01-01'},403],[cookie,{id:seller,email_confirmed_at:null},403]
  ]){
    const f=fixture({},user?{'auth/v1/user':user}:{});assert.equal((await f.hit(action,null,headers)).statusCode,status);
    assert.ok(!f.calls.some(c=>['customers_v1','customer_history_v1'].includes(c.key)));
  }
 }
 for(const action of ['customers&phone=foo','customers&before=1&before=2','customer-history','customer-history&id=bad','customer-history&id='+reqid+'&unused=x','customers&before=0']){
  const f=fixture();assert.equal((await f.hit(action,null,cookie)).statusCode,400);assert.ok(!f.calls.some(c=>c.key.includes('customers_v1')||c.key.includes('customer_history_v1')));
 }
});
test('customer projections discard raw and unrelated data; unavailable is not an empty ledger',async()=>{
 const c={id:reqid,name:fulfillment.name,phone:'+380500000000',lastOrderAt:order.createdAt,orderCount:1,mode:'sandbox'};
 for(const id of [owner,seller]){
  const f=fixture({}, {'auth/v1/user':{id,email_confirmed_at:'2026-01-01'},customers_v1:{customers:[{...c,email:'private'}],nextBefore:null},customer_history_v1:{orders:[{...order,lines:order.lines.map(x=>({...x,variantIndex:0}))}],nextBefore:null}});
  assert.deepEqual((await f.hit('customers&before=40',null,cookie)).body,{customers:[c],nextBefore:null});
  assert.deepEqual(f.calls.at(-1).args,{p_before:40});
  const out=await f.hit('customer-history&id='+reqid,null,cookie);assert.equal(out.statusCode,200);
  assert.deepEqual(f.calls.at(-1).args,{p_before:null,p_id:reqid});
  assert.doesNotMatch(JSON.stringify(out.body),/recipient|phone|events|receipt_hash|unitPriceMinor|cost_minor|staff_id/);
  f.values.customer_history_v1={error:'not_found'};assert.equal((await f.hit('customer-history&id='+reqid,null,cookie)).statusCode,404);
  f.values.customers_v1={customers:Array(26).fill(c),nextBefore:null};assert.equal((await f.hit('customers',null,cookie)).statusCode,503);
  f.values.customers_v1={customers:[{...c,mode:'live'}],nextBefore:null};assert.equal((await f.hit('customers',null,cookie)).statusCode,503);
 }
});

test('31 confirms reserve only in a complete returned row; both v1/v2 may yield the same sparse empty reply',async()=>{
 const exact={productId:'prom-7',availableUnits:0,reservedUnits:2,issuedUnits:0,internal:'not projected'};
 const issued={productId:'prom-8',availableUnits:0,reservedUnits:0,issuedUnits:1};
 const modern=fixture(draftEnabled,{...draftMocks,pickup_stock_v2:{adjustments:[exact,issued]}});
 const reply=await modern.hit('pickup-stock');
 assert.deepEqual(reply.body,{adjustments:[
  {productId:'prom-7',availableUnits:0,reservedUnits:2,issuedUnits:0},issued]});
 modern.values.pickup_stock_v2={adjustments:[]};
 assert.deepEqual((await modern.hit('pickup-stock')).body,{adjustments:[]});
 const legacy=fixture({}, {pickup_stock_v2:undefined,draft_ready_v1:true,pickup_stock_v1:{adjustments:[exact]}});
 assert.deepEqual((await legacy.hit('pickup-stock')).body,{adjustments:[{productId:'prom-7',availableUnits:0}]});
 legacy.values.pickup_stock_v1={adjustments:[]};
 assert.deepEqual((await legacy.hit('pickup-stock')).body,{adjustments:[]});
 modern.values.pickup_stock_v2={adjustments:[{productId:'prom-7',availableUnits:0,reservedUnits:1}]};
 const malformed=await modern.hit('pickup-stock');
 assert.equal(malformed.statusCode,503);assert.deepEqual(malformed.body,{error:'unavailable'});
 modern.values.pickup_stock_v2=undefined;
 const unavailable=await modern.hit('pickup-stock');
 assert.equal(unavailable.statusCode,503);assert.deepEqual(unavailable.body,{error:'unavailable'});
 assert.ok(!modern.calls.some(c=>c.key==='pickup_stock_v1'));
});

test('all postal modes persist normalized delivery and share CRM numbering; missing migration never falls back',async()=>{
 for(const [carrier,delivery] of [...['branch','postomat','courier'].map(type=>['novaposhta',{city:'Одеса',cityRef:'city',type,point:'QA',...(type==='courier'?{building:'12'}:{})}]),...['express','standard'].map(tariff=>['ukrposhta',{city:'Одеса',cityRef:'123',tariff,point:'QA',postcode:'65123'}])]){
  const f=fixture(),data={...body,carrier,fulfillment:{...fulfillment,delivery}};
  const first=await f.hit('catalog-start',data);
  assert.equal(first.statusCode,201);assert.equal(first.body.orderNumber,'M-3');
  assert.equal(f.calls.at(-1).args.p_carrier,carrier);assert.deepEqual(f.calls.at(-1).args.p_delivery,delivery);
  assert.doesNotMatch(JSON.stringify(first.body),/Одеса|65123|380500000000/);
  const missing=fixture({}, {delivery_create_v1:undefined});
  assert.equal((await missing.hit('catalog-start',data)).statusCode,503);
  assert.ok(!missing.calls.some(x=>/^order_v/.test(x.key)));
 }
});
