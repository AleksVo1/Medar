'use strict';
const {test} = require('node:test');
const assert = require('node:assert/strict');
const {handlerFactory} = require('../api/medar-settings');
const {readPaymentMode, sandboxConfiguration} = require('../server/medar-payment-settings');
const origin = 'https://shop.example.org';
const env = {
  MEDAR_ORIGINS:origin, MEDAR_CHECKOUT_ORIGIN:origin, SUPABASE_URL:'https://demo.supabase.co',
  SUPABASE_PUBLISHABLE_KEY:'sb_publishable_fixture', MEDAR_DB_SECRET_KEY:'sb_secret_fixture',
  MEDAR_WFP_TEST_SECRET:'ignored-environment-fixture', MEDAR_OWNER_IDS:'11111111-1111-4111-8111-111111111111'
};
const owner = {id:env.MEDAR_OWNER_IDS,email_confirmed_at:'2026-12-17'};
const headers = {origin,'content-type':'application/json',cookie:'__Host-medar-session=a.b.c'};
const url = '/api/medar-settings?section=payment';
const testLogin='offline-login';
const syntheticOnly = pair => pair?.login===testLogin && ['offline-fixture-only','offline-restored-value','offline-recovery-fixture',
  'not-an-actual-secret-for-rozetkapay','synthetic-fixture-string'].includes(pair.password);
const initialCredentials=()=>Object.fromEntries(['wayforpay','hutko','rozetkapay'].map(provider=>[provider,{provider,revision:1,envelope:null}]));
async function send({method='GET',opts={},config=env,identity=owner,respond,vaultUnavailable=false,credentials=initialCredentials(),verifyFixture=syntheticOnly}={}) {
  const calls=[];
  const res={headers:{},setHeader(k,v){this.headers[k]=v;},end(s){this.data=JSON.parse(s);}};
  const req={url,method,headers,...opts};
  await handlerFactory(config,async (raw,o) => {
    const u = new URL(raw);
    calls.push({u,o});
    if (u.pathname === '/auth/v1/user') return Response.json(identity);
    if (u.pathname==='/rest/v1/medar_payment_credentials') {
      if(vaultUnavailable)return new Response('',{status:503});
      const provider=u.searchParams.get('provider')?.slice(3);
      if(o.method==='PATCH'){
        if ('eq.'+credentials[provider].revision!==u.searchParams.get('revision'))return Response.json([]);
        credentials[provider]={...credentials[provider],...JSON.parse(o.body)};
        return Response.json([credentials[provider]]);
      }
      return Response.json(provider?[credentials[provider]]:Object.values(credentials));
    }
    if (u.pathname==='/rest/v1/rpc/medar_card_rozetka_ready_v1') return Response.json(true);
    if (respond) return respond(u,o);
    if (['/rest/v1/rpc/medar_card_catalog_ready_v1','/rest/v1/rpc/medar_card_catalog_ready_v2'].includes(u.pathname)) return Response.json(true);
    if (o.method === 'PATCH') return Response.json([JSON.parse(o.body)]);
    return Response.json([{mode:'sandbox',revision:1}]);
  },verifyFixture ?? undefined)(req,res);
  return {status:res.statusCode,data:res.data,calls,headers:res.headers};
}
const change = (mode,revision=1) => ({method:'PATCH',opts:{body:{mode,revision}}});

async function configuredRows(){
  const records=initialCredentials();
  const result=await send({...providerChange('rozetkapay','set',1,'offline-fixture-only'),credentials:records});
  assert.equal(result.status,200);
  return records;
}

