'use strict';
// CRM is deliberately opt-in. Once selected, storage errors do not create a local/legacy receipt.
const {readToken}=require('./medar-access');
const customers=require('./medar-customers');
const {customersStage2Enabled}=require('./medar-customers-rollout');
const cardOrders=require('./medar-card-orders');
const readSmallJson=require('./medar-small-json');
const uuid=v=>typeof v==='string'&&/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(v);
const int=n=>Number.isSafeInteger(n)&&n>0;
const enabled=env=>env.MEDAR_CRM_PICKUP_ENABLED==='true';
const paused=env=>env.MEDAR_CRM_PICKUP_DISABLED==='true';
const pickupReady=async(env,rpc)=>!paused(env)&&await rpc('pickup_ready_v2')===true;
const staffActions=new Set(['orders','order-metrics','customers','customer-history','card-orders','order-transition','payment-review']);
const actions=new Set(['ready','issue','cancel']);
const states=new Set(['new','ready','issued','cancelled']);
const events=new Set(['created','ready','issued','cancelled']);
const units=new Set(['piece','kilogram','100g']);
function dto(o){
  if(!uuid(o?.id)||!int(o.sequence)||o.number!=='M-'+o.sequence||!int(o.revision)||!states.has(o.state)||
    o.mode!=='sandbox'||o.paymentState!=='unpaid'||typeof o.createdAt!=='string'||
    !Number.isInteger(o.subtotalMinor)||!Number.isInteger(o.discountMinor)||o.subtotalMinor-o.discountMinor!==o.totalMinor||
    !o.recipient||typeof o.recipient.name!=='string'||typeof o.recipient.phone!=='string'||
    !Array.isArray(o.lines)||!o.lines.length||!Array.isArray(o.events))throw Error('invalid order');
  return {id:o.id,number:o.number,sequence:o.sequence,revision:o.revision,createdAt:o.createdAt,state:o.state,
    mode:'sandbox',paymentState:'unpaid',recipient:{name:o.recipient.name,phone:o.recipient.phone},
    subtotalMinor:o.subtotalMinor,discountMinor:o.discountMinor,totalMinor:o.totalMinor,
    lines:o.lines.map(l=>{if(typeof l.name!=='string'||typeof l.productId!=='string'||!int(l.quantity)||!int(l.unitPriceMinor)||!units.has(l.salesUnit))throw Error('invalid line');
      return {name:l.name,productId:l.productId,quantity:l.quantity,unitPriceMinor:l.unitPriceMinor,salesUnit:l.salesUnit};}),
    events:o.events.map(e=>{if(!events.has(e.type)||typeof e.at!=='string')throw Error('invalid event');return {type:e.type,at:e.at};})};
}

async function staff(req,env,request,config){
  const token=readToken(req);
  if(!token)return {error:'unauthorized',status:401};
  const owner=(env.MEDAR_OWNER_IDS||'').split(',').map(s=>s.trim()).filter(uuid);
  const seller=(env.MEDAR_SELLER_IDS||'').split(',').map(s=>s.trim()).filter(uuid);
  if(!env.SUPABASE_PUBLISHABLE_KEY?.startsWith('sb_publishable_')||!owner.length||owner.some(id=>seller.includes(id)))return {error:'unavailable',status:503};
  const response=await request(config.db+'/auth/v1/user',{headers:{apikey:env.SUPABASE_PUBLISHABLE_KEY,Authorization:'Bearer '+token},redirect:'error',signal:AbortSignal.timeout(5000)});
  if(!response.ok)return response.status===401||response.status===403?{error:'unauthorized',status:401}:{error:'unavailable',status:503};
  const u=await response.json();
  return uuid(u.id)&&u.email_confirmed_at&&(owner.includes(u.id)||seller.includes(u.id))?{id:u.id}:{error:'forbidden',status:403};
}
async function handleStaff({req,res,env,request,config,query,action,rpc,send,fail}){
  res.setHeader('Vary','Cookie, Origin');
  if(req.headers['sec-fetch-site']==='cross-site'||(req.headers.origin!==undefined&&req.headers.origin!==config.site))return fail(403,'origin');
  if(req.method==='POST'&&(req.headers.origin!==config.site||!/^application\/json(?:;|$)/i.test(req.headers['content-type']||'')))return fail(403,'origin');
  const user=await staff(req,env,request,config);
  if(user.error)return fail(user.status,user.error);
  // Atomic CRM rollout: the old staff list returned full phone numbers to each list page.
  // Never fall back to it once the masked directory is active, even if its SQL is unavailable.
  if(action==='customers'&&customersStage2Enabled(env))return fail(410,'retired');
  if(!enabled(env))return fail(503,'unavailable');
  if(action==='order-metrics')return require('./medar-metrics')({action,query,rpc,send,fail});
  if(action==='customers'||action==='customer-history')return customers({action,query,rpc,send,fail});
  if(action==='card-orders')return cardOrders({query,rpc,send,fail});
  if(action==='payment-review'){
    const out=await rpc('pickup_payment_review_v1');
    if(!Array.isArray(out?.cases)||out.cases.length>50)return fail(503,'unavailable');
    return send(200,{cases:out.cases.map(v=>{
      if(!/^MD[0-9a-f]{32}$/.test(v.reference)||!['paid','reversed'].includes(v.state)||typeof v.verifiedAt!=='string'||!int(v.amountMinor))throw Error('invalid case');
      return {reference:v.reference,state:v.state,verifiedAt:v.verifiedAt,amountMinor:v.amountMinor};
    })});
  }
  if(action==='orders'){
    const before=query.get('before');
    if(before!==null&&(!/^[1-9][0-9]{0,14}$/.test(before)||!int(Number(before))))return fail(400,'invalid');
    const list=await rpc('pickup_list_v1',{p_before:before===null?null:Number(before)});
    if(!Array.isArray(list?.orders)||list.orders.length>50||!(list.nextBefore===null||int(list.nextBefore)))return fail(503,'unavailable');
    return send(200,{orders:list.orders.map(dto),nextBefore:list.nextBefore});
  }
  if(paused(env))return fail(503,'unavailable');
  let data;
  try{data=await readSmallJson(req);}catch{return fail(400,'invalid');}
  if(!data||Object.keys(data).sort().join(',')!=='action,id,revision'||!uuid(data.id)||!int(data.revision)||data.revision>2147483647||!actions.has(data.action))return fail(400,'invalid');
  const out=await rpc('pickup_transition_v1',{p_id:data.id,p_revision:data.revision,p_action:data.action,p_staff:user.id});
  if(out?.error==='not_found')return fail(404,'not_found');
  if(out?.error==='conflict')return fail(409,'conflict');
  if(out?.error)return fail(503,'unavailable');
  return send(200,{order:dto(out?.order)});
}
async function handleStock({env,rpc,send,fail}){
  if(!enabled(env)||!await pickupReady(env,rpc))return fail(503,'unavailable');
  const data=await rpc('pickup_stock_v1');
  if(!Array.isArray(data?.adjustments))return fail(503,'unavailable');
  return send(200,{adjustments:data.adjustments.map(x=>{
    if(!/^[A-Za-z0-9][A-Za-z0-9_-]{0,95}$/.test(x.productId)||!Number.isSafeInteger(x.availableUnits)||x.availableUnits<0)throw Error('invalid stock');
    return {productId:x.productId,availableUnits:x.availableUnits};
  })});
}
module.exports={enabled,paused,pickupReady,staffActions,handleStaff,handleStock};

// Share exactly the CRM session/role checks with staff-only storefront reorder quotes.
module.exports.authenticateStaff=staff;
