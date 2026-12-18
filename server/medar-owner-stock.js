'use strict';
const {enabled,paused}=require('./medar-pickup-crm');
const {productId,match}=require('./medar-prom-catalog-projection');
const units=new Set(['piece','kilogram','100g']);
const maximum=50;
const nonnegative=(n,max=Number.MAX_SAFE_INTEGER)=>Number.isSafeInteger(n)&&n>=0&&n<=max;

function requestedIds(query){
 const ids=query.get('ids')?.split(',');
 if(query.size!==2||query.getAll('action').length!==1||query.getAll('ids').length!==1||
    !ids||ids.length>maximum||new Set(ids).size!==ids.length||!ids.every(id=>match(productId,id)))return null;
 return ids;
}
function project(data,requested){
 if(data?.mode!=='sandbox'||typeof data.snapshotAt!=='string'||!Number.isFinite(Date.parse(data.snapshotAt))||
    !Array.isArray(data.rows)||data.rows.length>requested.length)throw Error('bad stock snapshot');
 const ids=new Set(requested);
 const rows=data.rows.map(row=>{
  const {productId,revision,published,salesUnit,stockQuantityMilli,availableUnits,reservedUnits,issuedUnits}=row||{};
  if(!ids.delete(productId)||!nonnegative(revision,2147483647)||!revision||typeof published!=='boolean'||
    !units.has(salesUnit)||(stockQuantityMilli!==null&&!nonnegative(stockQuantityMilli,1000000000))||
    !nonnegative(reservedUnits)||!nonnegative(issuedUnits))throw Error('bad stock row');
  const authoritative=published&&stockQuantityMilli!==null&&(salesUnit!=='piece'||stockQuantityMilli%1000===0);
  // Subtract each bucket without overflowing JS safe-integer addition.
  const expected=authoritative?Math.max(0,Math.floor(stockQuantityMilli/1000)-reservedUnits-issuedUnits):null;
  if(availableUnits!==expected)throw Error('inconsistent stock row');
  return {productId,revision,published,salesUnit,stockQuantityMilli,availableUnits,reservedUnits,issuedUnits};
 });
 return {snapshotAt:data.snapshotAt,mode:'sandbox',rows};
}

async function stockRead({env,request,url,secret,ids,send,fail}){
 if((env.MEDAR_CHECKOUT_MODE??'sandbox')!=='sandbox'||env.MEDAR_COD_TEST_DISABLED==='true'||
    !enabled(env)||paused(env))return fail(503,'unavailable');
 const response=await request(url+'/rest/v1/rpc/medar_products_stock_snapshot_v1',{
  method:'POST',headers:{apikey:secret,Accept:'application/json','Content-Type':'application/json'},
  body:JSON.stringify({p_ids:ids}),redirect:'error',signal:AbortSignal.timeout(5000)
 });
 if(!response.ok){
  const info=response.status===404?await response.json().catch(()=>null):null;
  return info?.code==='PGRST202'?fail(404,'not_found'):fail(503,'unavailable');
 }
 return send(200,project(await response.json(),ids));
}
module.exports={requestedIds,stockRead};
