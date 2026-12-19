'use strict';
const { emailAddr } = require('./restock-email.cjs');
// Not initialized on import. Inject a verified sender/account and deployment readiness from integration;
// the request implementation is explicit, so standalone tests cannot accidentally call the public API.
function createResendTransport({request,apiKey,from}){
  if(typeof request!=='function'||typeof apiKey!=='string'||!/^re_[A-Za-z0-9_-]{8,}$/.test(apiKey)||!from||emailAddr(from)!==from)throw TypeError('invalid sender configuration');
  return {async send({to,subject,text,idempotencyKey}){
    const response=await request('https://api.resend.com/emails',{method:'POST',redirect:'error',signal:AbortSignal.timeout(7500),headers:{'Authorization':'Bearer '+apiKey,'Content-Type':'application/json','Idempotency-Key':idempotencyKey},body:JSON.stringify({from,to:[to],subject,text})});
    if(response.ok){const data=await response.json();return typeof data?.id==='string'&&data.id.length>0?{accepted:true}:{ambiguous:true};}
    if(response.status===409){
      const problem=await response.json().catch(()=>null); // never log or return provider payload
      return problem?.name==='concurrent_idempotent_requests'?{ambiguous:true}:{permanent:true};
    } // mismatched payload or unknown conflict: stop; never switch keys
    if([425,429].includes(response.status))return {retryable:true};
    if(response.status===408||response.status>=500)return {ambiguous:true};
    return {permanent:true};
  }};
}
module.exports={createResendTransport};
