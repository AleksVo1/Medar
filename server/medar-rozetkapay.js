'use strict';
const {createHash,timingSafeEqual} = require('node:crypto');
const endpoint='https://api-epdev.rozetkapay.com/api/payments/v1';
const idPattern=/^[A-Za-z0-9_-]{1,128}$/;
const refPattern=/^MD[0-9a-f]{32}$/;
class GatewayError extends Error { constructor(code){super('Sandbox gateway unavailable'); this.code=code;} }
const stop=code=>{throw new GatewayError(code);};
const diagnostic=e=>e instanceof GatewayError?e.code:null;
function validInvoiceUrl(value){
  if(typeof value!=='string'||value.length>1024||/[\u0000-\u0020\u007f]/.test(value)||!/^https:\/\/pay\.rozetkapay\.com\/[^\s\\#]+$/.test(value))return false;
  try {const u=new URL(value); return u.origin==='https://pay.rozetkapay.com' && u.pathname!=='/' && !u.pathname.startsWith('//') && !u.username && !u.password;}catch{return false;}
}
function minor(value){
  if(typeof value!=='number'&&typeof value!=='string')return null;
  const m=/^(0|[1-9]\d{0,4})(?:\.(\d{1,2})0*)?$/.exec(String(value));
  return m?Number(m[1])*100+Number((m[2]||'').padEnd(2,'0')):null;
}
function totals(order) {
  return typeof order?.reference==='string'&&refPattern.test(order.reference)&&Number.isSafeInteger(order.amountKop)&&order.amountKop>0&&order.amountKop<=1000000;
}
function statusOf(o,data){
  if(!totals(o)||!data||data.id!==o.paymentId||data.external_id!==o.reference||data.currency!=='UAH'||minor(data.amount)!==o.amountKop)
    stop('status_order_mismatch');
  const refunded=minor(data.amount_refunded??0),canceled=minor(data.amount_canceled??0);
  if(refunded===null||canceled===null||typeof data.purchased!=='boolean') stop('status_response_unverified');
  if(data.refunded || data.canceled || refunded>0 || canceled>0) {
    if((data.refunded===true && refunded===o.amountKop && !canceled) ||
       (data.canceled===true && canceled===o.amountKop && !refunded)) return 'reversed';
    stop('status_response_unverified'); // no invented status for partial/ambiguous refund
  }
  const tx=data.purchase_details;
  if(!Array.isArray(tx)) stop('status_response_unverified');
  if(data.purchased===true){
    if(!tx.some(t=>t && t.status==='success' && t.status_code==='transaction_successful' &&
      t.currency==='UAH' && minor(t.amount)===o.amountKop))stop('status_response_unverified');
    return 'paid';
  }
  if(!tx.length || tx.some(t=>t?.status==='pending'||t?.status==='init')) return 'pending';
  if(tx.every(t=>t?.status==='failure')) return tx.every(t=>t.status_code==='session_expired')?'expired':'failed';
  stop('status_response_unverified');
}
const b64urlPadded=bytes=>bytes.toString('base64').replace(/\+/g,'-').replace(/\//g,'_');
function gateway({login,password},request){
  const headers={Authorization:'Basic '+Buffer.from(login+':'+password).toString('base64'),Accept:'application/json'};
  async function call(path,body){
    let r;
    try{r=await request(endpoint+path,{method:body?'POST':'GET',headers:body?{...headers,'Content-Type':'application/json'}:headers,
      ...(body?{body:JSON.stringify(body)}:{}),cache:'no-store',redirect:'error',signal:AbortSignal.timeout(5500)});}
    catch{stop('gateway_unreachable');}
    if(!r.ok)stop(r.status===401||r.status===403?'gateway_access_denied':r.status>=500||r.status===429?'gateway_unreachable':'gateway_request_rejected');
    let d; try{d=await r.json();}catch{stop('gateway_response_invalid');}
    if(!d||typeof d!=='object'||Array.isArray(d))stop('gateway_response_invalid');
    return d;
  }
  async function create(o,callbackUrl,resultUrl){
    if(!totals(o)||!Array.isArray(o.lines)||!o.lines.length||o.lines.length>21||
      !o.lines.every(l=>l&&Number.isSafeInteger(l.quantity)&&l.quantity>=1&&l.quantity<=99&&Number.isSafeInteger(l.priceKop)&&l.priceKop>0)||
      o.lines.reduce((a,l)=>a+l.quantity*l.priceKop,0)!==o.amountKop)stop('invoice_data_invalid');
    const ttl=Math.floor((o.ttlSeconds??900)/60);
    if(ttl<1||ttl>15)stop('invoice_data_invalid');
    const d=await call('/new',{external_id:o.reference,mode:'hosted',amount:o.amountKop/100,currency:'UAH',confirm:true,
      checkout_ttl:ttl,callback_url:callbackUrl,result_url:resultUrl});
    if(d.is_success!==true||d.external_id!==o.reference||typeof d.id!=='string'||!idPattern.test(d.id)||
      d.action_required!==true||d.action?.type!=='url')stop('gateway_response_invalid');
    if(!validInvoiceUrl(d.action.value))stop('gateway_link_rejected');
    return {url:d.action.value,id:d.id};
  }
  async function check(o){if(!totals(o)||!idPattern.test(o.paymentId||''))stop('status_order_invalid');
    return statusOf(o,await call('/info?external_id='+encodeURIComponent(o.reference)));}
  function verify(raw,sig){
    if(!Buffer.isBuffer(raw)||typeof sig!=='string'||!/^[A-Za-z0-9_-]{27}=$/.test(sig))return null;
    // Exact wire bytes, and padded URL-safe base64 at both layers per the callback guide.
    const expected=b64urlPadded(createHash('sha1').update(password+b64urlPadded(raw)+password,'utf8').digest());
    if(!timingSafeEqual(Buffer.from(expected),Buffer.from(sig)))return null;
    try{const d=JSON.parse(raw.toString('utf8'));
      if(!refPattern.test(d?.external_id||'')||!idPattern.test(d?.id||''))return null;
      return {reference:d.external_id,id:d.id,terminal:['success','failure'].includes(d.details?.status)};
    } catch {return null;}
  }
  return {create,check,verify};
}
module.exports={gateway,validInvoiceUrl,diagnostic};
