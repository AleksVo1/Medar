'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const {createHmac}=require('node:crypto');
const {handlerFactory}=require('../api/medar-cod');
const owner='10000000-1111-4111-8111-100000000001',seller='20000000-2222-4222-8222-200000000002';
const id='66666666-1111-4333-8111-444444444444',noteId='66666666-1111-4333-8111-444444444442',requestId='66666666-1111-4333-8111-444444444443';
const site='https://medarstore.vercel.app',db='https://fixture.supabase.co',cookie='__Host-medar-session=signed.synthetic.test',at='2026-01-01T00:00:00Z';
const name='Fixture contact',phone='+380500000712',note='Fixture private note';
const manual={id,sequence:4,source:'manual',name,phone,phoneLast4:'0712',revision:1,orderCount:0,lastOrderAt:null};
const pickup={...manual,source:'pickup',orderCount:2,lastOrderAt:at};
const create={requestId,name,phone};
function fixture(settings={},mock={}){
 const env={VERCEL_ENV:'production',MEDAR_DB_SECRET_KEY:'sb_secret_fixture',SUPABASE_PUBLISHABLE_KEY:'sb_publishable_fixture',
  SUPABASE_URL:db,MEDAR_OWNER_IDS:owner,MEDAR_SELLER_IDS:seller,MEDAR_CRM_CUSTOMERS_ENABLED:'true',
  MEDAR_CRM_CUSTOMER_WRITES_ENABLED:'true',MEDAR_CRM_CUSTOMER_INTENT_KEY:'4'.repeat(64),...settings};
 const values={auth:{id:owner,email_confirmed_at:at},crm_customers_ready_v1:true,
  crm_customer_search_v1:{customers:[manual],nextBefore:null},crm_customer_detail_v1:{customer:manual,notes:[],nextBefore:null},
  crm_customer_write_v1:{id,created:true,source:'manual',revision:1,noteId:null,payload:create},
  customer_history_v1:{orders:[],nextBefore:null},...mock},calls=[];
 const driver=handlerFactory(env,async(url,req)=>{
  assert.ok(url.startsWith(db+'/'),'No email, provider, or other remote application');
  const k=url===db+'/auth/v1/user'?'auth':url.slice((db+'/rest/v1/rpc/medar_cod_').length);
  calls.push({k,request:req.body&&JSON.parse(req.body)});
  return values[k]===undefined?new Response(null,{status:404}):Response.json(values[k]);
 });
 const hit=async(action,body,over={})=>{
  const res={headers:{},setHeader(k,v){this.headers[k]=v;},end(s){this.body=JSON.parse(s);}};
  const scope=createHmac('sha256',env.MEDAR_DB_SECRET_KEY).update('medar:crm:customers:actor:v1:'+values.auth?.id).digest('base64url');
  await driver({url:'/api/medar-cod?action='+action,method:body?'POST':'GET',body,headers:{cookie,origin:site,'content-type':'application/json','x-medar-customer-scope':scope},...over},res);
  assert.equal(res.headers['Cache-Control'],'private, no-store');assert.equal(res.headers['Referrer-Policy'],'no-referrer');
  return res;
 };return {hit,calls,values};
}
test('both flags, no missing schema advertisement, dirty intent credentials fail closed',async()=>{
 const off=fixture({MEDAR_CRM_CUSTOMERS_ENABLED:undefined});
 const status=(await off.hit('crm-customers-status')).body;
 assert.match(status.scope,/^[A-Za-z0-9_-]{43}$/);
 assert.deepEqual({enabled:status.enabled,available:status.available,canWrite:status.canWrite},{enabled:false,available:false,canWrite:false});
 assert.equal((await off.hit('crm-customer-search',{source:'manual'})).statusCode,503);
 assert.equal((await off.hit('crm-customer-create',create)).statusCode,503);
 for(const env of [{MEDAR_CRM_CUSTOMER_WRITES_ENABLED:undefined},{MEDAR_CRM_CUSTOMER_INTENT_KEY:'x'}]){
  const f=fixture(env);const st=(await f.hit('crm-customers-status')).body;
  assert.equal(st.available,true);assert.equal(st.canWrite,false);assert.equal((await f.hit('crm-customer-create',create)).statusCode,503);
 }
 const partial=fixture({}, {crm_customers_ready_v1:undefined});
 assert.equal((await partial.hit('crm-customers-status')).body.available,false);
});
test('verified owner/seller can read only; cross-origin writes are denied before network',async()=>{
 const f=fixture(), sr=fixture({}, {auth:{id:seller,email_confirmed_at:at}}), no=fixture({}, {auth:{id:noteId,email_confirmed_at:at}});
 assert.equal((await f.hit('crm-customers-status',null,{headers:{}})).statusCode,401);
 assert.equal((await f.hit('crm-customer-create',create,{headers:{cookie,origin:'https://else.invalid','content-type':'application/json'}})).statusCode,403);
 assert.deepEqual(f.calls,[]);
 assert.equal((await sr.hit('crm-customers-status')).body.canWrite,false);
 assert.equal((await sr.hit('crm-customer-search',{source:'manual'})).statusCode,200);
 assert.equal((await sr.hit('crm-customer-detail&source=manual&id='+id)).statusCode,200);
 for(const action of ['crm-customer-create','crm-customer-update','crm-customer-note'])assert.equal((await sr.hit(action,create)).statusCode,403);
 assert.equal((await no.hit('crm-customer-search',{source:'manual'})).statusCode,403);
 assert.ok(sr.calls.every(c=>c.k!=='crm_customer_write_v1'));
});
test('ordinary scope switch prevents mishandling same-device pending data',async()=>{
 const f=fixture(), other='30000000-3333-4333-8333-300000000003', alt=fixture({MEDAR_OWNER_IDS:owner+','+other},{auth:{id:other,email_confirmed_at:at}});
 const {scope}= (await f.hit('crm-customers-status')).body;
 for(const hdr of [undefined,scope]){
  const res=await alt.hit('crm-customer-create',create,{headers:{cookie,origin:site,'content-type':'application/json','x-medar-customer-scope':hdr}});
  assert.equal(res.statusCode,409);assert.deepEqual(res.body,{error:'staff_changed'});
 }
 assert.ok(alt.calls.every(c=>c.k==='auth'));
});
test('search is POST body only, strict source and short reviewed cursor; result phone is masked, detail intentionally reveals one',async()=>{
 const f=fixture(), out=await f.hit('crm-customer-search',{source:'manual',query:phone,before:5});
 assert.equal(out.statusCode,200);assert.deepEqual(f.calls.at(-1).request,{p_source:'manual',p_query:phone,p_before:5});
 assert.deepEqual(out.body.customers,[{id,source:'manual',name,phoneLast4:'0712',revision:1,orderCount:0,lastOrderAt:null}]);
 assert.ok(!JSON.stringify(out.body).includes(phone));
 assert.equal((await f.hit('crm-customer-search&phone='+encodeURIComponent(phone),{source:'manual'})).statusCode,400);
 assert.equal((await f.hit('crm-customer-search',{source:'manual',query:'+3805'})).statusCode,400);
 assert.equal((await f.hit('crm-customer-search',{source:'manual',before:4})).statusCode,503);
 assert.equal((await f.hit('crm-customer-search',{source:'inbox'})).statusCode,400);
 assert.equal((await f.hit('crm-customer-search')).statusCode,405);
 const single=await f.hit('crm-customer-detail&source=manual&id='+id);
 assert.equal(single.body.customer.phone,phone);
 f.values.crm_customer_detail_v1.customer={...manual,id:noteId};
 assert.equal((await f.hit('crm-customer-detail&source=manual&id='+id)).statusCode,503);
});
test('exact pickup anchor/history and note pagination stripped of staff IDs',async()=>{
 const f=fixture({}, {crm_customer_detail_v1:{customer:pickup,notes:[{id:noteId,sequence:8,body:note,createdAt:at,authorRole:'owner',authorId:owner}],nextBefore:null}});
 const result=await f.hit('crm-customer-detail&source=pickup&id='+id+'&before=9');
 assert.equal(result.statusCode,200);
 assert.deepEqual(result.body.notes,[{id:noteId,sequence:8,body:note,createdAt:at,authorRole:'owner'}]);
 assert.equal((await f.hit('crm-customer-history&id='+id)).statusCode,200);
 assert.equal((await f.hit('crm-customer-detail&source=pickup&id='+id+'&id='+noteId)).statusCode,400);
 f.values.crm_customer_detail_v1={error:'not_found'};
 assert.equal((await f.hit('crm-customer-detail&source=pickup&id='+noteId)).statusCode,404);
});
test('durable intent is stable, changed operation/body differs; successful write echoes no personal data',async()=>{
 const f=fixture(),first=await f.hit('crm-customer-create',create);assert.equal(first.statusCode,201);
 const req=f.calls.at(-1).request;
 assert.match(req.p_intent,/^[a-f0-9]{64}$/);assert.equal(req.p_actor,owner);
 assert.deepEqual(first.body,{created:true,id,source:'manual',revision:1,noteId:null});
 f.values.crm_customer_write_v1.created=false;
 const replay=await f.hit('crm-customer-create',{phone,requestId,name});
 assert.equal(replay.statusCode,200);assert.equal(f.calls.at(-1).request.p_intent,req.p_intent);
 f.values.crm_customer_write_v1={error:'conflict'};
 assert.equal((await f.hit('crm-customer-create',{...create,name:'Fixture changed'})).statusCode,409);
 assert.notEqual(f.calls.at(-1).request.p_intent,req.p_intent);
 f.values.crm_customer_write_v1={created:true,id,noteId,revision:2,source:'pickup'};
 const after=await f.hit('crm-customer-note',{requestId,id,source:'pickup',revision:1,body:note});
 assert.equal(after.statusCode,201);assert.equal(after.body.noteId,noteId);
 assert.ok(!JSON.stringify(after.body).includes(note));
 for(const bad of [{...create,staff:owner},{...create,phone:'0500000712'},{...create,name:' x '},{...create,id}]){
  assert.equal((await f.hit('crm-customer-create',bad)).statusCode,400);
 }
});

