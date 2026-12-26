'use strict';
const {createHmac}=require('node:crypto');
const {isIP}=require('node:net');
const {originsFor}=require('../server/medar-access');
const {authenticateStaff}=require('../server/medar-pickup-crm');

const uuid=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const v4=/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
const contactCanonical=/^(?:\+[1-9][0-9]{6,14}|@[a-z][a-z0-9_]{4,31})$/;
const oneLineBad=/[\x00-\x1f\x7f-\x9f\u2028-\u202e\u2066-\u2069\uD800-\uDFFF]/u;
const messageBad=/[\x00-\x08\x0b-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069\uD800-\uDFFF]/u;
const topics=new Set(['Допомога з вибором меду','Подарункові та корпоративні бокси',
 'Питання щодо доставки (НП / Укрпошта)','Пропозиція для партнерів-пасічників']);
const maxBody=12288;
const minmax=(n,max)=>Number.isSafeInteger(n)&&n>0&&n<=max;
const text=(value,max,bad)=>typeof value==='string'&&value.trim()&&[...value].length<=max&&!bad.test(value);
const at=value=>typeof value==='string'&&Number.isFinite(Date.parse(value));
const mac=(key,domain,value)=>createHmac('sha256',key).update('medar:contact:v1:'+domain+':'+value).digest('hex');
const failError=()=>{throw Error('bad contact response');};

function canonicalContact(raw){
 if(!text(raw,80,oneLineBad))return null;
 const value=raw.trim();
 const handle=/^(?:@|(?:https:\/\/)?t\.me\/)([a-z][a-z0-9_]{4,31})$/i.exec(value);
 if(handle)return '@'+handle[1].toLowerCase();
 let compact=value.replace(/[ \u00a0()-]/g,'');
 if(/^0\d{9}$/.test(compact))compact='+38'+compact;
 else if(/^380\d{9}$/.test(compact))compact='+'+compact;
 return contactCanonical.test(compact)?compact:null;
}
const validStatus=value=>value==='new'||value==='done';
async function readJson(req){
 let raw=req.body;
 if(raw==null){
  let size=0;const chunks=[];
  for await(const chunk of req){
   size+=Buffer.byteLength(chunk);if(size>maxBody)throw Error('size');
   chunks.push(Buffer.from(chunk));
  }
  raw=Buffer.concat(chunks);
 }
 if(Buffer.isBuffer(raw))raw=raw.toString('utf8');
 if(Buffer.byteLength(typeof raw==='string'?raw:JSON.stringify(raw))>maxBody)throw Error('size');
 return typeof raw==='string'?JSON.parse(raw):raw;
}
async function smallInput(req){
 const data=await readJson(req);
 const keys=Object.keys(data||{}).sort().join(',');
 if(!data||typeof data!=='object'||Array.isArray(data)||
    !['contact,message,name,requestId,topic','contact,contactWebsite,message,name,requestId,topic'].includes(keys)||
    (Object.hasOwn(data,'contactWebsite')&&data.contactWebsite!=='')||
    typeof data.requestId!=='string'||!v4.test(data.requestId))return null;
 const name=typeof data.name==='string'?data.name.trim().normalize('NFC'):null;
 const message=typeof data.message==='string'?data.message.replace(/\r\n?/g,'\n').trim().normalize('NFC'):null;
 const contact=canonicalContact(data.contact);
 if(!text(name,80,oneLineBad)||!text(message,2000,messageBad)||!contact||!topics.has(data.topic))return null;
 return {requestId:data.requestId,name,contact,topic:data.topic,message};
}
function inbox(data,before,filter){
 if(!Array.isArray(data?.inquiries)||data.inquiries.length>50)failError();
 let edge=before||Infinity;const ids=new Set();
 const inquiries=data.inquiries.map(r=>{
  if(typeof r?.id!=='string'||!uuid.test(r.id)||ids.has(r.id)||!minmax(r.sequence,Number.MAX_SAFE_INTEGER)||
    !validStatus(r.status)||(filter!==null&&r.status!==filter)||r.sequence>=edge||!at(r.createdAt)||!topics.has(r.topic))failError();
  edge=r.sequence;ids.add(r.id);
  return {id:r.id,sequence:r.sequence,createdAt:r.createdAt,topic:r.topic,status:r.status};
 });
 if(!(data.nextBefore===null||(inquiries.length===50&&data.nextBefore===edge)))failError();
 return {inquiries,nextBefore:data.nextBefore,counts:statusCounts(data.counts)};
}
function statusCounts(counts){
 if(![counts?.new,counts?.done].every(n=>Number.isSafeInteger(n)&&n>=0))failError();
 return {new:counts.new,done:counts.done};
}
function detail(data,id){
 if(data?.id!==id||!validStatus(data.status)||!at(data.createdAt)||!topics.has(data.topic)||!text(data.name,80,oneLineBad)||
   typeof data.contact!=='string'||!contactCanonical.test(data.contact)||!text(data.message,2000,messageBad))failError();
 return {id:data.id,createdAt:data.createdAt,topic:data.topic,name:data.name,contact:data.contact,message:data.message,status:data.status};
}

