'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const {handlerFactory}=require('../api/medar-products-admin');
const owner='10000000-1111-4111-8111-100000000001',seller='20000000-2222-4222-8222-200000000002';
const host='medarstore.vercel.app',origin='https://'+host,db='https://fixture.supabase.co';
const cookie='__Host-medar-session=fixture.token.sig';
const milk={productId:'prom-1',revision:7,published:true,salesUnit:'kilogram',stockQuantityMilli:2500,availableUnits:0,reservedUnits:2,issuedUnits:1};
const hidden={...milk,productId:'prom-2',published:false,availableUnits:null};
const unknown={...milk,productId:'prom-3',stockQuantityMilli:null,availableUnits:null,reservedUnits:0,issuedUnits:0};
const fresh={...milk,productId:'prom-4',reservedUnits:0,issuedUnits:0,availableUnits:2};
const snapshot={snapshotAt:'2026-12-18T20:00:00.004567+00:00',mode:'sandbox',rows:[milk,hidden,unknown,fresh]};
const q=(ids=['prom-1','prom-2','prom-3','prom-4'])=>'?'+new URLSearchParams({action:'stock',ids:ids.join(',')});
function fixture({env={},identity=owner,confirmed=true,status=200,data=snapshot}={}){
 const settings={VERCEL_ENV:'production',SUPABASE_URL:db,SUPABASE_PUBLISHABLE_KEY:'sb_publishable_fixture',
  MEDAR_DB_SECRET_KEY:'sb_secret_fixture',MEDAR_OWNER_IDS:owner,MEDAR_SELLER_IDS:seller,MEDAR_CRM_PICKUP_ENABLED:'true',...env};
 const calls=[];
 const handler=handlerFactory(settings,async(url,options)=>{
  calls.push({url,options});
  if(url===db+'/auth/v1/user')return Response.json({id:identity,email_confirmed_at:confirmed?'2026-01-01':null});
  assert.equal(url,db+'/rest/v1/rpc/medar_products_stock_snapshot_v1');
  return Response.json(data,{status});
 });
 return {calls,async hit(query=q(),headers={},method='GET'){
  const res={headers:{},setHeader(k,v){this.headers[k]=v;},end(s){this.body=JSON.parse(s);}};
  await handler({url:'/api/medar-products-admin'+query,method,headers:{host,cookie,origin,...headers}},res);
  assert.equal(res.headers['Cache-Control'],'private, no-store');
  return res;
 }};
}

test('owner-only stock contract returns the atomic timing, revision and quantity allowlist',async()=>{
 const f=fixture({data:{...snapshot,private:'redact',rows:snapshot.rows.map(r=>({...r,costMinor:123,contact:'redact'}))}});
 const out=await f.hit();assert.equal(out.statusCode,200);assert.deepEqual(out.body,snapshot);
 assert.equal(out.headers.Vary,'Cookie, Origin');
 assert.equal(out.headers['X-Robots-Tag'],'noindex, nofollow');
 assert.deepEqual(JSON.parse(f.calls[1].options.body),{p_ids:['prom-1','prom-2','prom-3','prom-4']});
 assert.equal(f.calls[1].options.method,'POST');
});

test('snapshot is limited to 1–50 canonical distinct IDs; no POST or cross-origin read',async()=>{
 const f=fixture();
 const tooMany=Array.from({length:51},(_,i)=>'prom-'+(i+1));
 for(const bad of [q([]),q(['legacy']),q(['prom-1','prom-1']),q(tooMany),
   q()+ '&ids=prom-1',q()+'&action=stock',q()+'&extra=1','?action=stock']){
   assert.equal((await f.hit(bad)).statusCode,400);
 }
 assert.equal((await f.hit(q(),{origin:'https://example.invalid'})).statusCode,403);
 assert.equal((await f.hit(q(),{'sec-fetch-site':'cross-site'})).statusCode,403);
 assert.equal((await f.hit(q(),{},'PATCH')).statusCode,405);assert.equal(f.calls.length,0);
 const fifty=Array.from({length:50},(_,i)=>'prom-'+String(i+1).padStart(24,'0'));
 const valid=fixture({data:{...snapshot,rows:[]}});
 assert.equal((await valid.hit(q(fifty))).statusCode,200);
 assert.equal(JSON.parse(valid.calls[1].options.body).p_ids.length,50);
});

test('no inventory RPC reachable by seller, overlap, unauthenticated or paused environment',async()=>{
 for(const probe of [
  {o:{identity:seller},code:403},{o:{confirmed:false},code:403},{o:{env:{MEDAR_SELLER_IDS:owner}},code:403},
  {o:{},headers:{cookie:''},code:403},{o:{env:{MEDAR_CHECKOUT_MODE:'live'}},code:503},
  {o:{env:{MEDAR_CRM_PICKUP_ENABLED:'false'}},code:503},{o:{env:{MEDAR_CRM_PICKUP_DISABLED:'true'}},code:503},
  {o:{env:{MEDAR_COD_TEST_DISABLED:'true'}},code:503}]){
   const f=fixture(probe.o);assert.equal((await f.hit(q(),probe.headers)).statusCode,probe.code);
   assert.ok(f.calls.every(c=>c.url.endsWith('/auth/v1/user')));
 }
});

test('only PGRST202 can fall back; invalid numbers, nonmember rows and SQL readiness fail closed',async()=>{
 const absent=fixture({status:404,data:{code:'PGRST202',private:'redact'}});
 const old=await absent.hit();assert.equal(old.statusCode,404);assert.deepEqual(old.body,{error:'not_found'});
 for(const f of [
  fixture({status:404,data:{code:'unknown'}}),fixture({status:503}),
  ...[{error:'unavailable'},{...snapshot,snapshotAt:'invalid'},{...snapshot,rows:[milk,milk]},
    {...snapshot,rows:[{...milk,productId:'prom-99'}]},{...snapshot,rows:[{...milk,revision:0}]},
    {...snapshot,rows:[{...hidden,availableUnits:0}]},{...snapshot,rows:[{...unknown,availableUnits:0}]},
    {...snapshot,rows:[{...milk,availableUnits:1}]},{...snapshot,rows:[{...milk,reservedUnits:-1}]}]
    .map(data=>fixture({data}))]){
   const r=await f.hit();assert.equal(r.statusCode,503);assert.deepEqual(r.body,{error:'unavailable'});
 }
});
