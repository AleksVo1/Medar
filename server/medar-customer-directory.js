'use strict';
const {createHmac}=require('node:crypto');
const {customersStage2Enabled:enabled}=require('./medar-customers-rollout');
const {authenticateStaff}=require('./medar-pickup-crm');
const legacyCustomers=require('./medar-customers');
const actions=new Map([['crm-customers-status','GET'],['crm-customer-search','POST'],['crm-customer-detail','GET'],
 ['crm-customer-history','GET'],['crm-customer-create','POST'],['crm-customer-update','POST'],['crm-customer-note','POST']]);
const sources=new Set(['manual','pickup']);
const uuid=/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const uuid4=/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const phone=/^\+380\d{9}$/;
const match=(rx,s)=>typeof s==='string'&&rx.test(s);
const own=(o,k,optional=[])=>!!o&&typeof o==='object'&&!Array.isArray(o)&&k.every(x=>Object.hasOwn(o,x))&&Object.keys(o).every(x=>k.includes(x)||optional.includes(x));
const number=(n,max=999999999999999)=>Number.isSafeInteger(n)&&n>0&&n<=max;
const revision=(n)=>number(n,2147483647);
const date=x=>typeof x==='string'&&x.length<=40&&Number.isFinite(Date.parse(x));
const cursor=s=>match(/^[1-9]\d{0,14}$/,s)?Number(s):null;
const clean=(v,min,max,ctrl)=>typeof v==='string'&&v.length<=max*2&&v===v.trim()&&[...v].length>=min&&[...v].length<=max&&!ctrl.test(v);
const control=/[\p{Cc}\p{Cs}]/u;
const regular=(v,min,max)=>clean(v,min,max,control);
const noteBody=v=>clean(v,1,1000,/[\x00-\x08\x0B-\x1F\x7F-\x9F\p{Cs}]/u);
const status=(data,max)=>Array.isArray(data)&&data.length<=max;
const writeErrors=new Map([['invalid',400],['not_found',404],['conflict',409],['duplicate',409],['rate_limit',429],['unavailable',503]]);
const owner=(env,id)=>(env.MEDAR_OWNER_IDS||'').split(',').map(x=>x.trim()).includes(id);
function intentKey(env){
 const s=env.MEDAR_CRM_CUSTOMER_INTENT_KEY;
 return match(/^[0-9a-f]{64}$/i,s)?Buffer.from(s,'hex'):null;
}
function projection(c,source,detail=false){
 if(!match(uuid,c?.id)||c.source!==source||!regular(c.name,2,120)||!revision(c.revision)||
   (source==='pickup'?(!number(c.orderCount)||!date(c.lastOrderAt)):(c.orderCount!==0||c.lastOrderAt!==null)))
   throw Error('invalid customer');
 const {id,name,orderCount,lastOrderAt}=c, result={id,source,name,orderCount,lastOrderAt,revision:c.revision};
 if(detail){
   if(!match(phone,c.phone))throw Error('invalid phone');
   result.phone=c.phone;
 }else{
   if(!match(/^\d{4}$/,c.phoneLast4))throw Error('invalid mask');
   result.phoneLast4=c.phoneLast4;
 }
 return result;
}
function validateQuery(action,query){
 if(action==='crm-customer-detail'||action==='crm-customer-history'){
  const history=action==='crm-customer-history', source=history?'pickup':query.get('source');
  const id=query.get('id'),before=query.get('before');
  return sources.has(source)&&match(uuid,id)&&
    query.size===(history?2:3)+Number(before!==null)&&query.getAll('id').length===1&&
    (before===null||cursor(before)!==null);
 }
 return query.size===1;
}
async function route({req,res,env,request,config,query,action,rpc,readJson,send,fail}){
 res.setHeader('Vary','Cookie, Origin');
 if(req.headers['sec-fetch-site']==='cross-site'||(req.headers.origin!==undefined&&req.headers.origin!==config.site)||
   (req.method==='POST'&&(req.headers.origin!==config.site||!/^application\/json(?:;|$)/i.test(req.headers['content-type']||''))))return fail(403,'origin');
 if(!validateQuery(action,query))return fail(400,'invalid');
 const auth=await authenticateStaff(req,res,env,request,config);
 if(auth.error)return fail(auth.status,auth.error);
 const key=intentKey(env), canWrite=owner(env,auth.id)&&env.MEDAR_CRM_CUSTOMER_WRITES_ENABLED==='true'&&key!==null;
 const scope=createHmac('sha256',config.dbSecret).update('medar:crm:customers:actor:v1:'+auth.id).digest('base64url');
 if(action==='crm-customers-status'){
  let available=false;
  if(enabled(env)){try{available=await rpc('crm_customers_ready_v1')===true;}catch{/* schema not ready */}}
  return send(200,{enabled:enabled(env),available,canWrite:available&&canWrite,scope});
 }
 if(!enabled(env))return fail(503,'unavailable');
 if(action==='crm-customer-history')return legacyCustomers({action:'customer-history',query,rpc,send,fail});
 if(action==='crm-customer-detail'){
  const id=query.get('id'),source=query.get('source'),before=cursor(query.get('before'));
  const out=await rpc('crm_customer_detail_v1',{p_source:source,p_id:id,p_before:before});
  if(out?.error==='not_found')return fail(404,'not_found');
  if(!status(out?.notes,25))return fail(503,'unavailable');
  const customer=projection(out.customer,source,true);
  if(customer.id.toLowerCase()!==id.toLowerCase())return fail(503,'unavailable');
  let prev=before;
  const notes=out.notes.map(n=>{
   if(!match(uuid,n?.id)||!number(n.sequence)||(prev!==null&&n.sequence>=prev)||!date(n.createdAt)||n.authorRole!=='owner'||!noteBody(n.body))
    throw Error('invalid note');
   prev=n.sequence;return {id:n.id,sequence:n.sequence,body:n.body,createdAt:n.createdAt,authorRole:'owner'};
  });
  if(out.nextBefore!==null&&(notes.length!==25||out.nextBefore!==prev))return fail(503,'unavailable');
  return send(200,{customer,notes,nextBefore:out.nextBefore});
 }
 const search=action==='crm-customer-search';
 if(!search&&!owner(env,auth.id))return fail(403,'forbidden');
 if(!search&&!canWrite)return fail(503,'unavailable');
 if(!search&&req.headers['x-medar-customer-scope']!==scope)return fail(409,'staff_changed');
 let b;try{b=await readJson(req);if(Buffer.byteLength(JSON.stringify(b))>4096)return fail(413,'invalid');}catch{return fail(400,'invalid');}
 if(search){
  if(!own(b,['source'],['query','before'])||!sources.has(b.source)||(Object.hasOwn(b,'before')&&!number(b.before))||
   (Object.hasOwn(b,'query')&&b.query!==''&&!regular(b.query,2,120)))return fail(400,'invalid');
  const q=b.query??'';
  // Phone searches are exact and never sent in URLs. Do not give a broad phone-prefix oracle.
  if(/^[+0-9 ().-]+$/.test(q)&&!match(phone,q))return fail(400,'invalid');
  const out=await rpc('crm_customer_search_v1',{p_source:b.source,p_query:q,p_before:b.before??null});
  if(!status(out?.customers,25))return fail(503,'unavailable');
  let prev=b.before??null;
  const list=out.customers.map(c=>{
   if(!number(c?.sequence)||(prev!==null&&c.sequence>=prev))throw Error('invalid customer page');
   prev=c.sequence;return projection(c,b.source);
  });
  if(out.nextBefore!==null&&(list.length!==25||out.nextBefore!==prev))return fail(503,'unavailable');
  return send(200,{customers:list,nextBefore:out.nextBefore});
 }
 const operation=action.slice('crm-customer-'.length), note=operation==='note',create=operation==='create';
 const schema=note?['requestId','source','id','revision','body']:create?['requestId','name','phone']:['requestId','id','revision','name','phone'];
 if(!own(b,schema)||!match(uuid4,b.requestId)||(!create&&(!match(uuid,b.id)||!number(b.revision,2147483646)))||
   (note?(!sources.has(b.source)||!noteBody(b.body)):(!regular(b.name,2,120)||!match(phone,b.phone))))return fail(400,'invalid');
 const source=note?b.source:'manual', id=b.id?.toLowerCase()??null, rev=b.revision??null, name=b.name??null, contact=b.phone??null, text=b.body??null;
 const intent=createHmac('sha256',key).update(JSON.stringify(['medar:crm:customer:intent:v1',operation,source,id,rev,name,contact,text])).digest('hex');
 const out=await rpc('crm_customer_write_v1',{p_request:b.requestId,p_actor:auth.id,p_intent:intent,p_operation:operation,
   p_source:source,p_id:id,p_revision:rev,p_name:name,p_phone:contact,p_note:text});
 if(out?.error)return fail(writeErrors.get(out.error)||503,writeErrors.has(out.error)?out.error:'unavailable');
 if(!match(uuid,out?.id)||(!create&&out.id.toLowerCase()!==id)||out.source!==source||typeof out.created!=='boolean'||
    !revision(out.revision)||out.revision!==(create?1:rev+1)||(note?!match(uuid,out.noteId):out.noteId!==null))return fail(503,'unavailable');
 return send(out.created?201:200,{created:out.created,id:out.id,source,revision:out.revision,noteId:out.noteId});
}
module.exports={actions,route,enabled};
