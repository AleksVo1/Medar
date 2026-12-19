'use strict';
const {authenticateStaff}=require('./medar-pickup-crm');
const {createHmac}=require('node:crypto');
const {productId,match}=require('./medar-prom-catalog-projection');
const actions=new Map([['pos-status','GET'],['pos-create','POST'],['pos-orders','GET'],['pos-items','GET']]);
const units=new Set(['piece','kilogram','100g']), payments=new Set(['cash','card']);
const uuid=/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const requestId=/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const own=(x,fields)=>!!x&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).length===fields.length&&fields.every(k=>Object.hasOwn(x,k));
const positive=(x,max=Number.MAX_SAFE_INTEGER)=>Number.isSafeInteger(x)&&x>0&&x<=max;
const errs=new Map([['invalid',400],['conflict',409],['stock_changed',409],['price_changed',409],['inventory_review',409],['unsupported_item',422],['rate_limit',429],['unavailable',503]]);
function submission(data){
 if(!own(data,['requestId','paymentMethod','expectedTotalMinor','items'])||
  !match(requestId,data.requestId)||!payments.has(data.paymentMethod)||!positive(data.expectedTotalMinor,1000000)||
  !Array.isArray(data.items)||data.items.length<1||data.items.length>20)return null;
 let total=0;const ids=new Set();
 for(const item of data.items){
  if(!own(item,['productId','variantIndex','quantity','salesUnit','expectedUnitPriceMinor'])||
   !match(productId,item.productId)||ids.has(item.productId)||item.variantIndex!==0||!positive(item.quantity,99)||
   !units.has(item.salesUnit)||!positive(item.expectedUnitPriceMinor,1000000))return null;
  total+=item.quantity*item.expectedUnitPriceMinor;ids.add(item.productId);
 }
 return total===data.expectedTotalMinor?data:null;
}
function dto(r){
 if(!match(uuid,r?.id)||!positive(r.sequence,999999999999999)||r.number!=='POS-'+r.sequence||
  typeof r.createdAt!=='string'||r.createdAt.length>40||!Number.isFinite(Date.parse(r.createdAt))||
  r.mode!=='sandbox'||r.paymentState!=='manual_record'||!payments.has(r.paymentMethod)||!positive(r.totalMinor,1000000)||
  !Array.isArray(r.lines)||r.lines.length<1||r.lines.length>20)throw Error('invalid receipt');
 const ids=new Set();let total=0;
 const lines=r.lines.map(l=>{
  if(!match(productId,l?.productId)||ids.has(l.productId)||l.variantIndex!==0||
   typeof l.name!=='string'||!l.name.trim()||l.name.length>4096||!positive(l.quantity,99)||
   !units.has(l.salesUnit)||!positive(l.unitPriceMinor,1000000)||!positive(l.revision,2147483647))throw Error('invalid line');
  total+=l.quantity*l.unitPriceMinor;ids.add(l.productId);
  return {productId:l.productId,variantIndex:0,name:l.name,quantity:l.quantity,salesUnit:l.salesUnit,unitPriceMinor:l.unitPriceMinor,revision:l.revision};
 });
 if(total!==r.totalMinor)throw Error('invalid total');
 return {id:r.id,sequence:r.sequence,number:r.number,createdAt:r.createdAt,mode:'sandbox',paymentMethod:r.paymentMethod,paymentState:'manual_record',totalMinor:r.totalMinor,lines};
}
async function route({req,res,env,request,config,query,action,rpc,readJson,send,fail}){
 res.setHeader('Vary','Cookie, Origin');
 if(req.headers['sec-fetch-site']==='cross-site'||(req.headers.origin!==undefined&&req.headers.origin!==config.site)||
   (req.method==='POST'&&(req.headers.origin!==config.site||!/^application\/json(?:;|$)/i.test(req.headers['content-type']||''))))return fail(403,'origin');
 const user=await authenticateStaff(req,res,env,request,config);
 if(user.error)return fail(user.status,user.error);
 const enabled=env.MEDAR_CRM_POS_ENABLED==='true'&&env.MEDAR_CRM_POS_DISABLED!=='true';
 const before=query.get('before');
 const paginated=action==='pos-items'||action==='pos-orders';
 if(query.getAll('action').length!==1||query.size!==1+Number(paginated&&before!==null)||
  (before!==null&&!(action==='pos-items'?match(productId,before):/^[1-9][0-9]{0,14}$/.test(before))))return fail(400,'invalid');
 const scope=createHmac('sha256',config.dbSecret).update('medar:pos:pending:v1:'+user.id).digest('base64url');
 if(action==='pos-status'){
  let available=false;
  if(enabled){try{available=await rpc('pos_ready_v1')===true;}catch{/* ledger not deployed */}}
  return send(200,{enabled,available,scope});
 }
 if(!enabled)return fail(503,'unavailable');
 if(action==='pos-items'){
  const data=await rpc('pos_items_v1',{p_before:before});
  if(!Array.isArray(data?.items)||data.items.length>50||
    (data.nextBefore!==null&&(!match(productId,data.nextBefore)||data.items.length!==50)))return fail(503,'unavailable');
  let prev=before;
  const items=data.items.map(row=>{
   const {productId:id,name,variantIndex,salesUnit,unitPriceMinor,availableUnits,revision}=row||{};
   if(!match(productId,id)||(prev!==null&&id<=prev)||typeof name!=='string'||!name.trim()||name.length>4096||
    variantIndex!==0||!units.has(salesUnit)||!positive(unitPriceMinor,1000000)||
    (availableUnits!==null&&availableUnits!==0&&!positive(availableUnits,1000000))||!positive(revision,2147483647))throw Error('invalid item');
   prev=id;
   return {productId:id,name,variantIndex:0,salesUnit,unitPriceMinor,availableUnits,revision};
  });
  if(data.nextBefore!==null&&data.nextBefore!==prev)return fail(503,'unavailable');
  return send(200,{items,nextBefore:data.nextBefore});
 }
 if(action==='pos-orders'){
  const cursor=before===null?null:Number(before);
  const data=await rpc('pos_list_v1',{p_before:cursor});
  if(!Array.isArray(data?.receipts)||data.receipts.length>50||
   (data.nextBefore!==null&&(!positive(data.nextBefore,999999999999999)||data.receipts.length!==50)))return fail(503,'unavailable');
  const receipts=data.receipts.map(dto);
  if(receipts.some((r,i)=>i?r.sequence>=receipts[i-1].sequence:cursor!==null&&r.sequence>=cursor)||
    (data.nextBefore!==null&&data.nextBefore!==receipts.at(-1).sequence))return fail(503,'unavailable');
  return send(200,{receipts,nextBefore:data.nextBefore});
 }
 if(req.headers['x-medar-pos-scope']!==scope)return fail(409,'staff_changed');
 let body;try{body=submission(await readJson(req));}catch{return fail(400,'invalid');}
 if(!body)return fail(400,'invalid');
 const out=await rpc('pos_create_v1',{p_request:body.requestId,p_staff:user.id,p_payment:body.paymentMethod,p_items:body.items,p_total:body.expectedTotalMinor});
 if(out?.error)return fail(errs.get(out.error)||503,errs.has(out.error)?out.error:'unavailable');
 if(typeof out?.created!=='boolean')return fail(503,'unavailable');
 return send(out.created?201:200,{created:out.created,receipt:dto(out.receipt)});
}
module.exports={actions,route};
