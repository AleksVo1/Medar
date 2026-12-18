'use strict';
// Called only after sandbox mode, authenticated staff membership and the CRM gate.
const id = value => typeof value==='string' && /^[a-f0-9]{32}$/.test(value);
const states = new Set(['creating','pending','paid','failed','expired','reversed']);
const carriers = new Set(['novaposhta','ukrposhta','pickup']);
const positive = (n, max) => Number.isSafeInteger(n) && n>0 && n<=max;
function project(o) {
  if (!id(o?.id) || o.mode!=='sandbox' || !states.has(o.state) || !carriers.has(o.carrier) ||
    typeof o.reviewRequired!=='boolean' || typeof o.createdAt!=='string' || !Number.isFinite(Date.parse(o.createdAt)) ||
    !positive(o.totalMinor,1000000) || !Array.isArray(o.lines) || !positive(o.lines.length,20)) throw Error('invalid card order');
  return {id:o.id,mode:'sandbox',createdAt:o.createdAt,carrier:o.carrier,state:o.state,
    reviewRequired:o.reviewRequired,totalMinor:o.totalMinor,lines:o.lines.map(l=>{
      if(typeof l?.name!=='string'||!l.name.trim()||!positive(l.quantity,99)||!positive(l.unitPriceMinor,1000000))throw Error('invalid line');
      return {name:l.name,quantity:l.quantity,unitPriceMinor:l.unitPriceMinor};
    })};
}
module.exports=async ({query,rpc,send,fail})=>{
  const before=query.get('before');
  if(before!==null&&!id(before))return fail(400,'invalid');
  const out=await rpc('card_orders_v1',{p_before:before});
  if(!Array.isArray(out?.orders)||out.orders.length>50)return fail(503,'unavailable');
  const orders=out.orders.map(project),next=out.nextBefore;
  if(new Set(orders.map(o=>o.id)).size!==orders.length || orders.some(o=>o.id===before) ||
    !(next===null || (orders.length===50 && id(next) && next===orders.at(-1).id)))return fail(503,'unavailable');
  return send(200,{orders,nextBefore:next});
};
