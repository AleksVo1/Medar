'use strict';
const {createHmac} = require('node:crypto');
const {originsFor,siteOriginFor} = require('../server/medar-access');
const {normalize} = require('../checkout/fulfillment');
const crm = require('../server/medar-pickup-crm');
const draft = require('../server/medar-cart-drafts');
const pos = require('../server/medar-pos');
const customerDirectory = require('../server/medar-customer-directory');
const gifts = require('../server/medar-gift-drafts');
const overview = require('../server/medar-overview');
const testStore = 'https://medarstore.vercel.app';

const methods = new Map([['availability','GET'],['start','POST'],['status','GET'],['catalog-availability','GET'],['catalog-start','POST'],['orders','GET'],['order-metrics','GET'],['customers','GET'],['customer-history','GET'],['card-orders','GET'],['order-transition','POST'],['pickup-stock','GET'],['payment-review','GET'],...draft.flags,...pos.actions,...customerDirectory.actions,...gifts.actions,...overview.actions]);
const errors = new Map([['invalid',400],['invalid_promo',422],['unsupported_item',422],['conflict',409],['unsupported_carrier',422],['rate_limit',429],['insufficient_stock',409],['unavailable',503]]);
const carriers = new Set(['novaposhta','ukrposhta','pickup']);
const handle = /^[a-zA-Z0-9_-]{43}$/;
const off = {available:false,mode:'off'};
const maxBody = 16384;

function configuration(env) {
  const site = env.MEDAR_COD_TEST_ORIGIN || siteOriginFor(env) || testStore;
  const db = env.SUPABASE_URL?.replace(/\/$/,'');
  const dbSecret = env.MEDAR_DB_SECRET_KEY;
  if (env.MEDAR_COD_TEST_DISABLED === 'true' ||
      !/^https:\/\/[a-z0-9.-]+$/.test(site) || !originsFor(env).has(site) ||
      !/^https:\/\/[a-z0-9-]+\.supabase\.co$/.test(db) || !dbSecret?.startsWith('sb_secret_')) return null;
  return {site,db,dbSecret};
}

async function readJson(req) {
  let value = req.body;
  if (value == null) {
    let size = 0; const pieces = [];
    for await (const part of req) {
      size += Buffer.byteLength(part);
      if (size > maxBody) throw new Error('size');
      pieces.push(Buffer.from(part));
    }
    value = Buffer.concat(pieces);
  }
  if (Buffer.isBuffer(value)) value = value.toString('utf8');
  if (typeof value === 'string') {
    if (Buffer.byteLength(value) > maxBody) throw new Error('size');
    value = JSON.parse(value);
  }
  if (!value || typeof value !== 'object' || Array.isArray(value) ||
      Buffer.byteLength(JSON.stringify(value)) > maxBody) throw new Error('body');
  return value;
}

function cartError(data) {
  if (Object.keys(data).some(k=>!['requestId','items','carrier','fulfillment','promoCode','expectedDiscountMinor'].includes(k)) || !normalize(data.carrier,data.fulfillment) ||
      (data.promoCode===undefined ? data.expectedDiscountMinor!==undefined : (typeof data.promoCode!=='string' || !/^[A-Z0-9_-]{3,32}$/.test(data.promoCode) || !Number.isSafeInteger(data.expectedDiscountMinor) || data.expectedDiscountMinor<0 || data.expectedDiscountMinor>1000000)) || !carriers.has(data.carrier) || typeof data.requestId !== 'string' ||
      !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(data.requestId) ||
      !Array.isArray(data.items) || !data.items.length || data.items.length > 20) return 'invalid';
  const seen = new Set();
  for (const item of data.items) {
    if (!item || typeof item !== 'object' || Array.isArray(item) || Object.keys(item).length !== 3 ||
        typeof item.productId !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9_-]{0,95}$/.test(item.productId) ||
        !Number.isInteger(item.quantity) || item.quantity < 1 ||
        item.quantity > 99 || !Number.isInteger(item.variantIndex) ||
        item.variantIndex < 0 || item.variantIndex > 99) return 'invalid';
    const key = item.productId+':'+item.variantIndex;
    if (seen.has(key)) return 'invalid';
    seen.add(key);
  }
  return null;
}

