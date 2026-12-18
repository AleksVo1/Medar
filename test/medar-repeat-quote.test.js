'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),crypto=require('node:crypto');
const handler=require('../api/medar-prom-catalog').handlerFactory;
const env={VERCEL_ENV:'production',SUPABASE_URL:'https://fixture.supabase.co',MEDAR_DB_SECRET_KEY:'sb_secret_fixture'};
const t='A'.repeat(43),sku={productId:'prom-1',variantIndex:0,quantity:2,salesUnit:'piece'};
async function check(body,up,over={},cfg=env){
 let args=null;const r={setHeader(){},end(v){this.body=JSON.parse(v);}};
 await handler(cfg,async(url,o)=>{args={url,data:JSON.parse(o.body)};return {ok:true,json:async()=>up};})(
 {url:'/api/medar-prom-catalog?action=repeat',method:'POST',headers:{host:'medarstore.vercel.app',origin:'https://medarstore.vercel.app','content-type':'application/json'},body,...over},r);
 return {code:r.statusCode,body:r.body,args};
}
for(const kind of ['card','cod'])test(kind+' accepts only a receipt capability and strips private fields',async()=>{
 const line={...sku,unitPriceMinor:150,name:'Товар'},prefix='medar:'+kind+':sandbox:'+(kind==='card'?'hutko-v1:':'')+'guest-lookup:';
 const r=await check({kind,receipt:t},{lines:[{...line,phone:'redact',costMinor:80}]});
 assert.equal(r.code,200);assert.deepEqual(r.body,{lines:[line]});assert.deepEqual(r.args.data,{p_kind:kind,p_hash:crypto.createHmac('sha256',env.MEDAR_DB_SECRET_KEY).update(prefix+t).digest('hex'),p_items:null});
 assert.ok(!JSON.stringify(r.args).includes(t));assert.equal(r.args.url,'https://fixture.supabase.co/rest/v1/rpc/medar_repeat_quote_v1');
});
test('no lookup by number, cross-origin, extra keys, URL token, or non-sandbox',async()=>{
 for(const [data,over,cfg,code] of [
 [{kind:'cod',receipt:'M-1'},{},env,404],[{kind:'cod',receipt:t,email:'a'},{},env,400],
 [{kind:'cod',receipt:t},{headers:{host:'medarstore.vercel.app',origin:'https://example.test','content-type':'application/json'}},env,403],
 [{kind:'cod',receipt:t},{url:'/api/medar-prom-catalog?action=repeat&id='+t},env,404],
 [{kind:'card',receipt:t},{},{...env,MEDAR_CHECKOUT_MODE:'live'},503],
 [{kind:'items',items:[{...sku,customerId:'private'}]},{},env,400]]){
 const r=await check(data,{},over,cfg);assert.equal(r.code,code);assert.equal(r.args,null);}
});
test('private unknown / inventory changed are distinct, partial or excessive provider replies rejected',async()=>{
 for(const [value,status] of [[null,404],[{error:'unavailable_items'},409],
 [{lines:[{...sku,unitPriceMinor:505000,name:'x'}]},503]])assert.equal((await check({kind:'card',receipt:t},value)).code,status);
 const r=await check({kind:'items',items:[sku]},null);assert.equal(r.code,401);assert.equal(r.args,null);
});

test('staff prepares public lines only after a confirmed CRM session',async()=>{
 const owner='12345678-9876-4567-8a23-9876543210ab',line={...sku,unitPriceMinor:150,name:'x'};
 for(const [login,expected] of [[{id:owner,email_confirmed_at:'now'},200],[{id:owner,email_confirmed_at:null},403]]){
   const cfg={...env,MEDAR_OWNER_IDS:owner,SUPABASE_PUBLISHABLE_KEY:'sb_publishable_fixture',MEDAR_CRM_PICKUP_ENABLED:'true'};
   let calls=0;const r={setHeader(){},end(v){this.body=JSON.parse(v);}};
   await handler(cfg,async(url,o)=>{calls++;if(url.endsWith('/auth/v1/user'))return {ok:true,json:async()=>login};
     assert.deepEqual(JSON.parse(o.body),{p_kind:'items',p_hash:null,p_items:[sku]});
     return {ok:true,json:async()=>({lines:[line]})};})({url:'/api/medar-prom-catalog?action=repeat',method:'POST',
        headers:{host:'medarstore.vercel.app',origin:'https://medarstore.vercel.app','content-type':'application/json',cookie:'__Host-medar-session=a.b.c'},
        body:{kind:'items',items:[sku]}},r);
   assert.equal(r.statusCode,expected);assert.equal(calls,expected===200?2:1);
 }
});
