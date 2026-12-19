'use strict';
const { randomBytes, createHmac, createCipheriv, createDecipheriv } = require('node:crypto');
const {domainToASCII}=require('node:url');
const SKU=/^[A-Za-z0-9][A-Za-z0-9_-]{0,95}$/;
const tokenOK=s=>typeof s==='string' && /^[A-Za-z0-9_-]{43}$/.test(s);
const nameOK=s=>typeof s==='string' && SKU.test(s);
const emailAddr=raw=>{
  if(typeof raw!=='string'||raw.length>320||/[\x00-\x1f\x7f]/.test(raw))return null;
  const m=/^([^@\s]{1,64})@([^@\s]+)$/.exec(raw.trim());
  if(!m||!/^[-A-Za-z0-9.!#$%&'*+/=?^_`{|}~]+$/.test(m[1])||/^\.|\.$|\.\./.test(m[1])||!/^[\p{Letter}\p{Number}\p{Mark}.\-]+$/u.test(m[2]))return null;
  const domain=domainToASCII(m[2]).toLowerCase(), parts=domain.split('.');
  if(parts.length<2||parts.some(p=>!/^([a-z0-9]|[a-z0-9][a-z0-9-]{0,61}[a-z0-9])$/.test(p)))return null;
  const email=m[1]+'@'+domain;
  return email.length<=254?email:null;
};
const own=(obj,fields)=>obj&&typeof obj==='object'&&!Array.isArray(obj)&&Object.keys(obj).length===fields.length&&fields.every(k=>Object.hasOwn(obj,k));
const result=(status,body)=>({status,body});
const fail=(status,error)=>result(status,{error});
const ready=(f)=>typeof f==='function'&&f()===true;
const token=()=>randomBytes(32).toString('base64url');

function protectedFields({sealKey,indexKey}){
  if(!Buffer.isBuffer(sealKey)||!Buffer.isBuffer(indexKey)||sealKey.length!==32||indexKey.length!==32||sealKey.equals(indexKey))throw new TypeError('invalid key configuration');
  const digest=(...fields)=>createHmac('sha256',indexKey).update(JSON.stringify(fields)).digest('hex');
  function seal(sku,record){
    const iv=randomBytes(12),c=createCipheriv('aes-256-gcm',sealKey,iv);
    c.setAAD(Buffer.from('medar-email:v1:'+sku)); const ct=Buffer.concat([c.update(JSON.stringify(record),'utf8'),c.final()]);
    return [1,iv.toString('base64url'),ct.toString('base64url'),c.getAuthTag().toString('base64url')].join('.');
  }
  function open(sku,ciphertext){
    const [v,i,x,t]=String(ciphertext).split('.');
    if(v!=='1'||!i||!x||!t)throw new Error('invalid envelope');
    const decipher=createDecipheriv('aes-256-gcm',sealKey,Buffer.from(i,'base64url'),{authTagLength:16});
    decipher.setAAD(Buffer.from('medar-email:v1:'+sku));decipher.setAuthTag(Buffer.from(t,'base64url'));
    const data=JSON.parse(Buffer.concat([decipher.update(Buffer.from(x,'base64url')),decipher.final()]).toString('utf8'));
    if(!data||emailAddr(data.address)!==data.address||!tokenOK(data.verify)||!tokenOK(data.cancel))throw new Error('invalid envelope');
    return data;
  }
  return {digest,seal,open};
}
// Framework-neutral: the existing catalog handler must enforce its own same-origin JSON, bounded
// body parsing, deny CORS, resolve the trusted client bucket, and set no-store/no-referrer.
function createService({store,privacy,canAccept,canDispatch,render,transport,now=Date.now}){
  const dispatchReady=()=>ready(canDispatch)&&typeof transport?.send==='function'&&typeof render==='function'&&typeof privacy?.open==='function'
    &&['claim','maySend','finish'].every(k=>typeof store?.[k]==='function');
  const intakeReady=()=>dispatchReady()&&ready(canAccept)&&['intake','consume','stock'].every(k=>typeof store?.[k]==='function')&&typeof privacy?.seal==='function'&&typeof privacy?.digest==='function';
  async function handle({action,method,body,productId,sameOrigin=false,clientBucket}){
    try{
      if(action==='restock'){
        if(method!=='GET')return fail(405,'method');
        if(!nameOK(productId))return fail(400,'input');
        const observed=await store.stock(productId);
        const availability=['in_stock','out_of_stock'].includes(observed)?observed:'unknown';
        return result(200,{productId,availability,subscriptionAvailable:availability==='out_of_stock'&&intakeReady()});
      }
      if(!['restock-subscribe','restock-confirm','restock-cancel'].includes(action))return fail(404,'not_found');
      if(method!=='POST')return fail(405,'method');
      if(sameOrigin!==true)return fail(403,'origin');
      if(action==='restock-subscribe'){
        if(!intakeReady())return fail(503,'unavailable');
        if(!own(body,['productId','email'])||!nameOK(body.productId))return fail(400,'input');
        const address=emailAddr(body.email);
        if(!address)return fail(400,'input');
        if(typeof clientBucket!=='string'||!clientBucket||clientBucket.length>256)return fail(503,'unavailable');
        const sku=body.productId, verify=token(), cancel=token();
        const state=await store.intake({sku,clientKey:privacy.digest('client',clientBucket),addressKey:privacy.digest('limit-mail',address.toLowerCase()),key:privacy.digest('pair',sku,address),envelope:privacy.seal(sku,{address,verify,cancel}),verifyHash:privacy.digest('verify',verify),cancelHash:privacy.digest('cancel',cancel)});
        if(state==='accepted'||state==='repeat')return result(202,{status:'accepted'});
        return state==='stock_changed'?fail(409,'stock_changed'):state==='rate_limited'?fail(429,'rate_limited'):fail(503,'unavailable');
      }
      if(!own(body,['token'])||!tokenOK(body.token))return fail(400,'invalid_link');
      const verb=action==='restock-cancel'?'cancel':'verify';
      if(verb==='verify'&&(!intakeReady()))return fail(503,'unavailable');
      const updated=await store.consume(verb,privacy.digest(verb,body.token));
      return updated===true?result(200,{status:verb==='verify'?'confirmed':'cancelled'}):fail(410,'invalid_link');
    }catch{return fail(503,'unavailable');}
  }
  // The store supplies immutable delivery identity, name, revision of template and source URL
  // on the first attempt. claim is atomic and rechecks stock/consent/expiry before every attempt.
  async function deliverOne(){
    if(!dispatchReady())return 'disabled';
    const claim=await store.claim();if(!claim)return 'idle';
    const {sku,eventId,kind,firstAttemptMs,lease}=claim;
    const settle=state=>store.finish({eventId,lease,state});
    if(!nameOK(sku)||typeof eventId!=='string'||!SKU.test(eventId)||!['verify','restock'].includes(kind)||
      !Number.isSafeInteger(firstAttemptMs)||firstAttemptMs>now()||now()-firstAttemptMs>=23*3600_000){
      await settle('review');return 'review'; // never re-send ambiguous delivery after provider window
    }
    let msg;
    try{
      const rec=privacy.open(sku,claim.envelope);
      const copy=render(claim,{verify:rec.verify,cancel:rec.cancel}); // frozen/approved version only
      if(!copy||typeof copy.text!=='string'||!copy.text||copy.text.length>12000||typeof copy.subject!=='string'||!copy.subject||copy.subject.length>200||/[\r\n]/.test(copy.subject))throw Error();
      msg={to:rec.address,subject:copy.subject,text:copy.text,idempotencyKey:'medar-restock/'+kind+'/'+eventId};
    }catch{await settle('review');return 'review';}
    // CAS guards lease and checks cancellation again after rendering. Provider acceptance ≠ inbox delivery.
    if(!dispatchReady()||await store.maySend({eventId,lease})!==true){await settle('release');return 'skipped';}
    let state;
    try{const sent=await transport.send(msg);state=sent?.accepted===true?'provider_accepted':sent?.permanent===true?'review':sent?.ambiguous===true?'ambiguous':'retry';}
    catch{state='ambiguous';}
    await settle(state);return state;
  }
  return {handle,deliverOne};
}
module.exports={emailAddr,protectedFields,createService};
