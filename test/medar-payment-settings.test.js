'use strict';
const {test} = require('node:test');
const assert = require('node:assert/strict');
const {handlerFactory} = require('../api/medar-settings');
const {readPaymentMode, sandboxConfiguration} = require('../server/medar-payment-settings');
const origin = 'https://shop.example.org';
const env = {
  MEDAR_ORIGINS:origin, MEDAR_CHECKOUT_ORIGIN:origin, SUPABASE_URL:'https://demo.supabase.co',
  SUPABASE_PUBLISHABLE_KEY:'sb_publishable_fixture', MEDAR_DB_SECRET_KEY:'sb_secret_fixture',
  MEDAR_WFP_TEST_SECRET:'fixture_not_a_real_key', MEDAR_OWNER_IDS:'11111111-1111-4111-8111-111111111111'
};
const owner = {id:env.MEDAR_OWNER_IDS,email_confirmed_at:'2026-12-17'};
const headers = {origin,'content-type':'application/json',cookie:'__Host-medar-session=a.b.c'};
const url = '/api/medar-settings?section=payment';
async function send({method='GET',opts={},config=env,identity=owner,respond}={}) {
  const calls=[];
  const res={headers:{},setHeader(k,v){this.headers[k]=v;},end(s){this.data=JSON.parse(s);}};
  const req={url,method,headers,...opts};
  await handlerFactory(config,async (raw,o) => {
    const u = new URL(raw);
    calls.push({u,o});
    if (u.pathname === '/auth/v1/user') return Response.json(identity);
    if (respond) return respond(u,o);
    if (u.pathname === '/rest/v1/rpc/medar_card_ready_v2') return Response.json(true);
    if (o.method === 'PATCH') return Response.json([JSON.parse(o.body)]);
    return Response.json([{mode:'sandbox',revision:1}]);
  })(req,res);
  return {status:res.statusCode,data:res.data,calls,headers:res.headers};
}
const change = (mode,revision=1) => ({method:'PATCH',opts:{body:{mode,revision}}});

