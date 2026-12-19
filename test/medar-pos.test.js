'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const {createHmac}=require('node:crypto');
const {handlerFactory}=require('../api/medar-cod');
const owner='10000000-1111-4111-8111-100000000001',seller='20000000-2222-4222-8222-200000000002',id='66666666-1111-4333-8111-444444444444';
const site='https://medarstore.vercel.app',db='https://fixture.supabase.co',cookie='__Host-medar-session=signed.synthetic.test';
const item={productId:'prom-11',variantIndex:0,salesUnit:'piece',quantity:1,expectedUnitPriceMinor:501};
const body={requestId:id,paymentMethod:'cash',expectedTotalMinor:501,items:[item]};
const sku={productId:item.productId,name:'Fixture',variantIndex:0,salesUnit:'piece',unitPriceMinor:501,availableUnits:2,revision:4,costMinor:12};
const receipt={id,sequence:5,number:'POS-5',mode:'sandbox',createdAt:'2026-01-01T00:00:00+00:00',paymentState:'manual_record',paymentMethod:'cash',totalMinor:501,staffId:owner,lines:[{...sku,quantity:1}]};
function fixture(settings={},mock={}){
 const env={VERCEL_ENV:'production',MEDAR_DB_SECRET_KEY:'sb_secret_fixture',SUPABASE_PUBLISHABLE_KEY:'sb_publishable_fixture',SUPABASE_URL:db,
  MEDAR_OWNER_IDS:owner,MEDAR_SELLER_IDS:seller,MEDAR_CRM_POS_ENABLED:'true',...settings};
 const values={'auth':{id:seller,email_confirmed_at:'2026-01-01'},pos_ready_v1:true,pos_create_v1:{created:true,receipt},
  pos_list_v1:{receipts:[receipt],nextBefore:null},pos_items_v1:{items:[sku],nextBefore:null},...mock},calls=[];
 const handler=handlerFactory(env,async(url,req)=>{
  const key=url===db+'/auth/v1/user'?'auth':url.slice((db+'/rest/v1/rpc/medar_cod_').length);
  assert.ok(url.startsWith(db+'/'),'no payment provider, catalog or postal connector calls permitted');
  calls.push({key,args:req.body&&JSON.parse(req.body)});
  const val=values[key];return val===undefined?new Response(null,{status:404}):Response.json(val);
 });
 const hit=async(action,data,over={})=>{
  const res={headers:{},setHeader(k,v){this.headers[k]=v;},end(s){this.body=JSON.parse(s);}};
  await handler({url:'/api/medar-cod?action='+action,method:data?'POST':'GET',body:data,
   headers:{cookie,origin:site,'content-type':'application/json','x-medar-pos-scope':createHmac('sha256',env.MEDAR_DB_SECRET_KEY).update('medar:pos:pending:v1:'+values.auth.id).digest('base64url')},...over},res);
  assert.equal(res.headers['Cache-Control'],'private, no-store');assert.equal(res.headers['Referrer-Policy'],'no-referrer');
  return res;
 };return {hit,calls,values};
}
test('POS default-off, explicit pause, nonexistent DB and non-sandbox fail closed',async()=>{
 for(const settings of [{MEDAR_CRM_POS_ENABLED:undefined},{MEDAR_CRM_POS_DISABLED:'true'}]){
  const f=fixture(settings),status=await f.hit('pos-status');
  assert.equal(status.body.available,false);assert.equal(status.body.enabled,false);assert.match(status.body.scope,/^[A-Za-z0-9_-]{43}$/);
  assert.equal((await f.hit('pos-create',body)).statusCode,503);assert.ok(f.calls.every(c=>c.key==='auth'));
 }
 const partial=fixture({}, {pos_ready_v1:undefined,pos_create_v1:undefined});
 assert.equal((await partial.hit('pos-status')).body.available,false);
 assert.equal((await partial.hit('pos-create',body)).statusCode,503);
 const live=fixture({MEDAR_CHECKOUT_MODE:'live'});assert.equal((await live.hit('pos-create',body)).statusCode,503);assert.deepEqual(live.calls,[]);
});
test('verified owner/seller and only same-origin writes; no caller-supplied account',async()=>{
 const f=fixture();assert.equal((await f.hit('pos-status',null,{headers:{}})).statusCode,401);
 assert.equal((await f.hit('pos-create',body,{headers:{cookie,origin:'https://else.invalid','content-type':'application/json'}})).statusCode,403);
 assert.equal((await f.hit('pos-create',body,{headers:{cookie,origin:site,'content-type':'text/plain'}})).statusCode,403);
 assert.deepEqual(f.calls,[]);
 const invalid=fixture({}, {auth:{id,email_confirmed_at:'1'}});assert.equal((await invalid.hit('pos-orders')).statusCode,403);
 const unconfirmed=fixture({}, {auth:{id:seller}});assert.equal((await unconfirmed.hit('pos-items')).statusCode,403);
 assert.equal((await f.hit('pos-create',{...body,p_staff:owner})).statusCode,400);
 const a=fixture({}, {auth:{id:owner,email_confirmed_at:'1'}});
 const sellerScope=(await f.hit('pos-status')).body.scope,ownerScope=(await a.hit('pos-status')).body.scope;
 assert.notEqual(sellerScope,ownerScope);assert.equal((await f.hit('pos-status')).body.scope,sellerScope);
 for(const [session,actor] of [[f,seller],[a,owner]]){
   assert.equal((await session.hit('pos-create',body)).statusCode,201);
   assert.equal(session.calls.at(-1).args.p_staff,actor);
 }
});
test('strict exact schema and bounded limits (no browser pricing authority or quantity beyond range)',async()=>{
 const f=fixture();
 for(const data of [{...body,id},{...body,requestId:seller,expectedTotalMinor:123},{...body,paymentMethod:'split'},
  {...body,items:[item,item],expectedTotalMinor:1002},{...body,items:[{...item,salesUnit:'g'}]},
  {...body,items:[{...item,variantIndex:1}]},{...body,items:[{...item,quantity:100}]},
  {...body,items:[{...item,productId:'local-1'}]},{...body,items:[{...item,discount:5}]}])
  assert.equal((await f.hit('pos-create',data)).statusCode,400);
 assert.ok(f.calls.every(c=>c.key==='auth'));
 const items=Array.from({length:20},(_,i)=>({...item,productId:'prom-'+(i+1)}));
 assert.equal((await f.hit('pos-create',{...body,items,expectedTotalMinor:20*501})).statusCode,201);
});
test('201 vs 200 replay, neutral DB errors, no PII, cost or real fiscal claims',async()=>{
 const f=fixture(),first=await f.hit('pos-create',body);
 assert.equal(first.statusCode,201);
 assert.equal(first.body.receipt.paymentState,'manual_record');
 assert.doesNotMatch(JSON.stringify(first.body),/cost|staffId|scope|phone|undefined/);
 f.values.pos_create_v1={created:false,receipt};
 const retry=await f.hit('pos-create',body);assert.equal(retry.statusCode,200);assert.deepEqual(retry.body.receipt,first.body.receipt);
 for(const [error,status] of [['price_changed',409],['stock_changed',409],['conflict',409],['inventory_review',409],['unsupported_item',422],['rate_limit',429],['unknown error',503]]){
  f.values.pos_create_v1={error,other:'private'};const res=await f.hit('pos-create',body);
  assert.equal(res.statusCode,status);assert.deepEqual(res.body,{error:error==='unknown error'?'unavailable':error});
 }
});
test('exact pagination, null known separate from 0, source data projection and verification',async()=>{
 const f=fixture();
 assert.equal((await f.hit('pos-orders&before=6')).body.receipts[0].number,'POS-5');
 assert.equal((await f.hit('pos-orders&before=5')).statusCode,503);assert.equal((await f.hit('pos-orders&before=0')).statusCode,400);
 assert.equal((await f.hit('pos-items&before=prom-1')).body.items[0].availableUnits,2);
 f.values.pos_items_v1.items[0].availableUnits=null;
 assert.equal((await f.hit('pos-items')).body.items[0].availableUnits,null);
 assert.doesNotMatch(JSON.stringify((await f.hit('pos-items')).body),/cost/);
 assert.equal((await f.hit('pos-items&before=local-1')).statusCode,400);
 assert.equal((await f.hit('pos-items&before=prom-1&before=prom-2')).statusCode,400);
 assert.equal((await f.hit('pos-status&before=prom-1')).statusCode,400);
 assert.equal((await f.hit('pos-create',null)).statusCode,405);
});

test('POS pending scope cannot be reused following ordinary staff login switch',async()=>{
 const staffA=fixture(),staffB=fixture({}, {auth:{id:owner,email_confirmed_at:'1'}});
 const {scope}= (await staffA.hit('pos-status')).body;
 for(const hdr of [undefined,scope]){
   const res=await staffB.hit('pos-create',body,{headers:{cookie,origin:site,'content-type':'application/json','x-medar-pos-scope':hdr}});
   assert.equal(res.statusCode,409);assert.deepEqual(res.body,{error:'staff_changed'});
 }
 assert.ok(staffB.calls.every(c=>c.key==='auth'));
 assert.equal((await staffA.hit('pos-create',body)).statusCode,201);
});
