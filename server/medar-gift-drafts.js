'use strict';
const {createHmac}=require('node:crypto');
const {giftsStage3Enabled:canRead}=require('./medar-gifts-rollout');
const {authenticateStaff}=require('./medar-pickup-crm');
const {match,productId}=require('./medar-prom-catalog-projection');
const actions=new Map([['gift-status','GET'],['gift-recipes','GET'],['gift-recipe','GET'],['gift-skus','GET'],['gift-save','POST']]);
const uuid=/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const uuid4=/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const units=new Set(['piece','kilogram','100g']);
const cint=/^[1-9]\d{0,14}$/;
const positive=(n,max=999999999999999)=>Number.isSafeInteger(n)&&n>0&&n<=max;
const date=t=>typeof t==='string'&&t.length<=40&&Number.isFinite(Date.parse(t));
function text(s,min,max){return typeof s==='string'&&s.length<=2*max&&s===s.trim()&&!/[\p{Cc}\p{Cs}]/u.test(s)&&[...s].length>=min&&[...s].length<=max;}
const owner=(env,id)=>(env.MEDAR_OWNER_IDS||'').split(',').map(x=>x.trim()).includes(id);
const own=(o,keys)=>!!o&&typeof o==='object'&&!Array.isArray(o)&&Object.keys(o).length===keys.length&&keys.every(k=>Object.hasOwn(o,k));
const amount=x=>x===null||Number.isSafeInteger(x)&&x>=0&&x<=1000000;
const errorMap=new Map([['invalid',400],['not_found',404],['conflict',409],['unsupported_item',422],['rate_limit',429],['unavailable',503]]);
function summary(r){
 if(!match(uuid,r?.id)||!text(r.name,2,120)||!positive(r.revision,2147483647)||!positive(r.sequence)||!date(r.updatedAt)||!amount(r.capacity))
  throw Error('invalid recipe');
 return {id:r.id,name:r.name,revision:r.revision,sequence:r.sequence,updatedAt:r.updatedAt,capacity:r.capacity};
}
function stock(c){
 if(!match(productId,c?.productId)||!text(c.name,1,200)||!units.has(c.salesUnit)||!amount(c.availableUnits))throw Error('invalid SKU');
 return {productId:c.productId,name:c.name,salesUnit:c.salesUnit,availableUnits:c.availableUnits};
}
function expectedCapacity(lines){
 const known=lines.filter(x=>x.availableUnits!==null).map(x=>Math.floor(x.availableUnits/x.quantity));
 return known.includes(0)?0:known.length!==lines.length?null:Math.min(...known);
}
function validate(query,action){
 const before=query.get('before');
 if(action==='gift-recipe')return query.size===2&&match(uuid,query.get('id'));
 if(action==='gift-skus'){
  const q=query.get('q');
  return query.size===1+Number(before!==null)+Number(q!==null)&&(before===null||match(productId,before))&&(q===null||text(q,2,120));
 }
 if(action==='gift-recipes')return query.size===1+Number(before!==null)&&(before===null||match(cint,before));
 return query.size===1;
}
function submission(b){
 const existing=Object.hasOwn(b,'id')||Object.hasOwn(b,'revision');
 if(!own(b,existing?['requestId','id','revision','name','components']:['requestId','name','components'])||
  !match(uuid4,b.requestId)||!text(b.name,2,120)||!Array.isArray(b.components)||!b.components.length||b.components.length>20||
  (existing&&(!match(uuid,b.id)||!positive(b.revision,2147483646))))return null;
 const ids=new Set(), items=[];
 for(const c of b.components){
  if(!own(c,['productId','salesUnit','quantity'])||!match(productId,c.productId)||!units.has(c.salesUnit)||!positive(c.quantity,99)||ids.has(c.productId))return null;
  ids.add(c.productId);items.push({productId:c.productId,salesUnit:c.salesUnit,quantity:c.quantity});
 }
 items.sort((a,b)=>a.productId<b.productId?-1:1);
 return {requestId:b.requestId,id:b.id?.toLowerCase()??null,revision:b.revision??null,name:b.name,components:items};
}
async function route({req,res,env,request,config,query,action,rpc,readJson,send,fail}){
 res.setHeader('Vary','Cookie, Origin');
 if(req.headers['sec-fetch-site']==='cross-site'||(req.headers.origin!==undefined&&req.headers.origin!==config.site)||
   (req.method==='POST'&&(req.headers.origin!==config.site||!/^application\/json(?:;|$)/i.test(req.headers['content-type']||''))))return fail(403,'origin');
 if(!validate(query,action))return fail(400,'invalid');
 const auth=await authenticateStaff(req,res,env,request,config);
 if(auth.error)return fail(auth.status,auth.error);
 const enabled=canRead(env),isOwner=owner(env,auth.id),canWrite=isOwner&&env.MEDAR_CRM_GIFT_WRITES_ENABLED==='true';
 const scope=createHmac('sha256',config.dbSecret).update('medar:gifts:actor:v1:'+auth.id).digest('base64url');
 if(action==='gift-status'){
  let available=false;
  if(enabled){try{available=await rpc('gift_draft_ready_v1')===true;}catch{/* schema not ready */}}
  return send(200,{enabled,available,canWrite:available&&canWrite,scope});
 }
 if(!enabled)return fail(503,'unavailable');
 if(action==='gift-save'){
  if(!isOwner)return fail(403,'forbidden');
  if(!canWrite)return fail(503,'unavailable');
  if(req.headers['x-medar-gift-scope']!==scope)return fail(409,'staff_changed');
  let body;try{body=submission(await readJson(req));}catch{return fail(400,'invalid');}
  if(!body)return fail(400,'invalid');
  const intent=createHmac('sha256',config.dbSecret).update(JSON.stringify(['medar:gift:save:v1',body.id,body.revision,body.name,body.components])).digest('hex');
  const out=await rpc('gift_draft_save_v1',{p_request:body.requestId,p_staff:auth.id,p_intent:intent,p_id:body.id,p_revision:body.revision,p_name:body.name,p_components:body.components});
  if(out?.error)return fail(errorMap.get(out.error)||503,errorMap.has(out.error)?out.error:'unavailable');
  if(!match(uuid,out?.id)||(body.id!==null&&out.id.toLowerCase()!==body.id)||out.revision!==(body.revision??0)+1||
   typeof out.created!=='boolean')return fail(503,'unavailable');
  return send(out.created?201:200,{created:out.created,id:out.id,revision:out.revision});
 }
 if(action==='gift-recipe'){
  const id=query.get('id'),out=await rpc('gift_draft_get_v1',{p_id:id});
  if(out?.error==='not_found')return fail(404,'not_found');
  const recipe=summary(out?.recipe);
  if(recipe.id.toLowerCase()!==id.toLowerCase()||!Array.isArray(out.recipe.components)||!out.recipe.components.length||out.recipe.components.length>20)return fail(503,'unavailable');
  let prev=null;
  const components=out.recipe.components.map(c=>{
   const row=stock(c);
   if(!positive(c.quantity,99)||(prev!==null&&row.productId<=prev))throw Error('invalid component order');
   prev=row.productId;return {...row,quantity:c.quantity};
  });
  if(recipe.capacity!==expectedCapacity(components))return fail(503,'unavailable');
  return send(200,{recipe:{...recipe,components}});
 }
 const isRecipes=action==='gift-recipes', max=isRecipes?25:50,field=isRecipes?'recipes':'items';
 const before=query.get('before'),start=!isRecipes||before===null?before:Number(before);
 const out=await rpc(isRecipes?'gift_draft_list_v1':'gift_draft_skus_v1',isRecipes?{p_before:start}:{p_before:start,p_query:query.get('q')??''});
 if(!Array.isArray(out?.[field])||out[field].length>max)return fail(503,'unavailable');
 let prev=start;
 const list=out[field].map(x=>{
  const row=isRecipes?summary(x):stock(x),key=isRecipes?row.sequence:row.productId;
  if(prev!==null&&(isRecipes?key>=prev:key<=prev))throw Error('invalid page');
  prev=key;return row;
 });
 if(out.nextBefore!==null&&(list.length!==max||out.nextBefore!==prev))return fail(503,'unavailable');
 return send(200,{[field]:list,nextBefore:out.nextBefore});
}
module.exports={actions,route,giftsStage3Enabled:canRead};
