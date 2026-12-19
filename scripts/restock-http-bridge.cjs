'use strict';
// Test fixture only: the actual HTTP handler runs with injected localhost-independent
// RPC responses and test keys. There is no transport and no network request implementation.
const assert=require('node:assert/strict');
const {createInterface}=require('node:readline');
const {handlerFactory}=require('../api/medar-catalog');
const {protectedFields}=require('../server/restock-email.cjs');
const site='https://medar.invalid',db='https://fixture.supabase.co';
const sealKey=Buffer.alloc(32,17),indexKey=Buffer.alloc(32,34),privacy=protectedFields({sealKey,indexKey});
const candidate={
 MEDAR_ORIGINS:site,VERCEL:'1',VERCEL_ENV:'production',SUPABASE_URL:db,MEDAR_DB_SECRET_KEY:'sb_secret_fixture',
 MEDAR_RESTOCK_ORIGIN:site,MEDAR_RESTOCK_EMAIL_ENABLED:'true',MEDAR_RESTOCK_SENDER_ATTESTED:'true',
 MEDAR_RESTOCK_SEAL_KEY:sealKey.toString('hex'),MEDAR_RESTOCK_INDEX_KEY:indexKey.toString('hex'),
 MEDAR_RESTOCK_RESEND_KEY:'re_fixturefixture',MEDAR_RESTOCK_FROM:'fixture@example.invalid',
 MEDAR_RESTOCK_APPROVED_COPY_JSON:JSON.stringify({
   verify:{subject:'Fixture verify',text:'{productName} {confirmLink} {cancelLink}'},
   restock:{subject:'Fixture restock',text:'{productName} {productLink} {cancelLink}'}
 })
};
let state;const rows=new Map();
async function upstream(url,options){
 const prefix=db+'/rest/v1/rpc/medar_restock_';
 assert.ok(url.startsWith(prefix),'Fixture never reaches a mail provider or real data');
 const rpc=url.slice(prefix.length),p=JSON.parse(options.body);
 if(rpc==='status_v1')return Response.json({availability:p.p_sku==='prom-2'?state.stock:'unknown',ready:state.ready});
 if(rpc==='intake_v1'){
  assert.equal(p.p_sku,'prom-2');
  assert.ok(!JSON.stringify(p).includes('@')&&!JSON.stringify(p).includes('192.0.2.'));
  if(state.intake&&state.intake!=='accepted')return Response.json(state.intake);
  if(rows.has(p.p_pair))return Response.json('repeat');
  rows.set(p.p_pair,p);return Response.json('accepted');
 }
 if(rpc==='consume_v1'){
  const item=[...rows.values()].find(r=>!r.cancelled&&(p.p_verb==='verify'?!r.confirmed&&p.p_token===r.p_verify:p.p_token===r.p_cancel));
  if(!item)return Response.json(false);
  item[p.p_verb==='verify'?'confirmed':'cancelled']=true;return Response.json(true);
 }
 throw Error('Unexpected fixture RPC');
}
const handler=handlerFactory(candidate,upstream);
async function run(cmd){
 if(cmd.inspect){
   const a=[...rows.values()][0],v=a&&privacy.open(a.p_sku,a.p_envelope);
   return {size:rows.size,confirmed:!!a?.confirmed,cancelled:!!a?.cancelled,verify:v?.verify,cancel:v?.cancel};
 }
 state=cmd.state;
 const res={headers:{},setHeader(k,v){this.headers[k]=v;},end(s){this.body=JSON.parse(s);}};
 await handler({method:cmd.method,url:cmd.url,body:cmd.body,headers:{origin:site,'content-type':'application/json',
   'sec-fetch-site':'same-origin','x-vercel-forwarded-for':'192.0.2.4'}},res);
 assert.equal(res.headers['Cache-Control'],'private, no-store');
 assert.equal(res.headers['Referrer-Policy'],'no-referrer');
 return {status:res.statusCode,body:res.body};
}
(async()=>{for await(const line of createInterface({input:process.stdin})){console.log(JSON.stringify(await run(JSON.parse(line))));}})()
 .catch(e=>{console.error(e.message);process.exitCode=1;});
