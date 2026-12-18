'use strict';
// Staff authorization and sandbox opt-in are mandatory before this router. Only disclose explicit projection fields.
const uuid=x=>typeof x==='string'&&/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(x);
const pos=x=>Number.isSafeInteger(x)&&x>0;
const str=(x,max)=>typeof x==='string'&&x.trim().length>0&&x.length<=max;
const date=x=>typeof x==='string'&&x.length<=40&&Number.isFinite(Date.parse(x));
const states=new Set(['new','ready','issued','cancelled']),units=new Set(['piece','kilogram','100g']);
function customer(x){
 if(!uuid(x?.id)||x.mode!=='sandbox'||!str(x.name,120)||typeof x.phone!=='string'||!/^\+380\d{9}$/.test(x.phone)||!pos(x.orderCount)||!date(x.lastOrderAt))throw Error('invalid customer');
 return {id:x.id,name:x.name,phone:x.phone,orderCount:x.orderCount,lastOrderAt:x.lastOrderAt,mode:'sandbox'};
}
function history(x){
 if(!uuid(x?.id)||typeof x.number!=='string'||!/^M-[1-9]\d{0,14}$/.test(x.number)||x.mode!=='sandbox'||!date(x.createdAt)||!states.has(x.state)||
    !pos(x.totalMinor)||x.totalMinor>1000000||!Array.isArray(x.lines)||x.lines.length===0||x.lines.length>20)throw Error('invalid history');
 return {id:x.id,number:x.number,state:x.state,createdAt:x.createdAt,mode:'sandbox',totalMinor:x.totalMinor,lines:x.lines.map(l=>{
   if(l?.variantIndex!==0||!str(l?.productId,96)||!str(l.name,4096)||!pos(l.quantity)||l.quantity>99||!units.has(l.salesUnit))throw Error('invalid line');
   return {productId:l.productId,variantIndex:0,name:l.name,quantity:l.quantity,salesUnit:l.salesUnit};
 })};
}
module.exports=async({action,query,rpc,send,fail})=>{
 const list=action==='customers',before=query.get('before'),id=query.get('id');
 if(query.size!==1+Number(before!==null)+Number(!list)||(!list&&!uuid(id))||(list&&id!==null)||
    (before!==null&&!/^[1-9]\d{0,14}$/.test(before)))return fail(400,'invalid');
 const args={p_before:before===null?null:Number(before)};
 if(!list)args.p_id=id;
 const out=await rpc(list?'customers_v1':'customer_history_v1',args),field=list?'customers':'orders';
 if(!list&&out?.error==='not_found')return fail(404,'not_found');
 if(!Array.isArray(out?.[field])||out[field].length>25||
   (out.nextBefore!==null&&(!pos(out.nextBefore)||out[field].length!==25||(before!==null&&out.nextBefore>=Number(before)))))return fail(503,'unavailable');
 return send(200,{[field]:out[field].map(list?customer:history),nextBefore:out.nextBefore});
};