function handlerFactory(env=process.env,request=fetch){
 return async(req,res)=>{
  res.setHeader('Cache-Control','private, no-store');
  res.setHeader('Vary','Cookie, Origin');
  res.setHeader('Content-Type','application/json; charset=utf-8');
  res.setHeader('X-Content-Type-Options','nosniff');
  res.setHeader('X-Robots-Tag','noindex, nofollow');
  res.setHeader('Referrer-Policy','no-referrer');
  const send=(status,body)=>{res.statusCode=status;return res.end(JSON.stringify(body));};
  const fail=(status,error)=>send(status,{error});
  try{
   const target=new URL(req.url,'http://localhost'),q=target.searchParams,action=q.get('action'),method=req.method;
   if(!['GET','POST'].includes(method)){res.setHeader('Allow','GET, POST');return fail(405,'invalid');}
   const site='https://'+req.headers.host;
   const db=env.SUPABASE_URL?.replace(/\/$/,'');
   const secret=env.MEDAR_DB_SECRET_KEY;
   if(!originsFor(env).has(site)||req.headers['sec-fetch-site']==='cross-site'||
      (req.headers.origin!==undefined&&req.headers.origin!==site))return fail(403,'origin');
   if(env.MEDAR_CONTACT_ENABLED!=='true'||!/^https:\/\/[a-z0-9-]+\.supabase\.co$/.test(db)||
     !secret?.startsWith('sb_secret_'))return fail(503,'unavailable');
   const rpc=(name,args)=>request(db+'/rest/v1/rpc/medar_contact_'+name,{
    method:'POST',headers:{apikey:secret,Accept:'application/json','Content-Type':'application/json'},
    body:JSON.stringify(args),redirect:'error',signal:AbortSignal.timeout(5000)
   });
   if(method==='POST'){
    if(q.size && !(q.size===1 && action==='set-status'))return fail(400,'invalid');
    if(req.headers.origin!==site||!/^application\/json(?:;|$)/i.test(req.headers['content-type']||''))return fail(403,'origin');
    if(Number(req.headers['content-length'])>maxBody)return fail(400,'invalid');
    if(action==='set-status'){
     const staff=await authenticateStaff(req,res,env,request,{db});
     if(staff.error)return fail(staff.status,staff.error);
     let input;try{input=await readJson(req);}catch{return fail(400,'invalid');}
     if(!input||Object.keys(input).sort().join(',')!=='id,status'||typeof input.id!=='string'||
        !uuid.test(input.id)||!validStatus(input.status))return fail(400,'invalid');
     const id=input.id.toLowerCase();
     const out=await rpc('set_status_v1',{p_id:id,p_status:input.status});
     if(!out.ok)return fail(503,'unavailable');
     const saved=await out.json();
     if(saved===null)return fail(404,'not_found');
     if(saved.id!==id||saved.status!==input.status)return fail(503,'unavailable');
     return send(200,{id,status:saved.status,counts:statusCounts(saved.counts)});
    }
    let body;try{body=await smallInput(req);}catch{return fail(400,'invalid');}
    if(!body)return fail(400,'invalid');
    const address=String(req.headers['x-vercel-forwarded-for']||'').split(',')[0].trim().toLowerCase();
    const out=await rpc('submit_v1',{p_request_hash:mac(secret,'request',body.requestId),
     p_actor:mac(secret,'actor',isIP(address)?address:'unknown'),
     p_name:body.name,p_contact:body.contact,p_topic:body.topic,p_message:body.message});
    if(out.status===429){
     const error=await out.json().catch(()=>null);
     const interval=Number(error?.details);res.setHeader('Retry-After',String(minmax(interval,3600)?interval:60));
     return fail(429,'rate_limit');
    }
    if(!out.ok)return fail(503,'unavailable');
    const result=await out.json();
    if(result?.error==='conflict')return fail(409,'conflict');
    if(result?.error||typeof result?.created!=='boolean')return fail(503,'unavailable');
    if(result.created){
      const tg = await require('../server/medar-telegram').notifyInquiry(env,request,body);
      res.setHeader('X-Medar-Telegram', tg.ok ? 'sent' : tg.reason || 'failed');
    }
    return send(result.created?201:200,{received:true});
   }
   if(q.getAll('action').length!==1||!['inbox','detail'].includes(action))return fail(404,'not_found');
   const before=q.get('before'),id=q.get('id'),filter=q.get('status');
   if(action==='inbox' ? q.size!==1+Number(before!==null)+Number(filter!==null)||(filter!==null&&!validStatus(filter))||
     (before!==null&&(!/^[1-9]\d{0,15}$/.test(before)||!minmax(Number(before),Number.MAX_SAFE_INTEGER))) :
     q.size!==2||!id||!uuid.test(id))return fail(400,'invalid');
   const staff=await authenticateStaff(req,res,env,request,{db});
   if(staff.error)return fail(staff.status,staff.error);
   const result=await rpc(action==='inbox'?'inbox_v2':'detail_v1',
      action==='inbox'?{p_before:before===null?null:Number(before),p_status:filter}:{p_id:id.toLowerCase()});
   if(!result.ok)return fail(503,'unavailable');
   const data=await result.json();
   if(action==='detail'&&data===null)return fail(404,'not_found');
   return send(200,action==='inbox'?inbox(data,before===null?null:Number(before),filter):detail(data,id.toLowerCase()));
  }catch{return fail(503,'unavailable');}
 };
}
module.exports=handlerFactory();
module.exports.handlerFactory=handlerFactory;
