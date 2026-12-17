'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {handlerFactory}=require('../api/medar-settings');
const origin='https://fixture.example';
const owner='11111111-1111-4111-8111-111111111111';
const row={code:'SUMMER',enabled:true,revision:1,percent:12};
const env={MEDAR_ORIGINS:origin,SUPABASE_URL:'https://fixture.supabase.co',SUPABASE_PUBLISHABLE_KEY:'sb_publishable_fixture',MEDAR_DB_SECRET_KEY:'sb_secret_fixture',MEDAR_OWNER_IDS:owner};
async function run(section,method,body,replies=[],headers={}){
 const calls=[];const res={setHeader(){},end(s){this.data=JSON.parse(s);}};
 await handlerFactory(env,async(url,opts)=>{calls.push({url,opts});return Response.json(replies.shift());})({
  url:'/api/medar-settings?section='+section,method,body,headers:{origin,'content-type':'application/json',...headers}
 },res);
 return {calls,status:res.statusCode,data:res.data};
}
const cookie={cookie:'__Host-medar-session=a.b.c'};
const auth={id:owner,email_confirmed_at:'now'};
test('only confirmed owner can read or write underlying coupon configuration',async()=>{
 for(const method of ['GET','PATCH']){
  let r=await run('promo',method,row);assert.equal(r.status,403);assert.equal(r.calls.length,0);
  r=await run('promo',method,row,[{id:'other',email_confirmed_at:'now'}],cookie);assert.equal(r.status,403);assert.equal(r.calls.length,1);
 }
 const r=await run('promo','GET',null,[auth,[row]],cookie);assert.deepEqual(r.data,row);
});
test('owner update is revision-guarded, validates percentages and syntax, supports disabling',async()=>{
 const changed={...row,enabled:false,revision:2};
 let r=await run('promo','PATCH',{...row,code:' summer ',enabled:false},[auth,[changed]],cookie);
 assert.equal(r.status,200);assert.equal(r.data.enabled,false);
 assert.match(r.calls[1].url,/revision=eq.1/);assert.deepEqual(JSON.parse(r.calls[1].opts.body),changed);
 r=await run('promo','PATCH',row,[auth,[]],cookie);assert.equal(r.status,409);
 for (const bad of [{code:' '},{percent:100},{percent:1.5},{revision:0},{unknown:true}]){
  r=await run('promo','PATCH',{...row,...bad},[auth],cookie);assert.equal(r.status,400);assert.equal(r.calls.length,1);
 }
 r=await run('promo','PATCH',row,[],{...cookie,origin:'https://other.example'});assert.equal(r.status,403);assert.equal(r.calls.length,0);
});
test('shopper can validate only a supplied coupon and response never lists its value',async()=>{
 let r=await run('promo-check','POST',{code:' summer '},[12]);assert.deepEqual(r.data,{percent:12});assert.deepEqual(JSON.parse(r.calls[0].opts.body),{p_code:'SUMMER'});
 r=await run('promo-check','POST',{code:'WRONG'},[null]);assert.equal(r.status,422);assert.deepEqual(r.data,{error:'invalid_promo'});
 r=await run('promo-check','GET',null);assert.equal(r.status,405);
 r=await run('promo-check','POST',{code:'*'});assert.equal(r.status,400);assert.equal(r.calls.length,0);
});
