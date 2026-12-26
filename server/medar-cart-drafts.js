'use strict';
const {createHmac}=require('node:crypto');
const crm=require('./medar-pickup-crm');
const idPattern=/^[A-Za-z0-9_-]{43}$/;
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const flags=new Map([['draft-reserve','POST'],['draft-release','POST'],['draft-status','GET']]);
const errorStatus=new Map([['invalid',400],['unsupported_item',422],['insufficient_stock',409],['conflict',409],['rate_limit',429],['unavailable',503]]);
const enabled=env=>crm.enabled(env)&&env.MEDAR_CRM_DRAFTS_ENABLED==='true';
const ready=async(env,rpc)=>enabled(env)&&!crm.paused(env)&&(await rpc('draft_ready_v1'))===true;
const mac=(secret,purpose,value,encoding='hex')=>createHmac('sha256',secret).update('medar:cart:draft:v1:'+purpose+':'+value).digest(encoding);
const digest=(secret,id)=>mac(secret,'token',id);
const isHandle=id=>typeof id==='string'&&idPattern.test(id);
const isUuid=v=>typeof v==='string'&&uuid.test(v);
function draftDTO(o){
  if(!o||typeof o.expiresAt!=='string'||!Number.isFinite(Date.parse(o.expiresAt))||
    typeof o.serverNow!=='string'||!Number.isFinite(Date.parse(o.serverNow))||!['held','expired','released','converted'].includes(o.state))
    throw Error('invalid draft');
  return {expiresAt:o.expiresAt,serverNow:o.serverNow,state:o.state};
}
function validItems(items){
  if(!Array.isArray(items)||!items.length||items.length>20)return false;
  const ids=new Set();
  for(const item of items){
    if(!item||typeof item!=='object'||Array.isArray(item)||Object.keys(item).length!==3||
      typeof item.productId!=='string'||!/^[A-Za-z0-9][A-Za-z0-9_-]{0,95}$/.test(item.productId)||
      ids.has(item.productId)||item.variantIndex!==0||!Number.isInteger(item.quantity)||item.quantity<1||item.quantity>99)return false;
    ids.add(item.productId);
  }
  return true;
}
async function route({req,env,config,action,query,rpc,readJson,send,fail}){
  const origin=req.headers.origin;
  const allowed=require('./medar-access').originsFor(env);
  const okOrigin=o=>o===config.site||allowed.has(o);
  if(req.headers['sec-fetch-site']==='cross-site'||(origin!==undefined&&!okOrigin(origin)))return fail(403,'invalid');
  if(!enabled(env))return fail(503,'unavailable');
  if(req.method==='POST'&&(!okOrigin(origin)||!/^application\/json(?:;|$)/i.test(req.headers['content-type']||'')))return fail(403,'invalid');
  let out,id;
  if(action==='draft-reserve'){
    if(crm.paused(env))return fail(503,'unavailable');
    let b;try{b=await readJson(req);}catch{return fail(400,'invalid');}
    if(Object.keys(b).sort().join(',')!=='clientId,items,requestId'||!isUuid(b.clientId)||!isUuid(b.requestId)||!validItems(b.items))return fail(400,'invalid');
    id=mac(config.dbSecret,'handle',b.clientId.toLowerCase()+':'+b.requestId.toLowerCase(),'base64url');
    out=await rpc('draft_reserve_v1',{p_hash:digest(config.dbSecret,id),p_client:mac(config.dbSecret,'client',b.clientId.toLowerCase()),p_items:b.items});
  }else{
    if(action==='draft-release'){
      let b;try{b=await readJson(req);}catch{return fail(400,'invalid');}
      if(Object.keys(b).join(',')!=='id')return fail(400,'invalid');
      id=b.id;
    }else id=query.get('id');
    if(!isHandle(id))return fail(action==='draft-status'?404:400,action==='draft-status'?'not_found':'invalid');
    out=await rpc(action==='draft-status'?'draft_status_v1':'draft_release_v1',{p_hash:digest(config.dbSecret,id)});
  }
  if(out?.error)return fail(errorStatus.get(out.error)||503,errorStatus.has(out.error)?out.error:'unavailable');
  if(out==null)return fail(404,'not_found');
  const data=draftDTO(out);
  if(action==='draft-reserve'){
    if(typeof out.created!=='boolean'||data.state!=='held'||Date.parse(data.expiresAt)<=Date.parse(data.serverNow)||
      Date.parse(data.expiresAt)-Date.parse(data.serverNow)>900000)return fail(503,'unavailable');
    return send(out.created?201:200,{id,expiresAt:data.expiresAt,serverNow:data.serverNow});
  }
  return send(200,data);
}
async function stock({env,rpc,send,fail}){
  if(!crm.enabled(env)||crm.paused(env)||(await rpc('draft_ready_v1'))!==true)return fail(503,'unavailable');
  const values=await rpc('pickup_stock_v2');
  const units=v=>Number.isSafeInteger(v)&&v>=0;
  if(!Array.isArray(values?.adjustments))return fail(503,'unavailable');
  return send(200,{...(values.complete===true?{complete:true}:{}),adjustments:values.adjustments.map(x=>{
    if(typeof x.productId!=='string'||!/^[A-Za-z0-9][A-Za-z0-9_-]{0,95}$/.test(x.productId)||
      !units(x.availableUnits)||!units(x.reservedUnits)||!units(x.issuedUnits))throw Error('invalid stock');
    return {productId:x.productId,availableUnits:x.availableUnits,reservedUnits:x.reservedUnits,issuedUnits:x.issuedUnits};
  })});
}
module.exports={flags,enabled,ready,digest,isHandle,stock,route};
