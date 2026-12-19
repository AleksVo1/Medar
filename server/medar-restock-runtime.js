'use strict';
const {createHash}=require('node:crypto');
const {isIP}=require('node:net');
const {originsFor}=require('./medar-access');
const {readJsonSource,parseJsonSource}=require('./medar-json-body');
const {emailAddr,protectedFields,createService}=require('./restock-email.cjs');
const {createResendTransport}=require('./restock-resend.cjs');
const canonical=/^(nuts-mix|prom-[0-9]{1,24})$/;
const restockActions=new Map([['restock','GET'],['restock-subscribe','POST'],['restock-confirm','POST'],['restock-cancel','POST']]);
const required={verify:['productName','confirmLink','cancelLink'],restock:['productName','productLink','cancelLink']};
const match=(pattern,x)=>typeof x==='string'&&pattern.test(x);
const debugSafe=()=>({error:'unavailable'});
function transportConfig(env){
 if(env.MEDAR_RESTOCK_EMAIL_ENABLED!=='true'||env.MEDAR_RESTOCK_EMAIL_DISABLED==='true'||
    env.MEDAR_RESTOCK_SENDER_ATTESTED!=='true'||!match(/^re_[A-Za-z0-9_-]{8,}$/,env.MEDAR_RESTOCK_RESEND_KEY)||
    !env.MEDAR_RESTOCK_FROM||emailAddr(env.MEDAR_RESTOCK_FROM)!==env.MEDAR_RESTOCK_FROM)return null;
 let copy;
 try{copy=JSON.parse(env.MEDAR_RESTOCK_APPROVED_COPY_JSON);}catch{return null;}
 if(!copy||typeof copy!=='object'||Object.keys(copy).length!==2)return null;
 const normalized={};
 for(const [kind,fields] of Object.entries(required)){
  const r=copy[kind];
  if(!r||Object.keys(r).length!==2||!match(/^[^{}\x00-\x1f\x7f]{1,200}$/,r.subject)||
    typeof r.text!=='string'||r.text.length<1||r.text.length>8000||/[\x00-\x08\x0B-\x1F\x7F]/.test(r.text))return null;
  const tokens=[...r.text.matchAll(/\{([A-Za-z]+)\}/g)].map(m=>m[1]);
  if(tokens.length!==fields.length||fields.some(x=>tokens.filter(y=>y===x).length!==1)||
     /[{}]/.test(r.text.replace(/\{[A-Za-z]+\}/g,'')))return null;
  normalized[kind]={subject:r.subject,text:r.text};
 }
 return {key:env.MEDAR_RESTOCK_RESEND_KEY,from:env.MEDAR_RESTOCK_FROM,copy:normalized};
}
function configuration(env){
 const origin=env.MEDAR_RESTOCK_ORIGIN,db=env.SUPABASE_URL?.replace(/\/$/,'');
 const dbKey=env.MEDAR_DB_SECRET_KEY, a=env.MEDAR_RESTOCK_SEAL_KEY,b=env.MEDAR_RESTOCK_INDEX_KEY;
 if(!match(/^https:\/\/[A-Za-z0-9.-]+$/,origin)||!originsFor(env).has(origin)||!match(/^https:\/\/[a-z0-9-]+\.supabase\.co$/,db)||
  !dbKey?.startsWith('sb_secret_')||!match(/^[a-f0-9]{64}$/i,a)||!match(/^[a-f0-9]{64}$/i,b))return null;
 let privacy;
 try{privacy=protectedFields({sealKey:Buffer.from(a,'hex'),indexKey:Buffer.from(b,'hex')});}catch{return null;}
 const delivery=transportConfig(env);
 // The profile binds every lease/outbox item to one exact sender, origin, approved message and provider account/key.
 // No secret enters a browser or a DB row. Credential/template changes need a deliberate drain or suppress old work.
 const profile=delivery?createHash('sha256').update(JSON.stringify(['medar:restock:resend:v1',origin,delivery.key,delivery.from,delivery.copy])).digest('hex'):null;
 return {origin,db,dbKey,privacy,delivery,profile};
}
function makeRpc(config,request){
 return async (name,args)=>{
  const res=await request(config.db+'/rest/v1/rpc/medar_restock_'+name,{
   method:'POST',redirect:'error',signal:AbortSignal.timeout(5000),headers:{apikey:config.dbKey,Accept:'application/json','Content-Type':'application/json'},
   body:JSON.stringify(args)
  });
  if(!res.ok)throw Error('unavailable');
  return res.json();
 };
}
function render(config,claim,tokens){
 const c=config.delivery.copy[claim.kind];
 if(!c||!match(canonical,claim.sku)||typeof claim.productName!=='string'||[...claim.productName].length>200||
  typeof tokens.verify!=='string'||typeof tokens.cancel!=='string')throw Error('invalid message');
 const values={
  productName:claim.productName,
  confirmLink:config.origin+'/#/restock/confirm/'+tokens.verify,
  cancelLink:config.origin+'/#/restock/cancel/'+tokens.cancel,
  productLink:config.origin+'/#/product/'+encodeURIComponent(claim.sku)
 };
 return {subject:c.subject,text:c.text.replace(/\{([A-Za-z]+)\}/g,(_,name)=>values[name])};
}
function trustedClient(env,headers){
 // Only the hosting platform's injected original IP, no attacker-selected fallback.
 // Subnet bucket bounds bursts with one rotating IPv6 prefix.
 if(env.VERCEL!=='1'||env.VERCEL_ENV!=='production')return null;
 const ip=headers['x-vercel-forwarded-for'];
 if(typeof ip!=='string'||ip.length>45||ip!==ip.trim())return null;
 const version=isIP(ip);
 if(version===4)return ip;
 if(version!==6||ip.includes('%'))return null;
 const normalized=new URL('https://['+ip+']/').hostname.slice(1,-1);
 const [a,b]=normalized.split('::'),lo=a.split(':').filter(Boolean),hi=(b??'').split(':').filter(Boolean);
 return (b===undefined?lo:[...lo,...Array(8-lo.length-hi.length).fill('0'),...hi]).slice(0,4).join(':')+'/64';
}
function repository(config,rpc,preflight){
 const profile=config.profile;
 return {
  stock:async()=>preflight?.availability??'unknown',
  intake:async row=>rpc('intake_v1',{p_profile:profile,p_sku:row.sku,p_client:row.clientKey,p_address:row.addressKey,
    p_pair:row.key,p_envelope:row.envelope,p_verify:row.verifyHash,p_cancel:row.cancelHash}),
  consume:async (verb,digest)=>rpc('consume_v1',{p_profile:profile,p_verb:verb,p_token:digest}),
  claim:async()=>rpc('claim_v1',{p_profile:profile}),
  maySend:async v=>rpc('may_send_v1',{p_event:v.eventId,p_lease:v.lease,p_profile:profile}),
  finish:async v=>{
    if(await rpc('finish_v1',{p_event:v.eventId,p_lease:v.lease,p_state:v.state,p_profile:profile})!==true)throw Error('lease not held');
  }
 };
}
function composition(config,rpc,preflight,request,forceWorker=false){
 return createService({store:repository(config,rpc,preflight),privacy:config.privacy,canAccept:()=>preflight?.ready===true,
  canDispatch:()=>!!config.delivery&&(forceWorker||preflight?.ready===true),render:(c,t)=>render(config,c,t),
  transport:config.delivery?createResendTransport({request,apiKey:config.delivery.key,from:config.delivery.from}):null});
}
async function handleRestock({req,res,query,env,request,send}){
 res.setHeader('Cache-Control','private, no-store');
 res.setHeader('Referrer-Policy','no-referrer');
 res.setHeader('X-Robots-Tag','noindex, nofollow');
 res.setHeader('Vary','Origin, Sec-Fetch-Site');
 const action=query.get('action'),method=restockActions.get(action);
 if(req.method!==method){res.setHeader('Allow',method);return send(405,{error:'method'});}
 const sku=query.get('productId');
 if(query.getAll('action').length!==1||query.size!==(method==='GET'?2:1)||(method==='GET'&&!match(canonical,sku)))
   return send(400,{error:'input'});
 const config=configuration(env);
 const hidden=()=>send(200,{productId:sku,availability:'unknown',subscriptionAvailable:false});
 if(method==='GET'&&(!config?.delivery||env.VERCEL!=='1'||env.VERCEL_ENV!=='production'||(req.headers.origin!==undefined&&req.headers.origin!==config.origin)))return hidden();
 if(!config)return send(503,debugSafe());
 if(method==='POST'&&(req.headers.origin!==config.origin||req.headers['sec-fetch-site']==='cross-site'||
  !/^application\/json(?:;|$)/i.test(req.headers['content-type']||'')))return send(403,{error:'origin'});
 if(method==='POST'&&Number(req.headers['content-length'])>1024)return send(413,{error:'size'});
 let body,client=null;
 if(method==='POST'){
  try{
   body=parseJsonSource(await readJsonSource(req,1024),1024);
   if(!body||typeof body!=='object'||Array.isArray(body)||Buffer.byteLength(JSON.stringify(body))>1024)throw Error();
  }catch{return send(400,{error:'input'});}
  if(action==='restock-subscribe'&&!match(canonical,body.productId))return send(400,{error:'input'});
  if(action==='restock-subscribe'&&!(client=trustedClient(env,req.headers)))return send(503,debugSafe());
  if(action!=='restock-cancel'&&(!config.delivery||env.VERCEL!=='1'||env.VERCEL_ENV!=='production'))return send(503,debugSafe());
 }
 const rpc=makeRpc(config,request);
 try{
  const p=action==='restock-cancel'?null:await rpc('status_v1',{p_sku:sku??(action==='restock-subscribe'?body.productId:null),p_profile:config.profile});
  if(p&&(!['unknown','in_stock','out_of_stock'].includes(p.availability)||typeof p.ready!=='boolean'))throw Error();
  const service=composition(config,rpc,p,request);
  const result=await service.handle({action,method,body,productId:sku,sameOrigin:method==='POST',clientBucket:client});
  if(result.status===429)res.setHeader('Retry-After','3600');
  return send(result.status,result.body);
 }catch{return method==='GET'?hidden():send(503,debugSafe());}
}
// Deliberately no HTTP worker action, no import side effect, no scheduler registration.
// Only a trusted private runner may call this with an injected, verified fresh provider health check.
async function runRestockCycle({env,request,checkLiveProvider,budget=4}){
 const config=configuration(env);
 if(!config||typeof request!=='function'||!Number.isInteger(budget)||budget<1||budget>8)
  return {ready:false,processed:0};
 const rpc=makeRpc(config,request);
 await rpc('cleanup_v1',{});
 if(!config.delivery||typeof checkLiveProvider!=='function')return {ready:false,processed:0};
 let healthy=false;
 try{
  const proof=await checkLiveProvider({from:config.delivery.from,profile:config.profile});
  const age=Date.now()-proof?.checkedAtMs;
  healthy=proof?.ready===true&&proof.profile===config.profile&&Number.isSafeInteger(proof.checkedAtMs)&&age>=0&&age<=60_000;
 }catch{/* unavailable */}
 if(!healthy||await rpc('heartbeat_v1',{p_profile:config.profile,p_ready:true})!==true){
  await rpc('heartbeat_v1',{p_profile:config.profile,p_ready:false});
  return {ready:false,processed:0};
 }
 const service=composition(config,rpc,null,request,true);
 try{
  let processed=0;
  for(let i=0;i<budget;i++){
   const result=await service.deliverOne();
   if(result==='idle')return {ready:true,processed};
   processed++;
   if(['review','ambiguous','retry'].includes(result)){
    // Do not leave a falsely healthy intake during uncertain/failed provider responses.
    await rpc('heartbeat_v1',{p_profile:config.profile,p_ready:false});
    return {ready:false,processed};
   }
  }
  return {ready:true,processed};
 }catch{
  await rpc('heartbeat_v1',{p_profile:config.profile,p_ready:false});
  return {ready:false,processed:0};
 }
}
module.exports={restockActions,handleRestock,runRestockCycle};