test('cutover retires legacy full-phone list only when the masked storefront is configured; outages do not restore it',async()=>{
 const legacy={customers:[{id,name,phone,orderCount:2,lastOrderAt:at,mode:'sandbox'}],nextBefore:null};
 const on=fixture({MEDAR_CRM_PICKUP_ENABLED:'true'}, {customers_v1:legacy,crm_customers_ready_v1:undefined});
 const legacyDisabled=await on.hit('customers');
 assert.equal(legacyDisabled.statusCode,410);assert.deepEqual(legacyDisabled.body,{error:'retired'});
 assert.deepEqual(on.calls.map(c=>c.k),['auth']);
 assert.equal((await on.hit('crm-customers-status')).body.available,false);
 assert.equal((await on.hit('customers',null,{headers:{}})).statusCode,401);
 assert.equal((await on.hit('customer-history&id='+id)).statusCode,200);
 for(const toggle of [{MEDAR_CRM_CUSTOMERS_ENABLED:undefined},{MEDAR_CRM_CUSTOMERS_DISABLED:'true'}]){
  const rolled=fixture({MEDAR_CRM_PICKUP_ENABLED:'true',...toggle},{customers_v1:legacy});
  const previous=await rolled.hit('customers');
  assert.equal(previous.statusCode,200);assert.equal(previous.body.customers[0].phone,phone);
  assert.equal((await rolled.hit('crm-customers-status')).body.enabled,false);
 }
 const unlisted=fixture({}, {auth:{id:noteId,email_confirmed_at:at}});
 assert.equal((await unlisted.hit('customers')).statusCode,403);
 assert.ok(unlisted.calls.every(c=>c.k==='auth'));
});
