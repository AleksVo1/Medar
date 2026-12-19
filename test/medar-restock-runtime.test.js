'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const {handlerFactory}=require('../api/medar-catalog');
const {protectedFields}=require('../server/restock-email.cjs');
const {runRestockCycle}=require('../server/medar-restock-runtime');
const origin='https://medarstore.vercel.app',db='https://fixture.supabase.co',sku='prom-940001',email='Fixture@EXAMPLE.test';
const verify='a'.repeat(43),cancel='b'.repeat(43),eventId='11111111-1111-4111-8111-111111111111',lease='11111111-1111-4111-8111-222222222222';
const approvedFixtures={verify:{subject:'Fixture only!',text:'{productName} {confirmLink} {cancelLink}'},restock:{subject:'Synthetic!',text:'{productName} {productLink} {cancelLink}'}};
function fixture(settings={}){
 const env={VERCEL:'1',VERCEL_ENV:'production',SUPABASE_URL:db,MEDAR_DB_SECRET_KEY:'sb_secret_fixture',
  MEDAR_RESTOCK_ORIGIN:origin,MEDAR_RESTOCK_EMAIL_ENABLED:'true',MEDAR_RESTOCK_SENDER_ATTESTED:'true',
  MEDAR_RESTOCK_SEAL_KEY:'11'.repeat(32),MEDAR_RESTOCK_INDEX_KEY:'22'.repeat(32),MEDAR_RESTOCK_RESEND_KEY:'re_fixturefixture',
  MEDAR_RESTOCK_FROM:'sender@example.test',MEDAR_RESTOCK_APPROVED_COPY_JSON:JSON.stringify(approvedFixtures),...settings};
 const privacy=protectedFields({sealKey:Buffer.from('11'.repeat(32),'hex'),indexKey:Buffer.from('22'.repeat(32),'hex')});
 const mock={status_v1:{availability:'out_of_stock',ready:true},intake_v1:'accepted',consume_v1:true,cleanup_v1:true,
  heartbeat_v1:true,claim_v1:null,may_send_v1:true,finish_v1:true},calls=[],mails=[];
 let providerResult=()=>Response.json({id:'synthetic-only'});
 const request=async(url,req)=>{
  if(url==='https://api.resend.com/emails'){
   mails.push({url,body:JSON.parse(req.body),key:req.headers['Idempotency-Key']});
   return providerResult();
  }
  assert.ok(url.startsWith(db+'/rest/v1/rpc/medar_restock_'),'No network, DNS, Vercel, real auth or external calls.');
  const action=url.slice((db+'/rest/v1/rpc/medar_restock_').length),args=JSON.parse(req.body);
  calls.push({action,args});return mock[action]===undefined?new Response(null,{status:404}):Response.json(typeof mock[action]==='function'?mock[action](args):mock[action]);
 };
 const driver=handlerFactory(env,request);
 const hit=async (action,body,override={})=>{
  const res={headers:{},setHeader(k,v){this.headers[k]=v;},end(s){this.body=JSON.parse(s);}};
  await driver({method:body?'POST':'GET',url:'/api/medar-catalog?action='+action,body,
   headers:{origin,'content-type':'application/json','x-vercel-forwarded-for':'192.0.2.4'},...override},res);
  return res;
 };
 const offer=(productId=sku)=>hit('restock&productId='+productId);
 const submit=(extra={})=>hit('restock-subscribe',{productId:sku,email},extra);
 const job=(kind='verify')=>({sku,eventId,kind,firstAttemptMs:Date.now()-100,lease,productName:'Fixture product',envelope:privacy.seal(sku,{address:'Fixture@example.test',verify,cancel})});
 const once=(kind='verify')=>{let called=false;mock.claim_v1=()=>called?null:(called=true,job(kind));};
 const run=(probe=async({profile})=>({ready:true,profile,checkedAtMs:Date.now()}))=>runRestockCycle({env,request,checkLiveProvider:probe});
 return {env,privacy,mock,calls,mails,hit,offer,submit,job,run,once,prepareResult:r=>providerResult=r};
}
test('default-off and no live health means hide and no provider, even with mere flag or missing copy',async()=>{
 for(const settings of [{MEDAR_RESTOCK_EMAIL_ENABLED:undefined},{MEDAR_RESTOCK_EMAIL_DISABLED:'true'},{MEDAR_RESTOCK_SENDER_ATTESTED:undefined},
   {MEDAR_RESTOCK_APPROVED_COPY_JSON:undefined},{MEDAR_RESTOCK_APPROVED_COPY_JSON:JSON.stringify({verify:{subject:'fixture',text:'fake'},restock:{subject:'fixture',text:'fake'}})},
   {MEDAR_RESTOCK_SEAL_KEY:'short'},{VERCEL_ENV:'preview'}]){
  const f=fixture(settings),res=await f.offer();
  assert.equal(res.statusCode,200);
  assert.deepEqual(res.body,{productId:sku,availability:'unknown',subscriptionAvailable:false});
  assert.equal((await f.submit()).statusCode,503);assert.equal(f.mails.length,0);
 }
 const f=fixture();f.mock.status_v1.ready=false;
 assert.equal((await f.offer()).body.subscriptionAvailable,false);assert.equal((await f.submit()).statusCode,503);
 assert.ok(f.calls.every(x=>x.action==='status_v1'));assert.deepEqual(f.mails,[]);
});
test('authorize one canonical SKU and exact same-origin JSON plus trusted address; no info on scope/recipient',async()=>{
 const f=fixture();const a=await f.offer();
 assert.equal(a.body.subscriptionAvailable,true);assert.equal(a.headers['Cache-Control'],'private, no-store');assert.equal(a.headers['Referrer-Policy'],'no-referrer');
 assert.equal((await f.offer('local-SKU')).statusCode,400);
 assert.equal((await f.hit('restock&productId='+sku+'&productId='+sku)).statusCode,400);
 assert.equal((await f.submit({headers:{origin:'https://outside.invalid','content-type':'application/json'}})).statusCode,403);
 assert.equal((await f.submit({headers:{origin,'content-type':'application/json','x-forwarded-for':'192.0.2.4'}})).statusCode,503);
 assert.equal((await f.hit('restock-subscribe',{productId:sku,email:'bad email'})).statusCode,400);
 const accepted=await f.submit();
 assert.equal(accepted.statusCode,202);assert.deepEqual(accepted.body,{status:'accepted'});
 const rpc=f.calls.at(-1).args;
 assert.ok(!JSON.stringify(rpc).includes('192.0.2.4'));assert.ok(!JSON.stringify(rpc).includes('Fixture'));
 assert.equal(f.privacy.open(sku,rpc.p_envelope).address,'Fixture@example.test');
 f.mock.intake_v1='repeat';assert.deepEqual((await f.submit()).body,accepted.body);
 f.mock.intake_v1='rate_limited';assert.equal((await f.submit()).statusCode,429);
 f.mock.intake_v1='stock_changed';assert.equal((await f.submit()).statusCode,409);
 assert.equal(f.mails.length,0);
});
test('verify/cancel capability uses distinct purpose; nothing mutates on GET and cancellation survives pause',async()=>{
 const f=fixture();assert.equal((await f.hit('restock-confirm')).statusCode,405);
 assert.equal((await f.hit('restock-confirm',{token:'bad'})).statusCode,400);
 assert.equal((await f.hit('restock-confirm',{token:verify})).body.status,'confirmed');
 const last=f.calls.at(-1);assert.equal(last.args.p_token,f.privacy.digest('verify',verify));
 assert.equal((await f.hit('restock-cancel',{token:cancel})).body.status,'cancelled');
 assert.equal(f.calls.at(-1).args.p_token,f.privacy.digest('cancel',cancel));
 f.mock.consume_v1=false;
 assert.equal((await f.hit('restock-cancel',{token:cancel})).statusCode,410);
 assert.equal((await f.hit('restock-confirm',{token:verify})).statusCode,410);
 const paused=fixture({MEDAR_RESTOCK_EMAIL_DISABLED:'true'});
 assert.equal((await paused.hit('restock-cancel',{token:cancel})).body.status,'cancelled');
 assert.deepEqual(paused.calls.map(x=>x.action),['consume_v1']);
 assert.equal((await paused.hit('restock-confirm',{token:verify})).statusCode,503);assert.equal(f.mails.length,0);
});
test('worker without real positive injected probe executes cleanup only, no intake readiness and no sending path on HTTP',async()=>{
 const f=fixture();f.once('verify');
 assert.equal((await f.run(async({profile})=>({ready:true,profile,checkedAtMs:Date.now()-60_001}))).ready,false);
 assert.deepEqual(f.calls.map(x=>x.action),['cleanup_v1','heartbeat_v1']);assert.equal(f.calls.at(-1).args.p_ready,false);
 assert.equal((await f.run(async()=>true)).ready,false);
 assert.equal((await f.run(async()=>({ready:true,profile:'wrong',checkedAtMs:Date.now()}))).ready,false);
 assert.equal((await f.hit('restock-worker',{})).statusCode,404);
 assert.equal(f.mails.length,0);
});
test('worker simulates immutable verification/restock message, rechecks lease and records provider acceptance',async()=>{
 for(const kind of ['verify','restock']){
  const f=fixture();f.once(kind);
  const stats=await f.run();
  assert.deepEqual(stats,{ready:true,processed:1});
  assert.equal(f.mails.length,1);const item=f.mails[0];
  assert.equal(item.key,'medar-restock/'+kind+'/'+eventId);assert.deepEqual(item.body.to,['Fixture@example.test']);
  assert.ok(item.body.text.includes(origin+'/#/restock/cancel/'+cancel));
  assert.ok(item.body.text.includes(origin+(kind==='verify'?'/#/restock/confirm/'+verify:'/#/product/'+sku)));
  assert.equal(f.calls.find(x=>x.action==='finish_v1').args.p_state,'provider_accepted');
 }
 const f=fixture();f.once();f.mock.may_send_v1=false;
 assert.equal((await f.run()).processed,1);
 assert.equal(f.calls.find(x=>x.action==='finish_v1').args.p_state,'release');
 assert.equal(f.mails.length,0);
});
test('provider ambiguous/failure closes intake; status response and telemetry never claim delivered',async()=>{
 const f=fixture();f.once('restock');
 f.prepareResult(()=>new Response('{}',{status:503}));
 assert.deepEqual(await f.run(),{ready:false,processed:1});
 assert.equal(f.calls.find(x=>x.action==='finish_v1').args.p_state,'ambiguous');
 assert.equal(f.calls.at(-1).action,'heartbeat_v1');assert.equal(f.calls.at(-1).args.p_ready,false);
 assert.equal(f.mails.length,1);
});