function handlerFactory(env=process.env,request=fetch) {
  return async (req,res) => {
    res.setHeader('Cache-Control','private, no-store');
    res.setHeader('Content-Type','application/json; charset=utf-8');
    res.setHeader('X-Content-Type-Options','nosniff');
    res.setHeader('X-Robots-Tag','noindex, nofollow');
    res.setHeader('Referrer-Policy','no-referrer');
    const send = (code,value) => { res.statusCode = code; return res.end(JSON.stringify(value)); };
    const fail = (code,error) => send(code,{error});
    let action, phase = 'config';
    const fail503 = code => {
      if (code) res.setHeader('X-Medar-Cod-Diagnostic', code);
      return fail(503, 'unavailable');
    };
    try {
      const query = new URL(req.url,'http://localhost').searchParams;
      action = query.get('action');
      if (!methods.has(action)) return fail(404,'not_found');
      if (req.method !== methods.get(action)) {
        res.setHeader('Allow',methods.get(action));
        return fail(405,'invalid');
      }
      const availability = (action === 'availability' || action === 'catalog-availability');
      if (query.getAll('action').length !== 1 ||
          (!overview.actions.has(action) && !gifts.actions.has(action) && !customerDirectory.actions.has(action) && !['customers','customer-history'].includes(action) && query.size !== (action === 'status' || action === 'draft-status' || ((action==='orders' || action==='card-orders' || action==='pos-orders' || action==='pos-items') && query.has('before')) ? 2 : 1))) return fail(400,'invalid');
      const config = configuration(env);
      if (!config || (env.MEDAR_CHECKOUT_MODE ?? 'sandbox') !== 'sandbox') return availability ? send(200,off) : fail503('cod_unconfigured');
      if ((action === 'start' || action === 'catalog-start') && (!(req.headers.origin === config.site || originsFor(env).has(req.headers.origin)) ||
          !/^application\/json(?:;|$)/i.test(req.headers['content-type'] || ''))) return fail(403,'invalid');
      if (Number(req.headers['content-length']) > maxBody) return fail(413,'invalid');

      const rpc = async (name,args={}) => {
        const response = await request(config.db+'/rest/v1/rpc/medar_cod_'+name,{
          method:'POST',headers:{apikey:config.dbSecret,Accept:'application/json','Content-Type':'application/json'},
          body:JSON.stringify(args),redirect:'error',signal:AbortSignal.timeout(5000)
        });
        if (!response.ok) throw new Error('rpc:'+name+':'+response.status);
        return response.json();
      };
      const context = {req,res,env,request,config,query,action,rpc,readJson,send,fail};
      if (pos.actions.has(action)) { phase = 'pos'; return await pos.route(context); }
      if (customerDirectory.actions.has(action)) { phase = 'customers'; return await customerDirectory.route(context); }
      if (gifts.actions.has(action)) { phase = 'gifts'; return await gifts.route(context); }
      if (overview.actions.has(action)) { phase = 'overview'; return await overview.route(context); }
      if (crm.staffActions.has(action)) { phase = 'crm_staff'; return await crm.handleStaff(context); }
      if (draft.flags.has(action)) { phase = 'draft'; return await draft.route(context); }
      if (action==='pickup-stock'){
        phase = 'pickup_stock';
        if(draft.enabled(env))return await draft.stock(context);
        if(crm.enabled(env)){
          try{return await draft.stock(context);}catch{/* 031 not yet installed: preserve v1 projection. */}
        }
        return await crm.handleStock(context);
      }
      if (availability) {
        phase = 'availability';
        const base=await rpc(action==='catalog-availability'?'catalog_ready_v2':'ready_v2');
        const availabilityDTO=base===true?{available:true,mode:'sandbox'}:off;
        if(action==='catalog-availability'&&crm.enabled(env)){
          let pickupAvailable=false;
          if(base===true){try{pickupAvailable=await crm.pickupReady(env,rpc);}catch{/* Not migrated: other carriers stay available. */}}
          let draftAvailable=false;
          if(draft.enabled(env)){
            try{draftAvailable=base===true&&await draft.ready(env,rpc);}catch{/* schema unavailable */}
            pickupAvailable=pickupAvailable&&draftAvailable;
          }
          let deliveryAvailable=false;
          try{deliveryAvailable=base===true&&!crm.paused(env)&&await rpc('delivery_ready_v1')===true&&(!draft.enabled(env)||draftAvailable);}catch{}
          return send(200,{...availabilityDTO,pickupCrm:true,pickupAvailable,deliveryAvailable,
            ...(draft.enabled(env)?{draftEnabled:true,draftAvailable}:{})});
        }
        return send(200,availabilityDTO);
      }

      const mac = (purpose,value,encoding='base64url') => createHmac('sha256',config.dbSecret)
        .update('medar:cod:sandbox:'+purpose+':'+value).digest(encoding);
      const digest = id => mac('guest-lookup',id,'hex');
      if (action === 'status') {
        phase = 'status';
        const id = query.get('id');
        if (!handle.test(id || '')) return fail(404,'not_found');
        const status = await rpc('status',{p_hash:digest(id)});
        if (status === null) return fail(404,'not_found');
        return status === 'unpaid' ? send(200,{status,mode:'sandbox'}) : fail503('status_invalid');
      }

      let data;
      try { data = await readJson(req); } catch { return fail(400,'invalid'); }
      const draftRequired=action==='catalog-start'&&draft.enabled(env);
      let lease={};
      if(Object.hasOwn(data,'draftId')){
        if(!draftRequired||!draft.isHandle(data.draftId))return fail(400,'invalid');
        lease={p_draft_hash:draft.digest(config.dbSecret,data.draftId)};
        const {draftId,...cart}=data; data=cart;
      }
      if(draftRequired){
        if(crm.paused(env))return fail503('crm_paused');
        if(!lease.p_draft_hash)return fail(409,'conflict');
      }
      const error = cartError(data);
      if (error) return fail(errors.get(error),error);
      // The high-entropy checkout ID yields a private receipt capability.
      // Legacy receipts store only a digest. Opt-in CRM pickups additionally store the normalized recipient for staff.
      const id = mac(action === 'catalog-start' ? 'catalog-guest-handle' : 'guest-handle',data.requestId.toLowerCase());
      const items = data.items.slice().sort((a,b)=>a.productId === b.productId
        ? a.variantIndex - b.variantIndex : a.productId < b.productId ? -1 : 1);
      const useCrm=action==='catalog-start'&&crm.enabled(env);
      phase = 'pickup_ready';
      if(useCrm&&!(data.carrier==='pickup'?await crm.pickupReady(env,rpc):!crm.paused(env)&&await rpc('delivery_ready_v1')===true))return fail503('pickup_not_ready');
      const recipient=normalize(data.carrier,data.fulfillment);
      const delivery={...recipient.delivery,...(recipient.receiver?{receiverName:recipient.receiver.name,receiverPhone:recipient.receiver.phone}:{})};
      phase = useCrm ? 'pickup_create_rpc' : 'order_rpc';
      const order=useCrm?await rpc(data.carrier==='pickup'?(recipient.receiver?'pickup_receiver_v1':recipient.delivery.pickupSlot?'pickup_slot_v1':draftRequired?'pickup_create_v2':'pickup_create_v1'):(draftRequired?'delivery_create_v2':'delivery_create_v1'),{
        p_hash:digest(id),p_request_hash:mac('pickup-request',JSON.stringify([items.map(x=>[x.productId,x.variantIndex,x.quantity]),recipient,data.promoCode??null,data.expectedDiscountMinor??0,...(data.carrier==='pickup'?[]:[data.carrier])]),'hex'),
        p_items:items,p_name:recipient.name,p_phone:recipient.phone,p_promo:data.promoCode??null,p_discount:data.expectedDiscountMinor??0,...lease,...(data.carrier==='pickup'&&recipient.receiver?{p_delivery:delivery}:recipient.delivery.pickupSlot?{p_slot:recipient.delivery.pickupSlot}:{}),
        ...(data.carrier==='pickup'?{}:{p_carrier:data.carrier,p_delivery:delivery})
      }):await rpc(draftRequired?'order_v4':action==='catalog-start'&&crm.enabled(env)?'order_v3':'order_v2',{p_hash:digest(id),p_carrier:data.carrier,p_items:items,p_shared:action==='catalog-start',p_details_hash:mac('fulfillment',JSON.stringify(normalize(data.carrier,data.fulfillment)),'hex'),p_promo:data.promoCode??null,p_discount:data.expectedDiscountMinor??0,...lease});
      if (errors.has(order?.error)) return fail(errors.get(order.error),order.error);
      if (order?.status !== 'unpaid' || typeof order.created !== 'boolean' || order.error)
        return fail503('order_response_invalid');
      if(useCrm&&!/^M-[1-9][0-9]{0,14}$/.test(order.orderNumber||''))return fail503('pickup_number_invalid');
      if(order.created){
        const tg = await require('../server/medar-telegram').notifyOrder(env,request,{
          payment:'cod',
          orderNumber:order.orderNumber||'',
          carrier:data.carrier,
          name:recipient?.name||'',
          phone:recipient?.phone||'',
          city:recipient.delivery.city||'',
          point:recipient.delivery.point||'',
          items,
          promoCode:data.promoCode||'',
          discountMinor:data.expectedDiscountMinor??0
        });
        res.setHeader('X-Medar-Telegram', tg.ok ? 'sent' : tg.reason || 'failed');
      }
      return send(order.created ? 201 : 200,{id,status:'unpaid',mode:'sandbox',...(useCrm?{orderNumber:order.orderNumber}:{})});
    } catch {
      return (action === 'availability' || action === 'catalog-availability') ?
        send(200,action==='catalog-availability'&&draft.enabled(env)?{...off,draftEnabled:true,draftAvailable:false}:off) : fail503(phase);
    }
  };
}
module.exports = handlerFactory();
module.exports.handlerFactory = handlerFactory;
