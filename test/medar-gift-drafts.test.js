'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const {createHmac}=require('node:crypto');
const {handlerFactory}=require('../api/medar-cod');
const owner='10000000-1111-4111-8111-100000000001',seller='20000000-2222-4222-8222-200000000002';
const id='66666666-1111-4333-8111-444444444444',requestId='66666666-1111-4333-8111-444444444443';
const site='https://medarstore.vercel.app',db='https://fixture.supabase.co',cookie='__Host-medar-session=signed.synthetic.test',at='2026-01-01T00:00:00Z';
const name='Fixture draft',line={productId:'prom-1',salesUnit:'piece',quantity:2}, b={productId:'prom-2',salesUnit:'100g',quantity:1};
const stock={...line,name:'Fixture component',availableUnits:5,costMinor:22};
const recipe={id,name,revision:1,sequence:5,updatedAt:at,capacity:2,updatedBy:owner};
const create={requestId,name,components:[line]};
function fixture(settings={},mock={}){
 const env={VERCEL_ENV:'production',MEDAR_DB_SECRET_KEY:'sb_secret_fixture',SUPABASE_PUBLISHABLE_KEY:'sb_publishable_fixture',
  SUPABASE_URL:db,MEDAR_OWNER_IDS:owner,MEDAR_SELLER_IDS:seller,MEDAR_CRM_GIFTS_ENABLED:'true',MEDAR_CRM_GIFT_WRITES_ENABLED:'true',...settings};
 const values={auth:{id:owner,email_confirmed_at:at},gift_draft_ready_v1:true,
  gift_draft_list_v1:{recipes:[recipe],nextBefore:null},gift_draft_get_v1:{recipe:{...recipe,components:[stock]}},
  gift_draft_skus_v1:{items:[stock],nextBefore:null},gift_draft_save_v1:{id,created:true,revision:1,private:owner},...mock},calls=[];
 const driver=handlerFactory(env,async(url,req)=>{
  assert.ok(url.startsWith(db+'/'),'No payment, carrier, checkout or other external service');
  const k=url===db+'/auth/v1/user'?'auth':url.slice((db+'/rest/v1/rpc/medar_cod_').length);
  calls.push({k,request:req.body&&JSON.parse(req.body)});
  return values[k]===undefined?new Response(null,{status:404}):Response.json(values[k]);
 });
 const hit=async(action,body,over={})=>{
  const res={headers:{},setHeader(k,v){this.headers[k]=v;},end(s){this.body=JSON.parse(s);}};
  const scope=createHmac('sha256',env.MEDAR_DB_SECRET_KEY).update('medar:gifts:actor:v1:'+values.auth?.id).digest('base64url');
  await driver({url:'/api/medar-cod?action='+action,method:body?'POST':'GET',body,headers:{cookie,origin:site,'content-type':'application/json','x-medar-gift-scope':scope},...over},res);
  assert.equal(res.headers['Cache-Control'],'private, no-store');assert.equal(res.headers['Referrer-Policy'],'no-referrer');
  return res;
 };return {hit,calls,values};
}
test('only authenticated staff reads, aggregate flag off/rollback; owner write separate, missing SQL advertised unavailable',async()=>{
 for(const env of [{MEDAR_CRM_GIFTS_ENABLED:undefined},{MEDAR_CRM_GIFTS_DISABLED:'true'}]){
  const f=fixture(env),status=(await f.hit('gift-status')).body;
  assert.equal(status.enabled,false);assert.equal(status.available,false);assert.equal(status.canWrite,false);
  assert.equal((await f.hit('gift-skus')).statusCode,503);assert.equal((await f.hit('gift-save',create)).statusCode,503);
  assert.ok(f.calls.every(c=>c.k==='auth'));
 }
 const q=fixture({MEDAR_CRM_GIFT_WRITES_ENABLED:undefined});
 assert.equal((await q.hit('gift-status')).body.canWrite,false);assert.equal((await q.hit('gift-save',create)).statusCode,503);
 const partial=fixture({}, {gift_draft_ready_v1:undefined});
 assert.equal((await partial.hit('gift-status')).body.available,false);
 const no=fixture({}, {auth:{id,email_confirmed_at:at}});
 assert.equal((await no.hit('gift-status')).statusCode,403);
 assert.equal((await no.hit('gift-skus',null,{headers:{}})).statusCode,401);
});
test('seller and both verified owners are scoped correctly; no cross-origin request or stale actor scope writes',async()=>{
 const sellerF=fixture({}, {auth:{id:seller,email_confirmed_at:at}});
 assert.equal((await sellerF.hit('gift-skus')).statusCode,200);
 assert.equal((await sellerF.hit('gift-save',create)).statusCode,403);
 const ownerF=fixture(),someOtherOwner='30000000-1111-4111-8111-100000000001';
 const second=fixture({MEDAR_OWNER_IDS:owner+','+someOtherOwner},{auth:{id:someOtherOwner,email_confirmed_at:at}});
 const {scope}=(await ownerF.hit('gift-status')).body;assert.match(scope,/^[A-Za-z0-9_-]{43}$/);
 for(const token of [undefined,scope]){
  const out=await second.hit('gift-save',create,{headers:{cookie,origin:site,'content-type':'application/json','x-medar-gift-scope':token}});
  assert.equal(out.statusCode,409);assert.deepEqual(out.body,{error:'staff_changed'});
 }
 assert.equal((await second.hit('gift-save',create,{headers:{cookie,origin:'https://other.invalid','content-type':'application/json'}})).statusCode,403);
 assert.equal((await second.hit('gift-save',create,{headers:{cookie,origin:site,'content-type':'text/plain'}})).statusCode,403);
 assert.ok(second.calls.every(c=>c.k==='auth'));
});
test('canonical SKU+unit quantity and exact durable replay; avoid private and publish/stock fields',async()=>{
 const f=fixture(),first=await f.hit('gift-save',{...create,components:[b,line]});
 assert.equal(first.statusCode,201);assert.deepEqual(first.body,{id,created:true,revision:1});
 const initial=f.calls.at(-1).request;
 assert.deepEqual(initial.p_components,[line,b]);assert.equal(initial.p_staff,owner);
 f.values.gift_draft_save_v1.created=false;
 assert.equal((await f.hit('gift-save',{...create,components:[line,b]})).statusCode,200);
 assert.equal(f.calls.at(-1).request.p_intent,initial.p_intent);
 for(const data of [{...create,publish:true},{...create,components:[line,line]},{...create,components:[{...line,quantity:0}]},
  {...create,components:[{...line,quantity:1.5}]},{...create,components:[{...line,quantity:100}]},{...create,id},
  {...create,components:[{...line,sku:'wrong'}]},{...create,components:[{...line,productId:'local-1'}]},
  {...create,components:[{...line,unitPriceMinor:2}]},{...create,components:[{...line,salesUnit:'g'}]}])
  assert.equal((await f.hit('gift-save',data)).statusCode,400);
 for(const [error,status] of [['unsupported_item',422],['conflict',409],['not_found',404],['rate_limit',429],['unexpected',503]]){
  f.values.gift_draft_save_v1={error};assert.equal((await f.hit('gift-save',{...create,id,revision:1})).statusCode,status);
 }
});
test('exact one-statement capacity is preserved, unknown distinct from zero; malformed backend output fails',async()=>{
 const f=fixture(),get=()=>f.hit('gift-recipe&id='+id);
 const result=await get();assert.equal(result.statusCode,200);assert.equal(result.body.recipe.capacity,2);
 assert.ok(!JSON.stringify(result.body).includes('costMinor'));
 f.values.gift_draft_get_v1.recipe={...recipe,capacity:null,components:[{...stock,availableUnits:null}]};
 assert.equal((await get()).body.recipe.capacity,null);
 f.values.gift_draft_get_v1.recipe={...recipe,capacity:0,components:[{...stock,availableUnits:1},{...stock,productId:'prom-2',availableUnits:null}]};
 assert.equal((await get()).body.recipe.capacity,0);
 f.values.gift_draft_get_v1.recipe.capacity=null;
 assert.equal((await get()).statusCode,503);
 f.values.gift_draft_get_v1={error:'not_found'};assert.equal((await get()).statusCode,404);
});
test('paging is deterministic and searched by explicit SKU/name query, no cost or PII in projection',async()=>{
 const f=fixture();
 assert.equal((await f.hit('gift-recipes&before=6')).body.recipes[0].id,id);
 assert.equal((await f.hit('gift-recipes&before=5')).statusCode,503);
 assert.equal((await f.hit('gift-skus&q=fixture')).body.items[0].productId,'prom-1');
 assert.deepEqual(f.calls.at(-1).request,{p_before:null,p_query:'fixture'});
 assert.equal((await f.hit('gift-skus&q=f')).statusCode,400);
 assert.equal((await f.hit('gift-skus&q=abc&before=bad')).statusCode,400);
 assert.equal((await f.hit('gift-skus&q=abc&q=def')).statusCode,400);
 assert.equal((await f.hit('gift-skus&before=prom-1')).statusCode,503);
 assert.ok(!JSON.stringify((await f.hit('gift-skus')).body).includes('costMinor'));
});