test('owner sees only selected mode and safe readiness fields, not credentials or provider account',async()=>{
  const res=await send();
  assert.equal(res.status,200);
  assert.deepEqual(res.data,{mode:'sandbox',revision:1,readiness:{sandbox:'ready',live:'disabled',missing:[]}});
  assert.equal(res.headers['Cache-Control'],'no-store');
  assert.equal(res.calls.length,3);
  assert.ok(res.calls.every(c=>c.u.hostname==='demo.supabase.co'));
  for(const secret of [env.MEDAR_DB_SECRET_KEY,env.MEDAR_WFP_TEST_SECRET,env.SUPABASE_PUBLISHABLE_KEY,owner.id])
    assert.ok(!JSON.stringify(res.data).includes(secret));
});
test('GET/PATCH reject unauthenticated, seller, unconfirmed and dual-role accounts',async()=>{
  for (const method of ['GET','PATCH']) {
    const body={mode:'off',revision:1};
    for (const identity of [{...owner,email_confirmed_at:null},{...owner,id:'22222222-2222-4222-8222-222222222222'}]) {
      assert.equal((await send({method,opts:{body},identity})).status,403);
    }
    const unauth=await send({method,opts:{body,headers:{...headers,cookie:''}}});
    assert.equal(unauth.status,403);assert.equal(unauth.calls.length,0);
    const dual=await send({method,opts:{body},config:{...env,MEDAR_SELLER_IDS:owner.id}});
    assert.equal(dual.status,403);assert.equal(dual.calls.length,1);
  }
});
test('owner may disable or enable sandbox through revision-checked PATCH',async()=>{
  for(const mode of ['off','sandbox']){
    const res=await send(change(mode,6));
    assert.equal(res.status,200);assert.equal(res.data.mode,mode);assert.equal(res.data.revision,7);
    const patch=res.calls.find(c=>c.o.method==='PATCH');
    assert.equal(patch.u.pathname,'/rest/v1/medar_payment_settings');assert.equal(patch.u.searchParams.get('id'),'eq.1');
    assert.equal(patch.u.searchParams.get('revision'),'eq.6');
    assert.deepEqual(JSON.parse(patch.o.body),{mode,revision:7});
  }
});
test('invalid or live input, stored secret fields, unsupported selector, cross-origin and oversized changes are rejected',async()=>{
  for (const body of [{mode:'live',revision:1},{mode:'sandbox',revision:0},{mode:true,revision:1},
      {mode:'off',revision:2147483647},{mode:'off',revision:1,WFP_SECRET:'x'}]) {
    const res=await send({method:'PATCH',opts:{body}});assert.equal(res.status,400);assert.equal(res.calls.length,0);
  }
  const body={mode:'off',revision:1};
  const cross=await send({method:'PATCH',opts:{body,headers:{...headers,origin:'https://bad.example'}}});
  assert.equal(cross.status,403);assert.equal(cross.calls.length,0);
  const oversized=await send({method:'PATCH',opts:{body,headers:{...headers,'content-length':'1025'}}});
  assert.equal(oversized.status,413);assert.equal(oversized.calls.length,0);
  assert.equal((await send({opts:{url:url+'&section=delivery'}})).status,404);
  assert.equal((await send({method:'POST'})).status,405);
});
test('safe status differentiates environment, missing schema, test SKU and service availability',async()=>{
  const off=await send({config:{...env,MEDAR_CHECKOUT_MODE:'off'}});
  assert.deepEqual(off.data.readiness,{sandbox:'not_configured',live:'disabled',missing:['checkout_mode']});
  for (const [mock,sandbox,missing] of [[new Response('unexpected secret',{status:404}),'not_configured',['schema']],
      [Response.json(false),'not_configured',['catalog']],[new Response('outage',{status:503}),'unavailable',[]]]) {
    const res=await send({respond:u=>u.pathname.includes('/rpc/')?mock:Response.json([{mode:'sandbox',revision:3}])});
    assert.deepEqual(res.data.readiness,{sandbox,missing,live:'disabled'});
  }
});
test('enable requires readiness, disable still works if card readiness is down, stale revision is rejected',async()=>{
  const mock = (u,o) => u.pathname.includes('/rpc/') ? new Response('outage',{status:503}) : Response.json([JSON.parse(o.body)]);
  const refused=await send({...change('sandbox'),respond:mock});
  assert.equal(refused.status,409);assert.equal(refused.data.error,'not_ready');assert.equal(refused.calls.filter(c=>c.o.method==='PATCH').length,0);
  const disabled=await send({...change('off'),respond:mock});
  assert.equal(disabled.status,200);assert.equal(disabled.data.mode,'off');assert.equal(disabled.data.readiness.sandbox,'unavailable');
  const conflict=await send({...change('off'),respond:u=>Response.json(u.pathname.includes('/rpc/')?true:[])});
  assert.equal(conflict.status,409);assert.equal(conflict.data.error,'conflict');
});
test('readPaymentMode fails closed, never enables live, and only reads the exact row',async()=>{
  for (const mode of ['off','sandbox','live']) {
    const value=await readPaymentMode(env,async (raw,o)=>{
      assert.equal(new URL(raw).searchParams.get('id'),'eq.1');
      assert.equal(o.method,undefined);
      return Response.json([{mode,revision:1}]);
    });
    assert.equal(value,mode==='sandbox'?'sandbox':'off');
  }
  for (const response of [Response.json([]),new Response('',{status:503})]) {
    assert.equal(await readPaymentMode(env,async()=>response),'off');
  }
  assert.equal(sandboxConfiguration({...env,MEDAR_CHECKOUT_MODE:'live'}),null);
  assert.equal(sandboxConfiguration(env).site,origin);
});