test('owner sees only RozetkaPay status; an unused vault and environment key cannot activate payments',async()=>{
  const res=await send();
  assert.equal(res.status,200);
  assert.deepEqual(res.data,{mode:'sandbox',revision:1,readiness:{sandbox:'not_configured',live:'disabled',missing:['test_key']},
    credentials:{rozetkapay:{configured:false,source:'none',revision:1}}});
  assert.equal(res.headers['Cache-Control'],'no-store');
  assert.equal(res.calls.length,3);
  assert.ok(res.calls.every(c=>c.u.hostname==='demo.supabase.co'));
  assert.equal(res.calls.find(c=>c.u.pathname.endsWith('medar_payment_credentials')).u.searchParams.get('provider'),'eq.rozetkapay');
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
    assert.equal(dual.status,403);assert.equal(dual.calls.length,0);
  }
});
test('owner may disable or enable sandbox through revision-checked PATCH',async()=>{
  for(const mode of ['off','sandbox']){
    const res=await send({...change(mode,6),credentials:await configuredRows()});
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
test('safe status differentiates environment, missing schema, shared catalog and service availability',async()=>{
  const off=await send({config:{...env,MEDAR_CHECKOUT_MODE:'off'}});
  assert.deepEqual(off.data.readiness,{sandbox:'not_configured',live:'disabled',missing:['checkout_mode']});
  for (const [mock,sandbox,missing] of [[new Response('unexpected secret',{status:404}),'not_configured',['schema']],
      [Response.json(false),'not_configured',['catalog']],[new Response('outage',{status:503}),'unavailable',[]]]) {
    const res=await send({credentials:await configuredRows(),respond:u=>u.pathname.includes('/rpc/')?mock:Response.json([{mode:'sandbox',revision:3}])});
    assert.deepEqual(res.data.readiness,{sandbox,missing,live:'disabled'});
  }
});
test('enable requires readiness, disable still works if card readiness is down, stale revision is rejected',async()=>{
  const mock = (u,o) => u.pathname.includes('/rpc/') ? new Response('outage',{status:503}) : Response.json([JSON.parse(o.body)]);
  const refused=await send({...change('sandbox'),credentials:await configuredRows(),respond:mock});
  assert.equal(refused.status,409);assert.equal(refused.data.error,'not_ready');assert.equal(refused.calls.filter(c=>c.o.method==='PATCH').length,0);
  const disabled=await send({...change('off'),credentials:await configuredRows(),respond:mock});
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

const providerChange=(provider,operation,revision,secret) => ({method:'PATCH',opts:{body:{
  provider,operation,revision,...(secret!==undefined?{login:testLogin,password:secret}:{})
}}});

test('owner stores only a write-only RozetkaPay key, encrypted with a new nonce and optimistic locking',async()=>{
  const records=initialCredentials();
  const value='not-an-actual-secret-for-rozetkapay';
  const a=await send({...providerChange('rozetkapay','set',1,value),credentials:records});
  assert.equal(a.status,200);
  assert.deepEqual(a.data.credentials,{rozetkapay:{configured:true,source:'admin',revision:2}});
  const db=a.calls.find(c=>c.o.method==='PATCH');
  assert.equal(db.u.pathname,'/rest/v1/medar_payment_credentials');
  assert.equal(db.u.searchParams.get('provider'),'eq.rozetkapay');
  assert.equal(db.u.searchParams.get('revision'),'eq.1');
  const body=JSON.parse(db.o.body);
  assert.match(body.envelope,/^v1\.[A-Za-z0-9_-]{16}\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]{22}$/);
  assert.doesNotMatch(JSON.stringify(a.data),/envelope|not-an-actual|offline-fixture/);
  assert.ok(!JSON.stringify(a.calls).includes(value));
  assert.equal((await send({...providerChange('rozetkapay','set',1,value),credentials:records})).status,409);
  const b=await send({...providerChange('rozetkapay','set',2,value),credentials:records});
  assert.equal(b.status,200);
  assert.notEqual(records.rozetkapay.envelope.split('.')[1],body.envelope.split('.')[1]);
  // Legacy rows are neither selected, mutated nor returned.
  assert.deepEqual(records.hutko,initialCredentials().hutko);
  assert.deepEqual(records.wayforpay,initialCredentials().wayforpay);
  assert.ok(!JSON.stringify(a.calls).includes(testLogin));
});

test('clear removes the saved key, prevents enabling, and never falls back to an environment secret',async()=>{
  const credentials=await configuredRows();
  const cleared=await send({...providerChange('rozetkapay','clear',2),credentials});
  assert.equal(cleared.status,200);
  assert.deepEqual(cleared.data.credentials.rozetkapay,{configured:false,source:'none',revision:3});
  assert.equal(credentials.rozetkapay.envelope,null);
  assert.deepEqual(cleared.data.readiness.missing,['test_key']);
  const blocked=await send({...change('sandbox'),credentials});
  assert.equal(blocked.status,409);
  assert.equal(blocked.calls.filter(c=>c.o.method==='PATCH').length,0);
  const restored=await send({...providerChange('rozetkapay','set',3,'offline-restored-value'),credentials});
  assert.equal(restored.status,200);
  assert.equal(restored.data.readiness.sandbox,'ready');
});

test('vault encryption binds deployment, provider and revision; damaged/old secrets never fall back',async()=>{
  const {readRozetkaCredentials}=require('../server/medar-payment-credentials');
  const credentials=await configuredRows();
  const hold='offline-fixture-only';
  const original={...credentials.rozetkapay};
  const lookup=(raw,o)=>Response.json([credentials[new URL(raw).searchParams.get('provider').slice(3)]]);
  assert.deepEqual(await readRozetkaCredentials(env,lookup,syntheticOnly),{login:testLogin,password:hold});
  assert.equal(await readRozetkaCredentials({...env,MEDAR_DB_SECRET_KEY:'sb_secret_rotated_fixture'},lookup,syntheticOnly),null);
  assert.equal(await readRozetkaCredentials({...env,SUPABASE_URL:'https://alternate.supabase.co'},lookup,syntheticOnly),null);

  credentials.rozetkapay={...original,provider:'hutko'};
  assert.equal(await readRozetkaCredentials(env,lookup,syntheticOnly),null);
  credentials.rozetkapay={...original,revision:3};
  assert.equal(await readRozetkaCredentials(env,lookup,syntheticOnly),null);
  credentials.rozetkapay={...original,envelope:original.envelope.replace(/(^v1\.)(.)/,(_,p,v)=>p+(v==='a'?'b':'a'))};
  assert.equal(await readRozetkaCredentials(env,lookup,syntheticOnly),null);
  assert.equal(await readRozetkaCredentials(env,()=>new Response('',{status:503}),syntheticOnly),null);
  const corrupted=await send({credentials});
  assert.deepEqual(corrupted.data.credentials.rozetkapay,{configured:false,source:'admin',revision:2});
  const recovered=await send({...providerChange('rozetkapay','set',2,'offline-recovery-fixture'),credentials});
  assert.equal(recovered.status,200);
  assert.deepEqual(await readRozetkaCredentials(env,lookup,syntheticOnly),{login:testLogin,password:'offline-recovery-fixture'});
});

test('rejects unsupported providers, invalid credentials and unauthorized edits',async()=>{
  for (const request of [providerChange('other','set',1,'synthetic-fixture-string'),providerChange('rozetkapay','set',1,'short'),
    providerChange('hutko','set',1,'synthetic-fixture-string'),providerChange('hutko','clear',1),
    providerChange('rozetkapay','set',1,'value with spaces or newlines'),providerChange('rozetkapay','set',1),
    providerChange('rozetkapay','clear',1,'do-not-store'),providerChange('rozetkapay','set',0,'synthetic-fixture-string'),
    {method:'PATCH',opts:{body:{mode:'sandbox',provider:'rozetkapay',secret:'synthetic-fixture-string',revision:1}}}]) {
    const result=await send(request);
    assert.equal(result.status,400);
    assert.equal(result.calls.filter(c=>c.o.method==='PATCH').length,0);
  }
  const action=providerChange('rozetkapay','set',1,'synthetic-fixture-string');
  const seller=await send({...action,identity:{...owner,id:'22222222-2222-4222-8222-222222222222'}});
  assert.equal(seller.status,403); assert.equal(seller.calls.filter(c=>c.o.method==='PATCH').length,0);
  const cross=await send({...action,opts:{...action.opts,headers:{...headers,origin:'https://elsewhere.invalid'}}});
  assert.equal(cross.status,403); assert.equal(cross.calls.length,0);
});

test('readiness uses the same CRM-versioned RPC as catalog checkout',async()=>{
  const result=await send({config:{...env,MEDAR_CRM_PICKUP_ENABLED:'true'},credentials:await configuredRows()});
  assert.equal(result.data.readiness.sandbox,'ready');
  assert.ok(result.calls.some(c=>c.u.pathname.endsWith('/medar_card_catalog_ready_v2')));
});

test('owner can read and disable sandbox even when credential storage is unavailable', async()=>{
  const status=await send({vaultUnavailable:true});
  assert.equal(status.status,200);
  assert.deepEqual(status.data,{mode:'sandbox',revision:1,readiness:{sandbox:'unavailable',live:'disabled',missing:[]}});
  const disabled=await send({...change('off',status.data.revision),vaultUnavailable:true});
  assert.equal(disabled.status,200); assert.equal(disabled.data.mode,'off');
  const cannotEnable=await send({...change('sandbox'),vaultUnavailable:true});
  assert.equal(cannotEnable.status,503); assert.equal(cannotEnable.calls.filter(c=>c.o.method==='PATCH').length,0);
});


test('deployed validation rejects a plausible non-fixture key and does not trust its old encrypted record',async()=>{
  const credentials=await configuredRows();
  const officialCheck=null; // no synthetic fixture bypass
  const status=await send({credentials,verifyFixture:officialCheck});
  assert.equal(status.status,200);
  assert.deepEqual(status.data.credentials.rozetkapay,{configured:false,source:'admin',revision:2});
  assert.deepEqual(status.data.readiness.missing,['test_key']);
  const save=await send({...providerChange('rozetkapay','set',2,'wrong-key-plausible-format'),credentials,verifyFixture:officialCheck});
  assert.equal(save.status,400);
  assert.equal(save.calls.filter(c=>c.o.method==='PATCH').length,0);
  assert.equal(credentials.rozetkapay.revision,2);
});
