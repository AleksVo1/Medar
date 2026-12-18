'use strict';
const {createHmac,timingSafeEqual} = require('node:crypto');
const {normalize:normalizeFulfillment} = require('../checkout/fulfillment');
const wayforpay = require('../server/medar-wayforpay');
const {enabled:crmEnabled,paused:crmPaused} = require('../server/medar-pickup-crm');
const draft = require('../server/medar-cart-drafts');
const hutko = require('../server/medar-hutko');
const {readSecret} = require('../server/medar-payment-credentials');
const {readPaymentMode,sandboxConfiguration} = require('../server/medar-payment-settings');

const methods = new Map([['catalog-availability','GET'],['catalog-start','POST'],['availability','GET'],['start','POST'],['status','GET'],['webhook','POST'],['hutko_hook','POST']]);
const errors = new Map([['invalid_promo',422],['insufficient_stock',409],['invalid',400],['unsupported_item',422],['conflict',409],['pending',409],['rate_limit',429],['unsupported_carrier',422]]);
const carriers = new Set(['pickup','novaposhta','ukrposhta']);
const statusList = new Set(['pending','paid','failed','expired','reversed']);
const handle = /^[a-zA-Z0-9_-]{43}$/;
const off = {available:false,mode:'off'};
const maxBody = 16384;
async function readJson(req,webhook) {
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
  // Some gateways post raw JSON with a form content type, which a serverless
  // runtime can preparse as a single key with an empty value.
  if (webhook && typeof value === 'object' && value &&
      /^application\/x-www-form-urlencoded(?:;|$)/i.test(req.headers['content-type'] || '')) {
    const keys = Object.keys(value);
    if (keys.length === 1 && value[keys[0]] === '') value = keys[0];
  }
  if (typeof value === 'string') {
    if (Buffer.byteLength(value) > maxBody) throw new Error('size');
    value = JSON.parse(value);
  }
  if (!value || typeof value !== 'object' || Array.isArray(value) ||
      Buffer.byteLength(JSON.stringify(value)) > maxBody) throw new Error('body');
  return value;
}

function cartError(data) {
  if (Object.keys(data).some(key=>!['requestId','items','carrier'].includes(key)) ||
      (Object.hasOwn(data,'carrier') && !carriers.has(data.carrier)) ||
      typeof data.requestId !== 'string' ||
      !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(data.requestId) ||
      !Array.isArray(data.items) || !data.items.length || data.items.length > 20) return 'invalid';
  const seen = new Set();
  for (const item of data.items) {
    if (!item || typeof item !== 'object' || Array.isArray(item) || Object.keys(item).length !== 3 ||
        typeof item.productId !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9_-]{0,95}$/.test(item.productId) ||
        !Number.isInteger(item.quantity) || item.quantity < 1 || item.quantity > 99 ||
        !Number.isInteger(item.variantIndex) || item.variantIndex < 0 || item.variantIndex > 99) return 'invalid';
    const key = item.productId+':'+item.variantIndex;
    if (seen.has(key)) return 'invalid';
    seen.add(key);
  }
  return null;
}

function handlerFactory(env=process.env,request=fetch,clock=Date.now) {
  return async (req,res) => {
    res.setHeader('Cache-Control','private, no-store');
    res.setHeader('Content-Type','application/json; charset=utf-8');
    res.setHeader('X-Content-Type-Options','nosniff');
    res.setHeader('X-Robots-Tag','noindex, nofollow');
    res.setHeader('Referrer-Policy','no-referrer');
    const send = (code,value) => { res.statusCode = code; return res.end(JSON.stringify(value)); };
    const fail = (code,error) => send(code,{error});
    const time = () => Math.floor(clock()/1000);
    let action;
    try {
      const query = new URL(req.url,'http://localhost').searchParams;
      action = query.get('action');
      if (!methods.has(action)) return fail(404,'not_found');
      if (req.method !== methods.get(action)) {
        res.setHeader('Allow',methods.get(action));
        return fail(405,'invalid');
      }
      const webhook = action === 'webhook' || action === 'hutko_hook', availability = action === 'availability' || action === 'catalog-availability';
      const catalog = action === 'catalog-start' || action === 'catalog-availability';
      const start = action === 'start' || action === 'catalog-start';
      if (query.getAll('action').length !== 1 ||
          query.size !== (webhook || action === 'status' ? 2 : 1)) return fail(400,'invalid');
      const config = sandboxConfiguration(env);
      if (!config) return availability ? send(200,off) : fail(503,'unavailable');
      const legacySelected = env.MEDAR_SANDBOX_GATEWAY==='wayforpay';
      if (action==='webhook' && !legacySelected) return fail(503,'unavailable');
      let providerName = catalog || action==='hutko_hook' || !legacySelected ? 'hutko' : 'wayforpay';
      if (start && (req.headers.origin !== config.site ||
          !/^application\/json(?:;|$)/i.test(req.headers['content-type'] || ''))) return fail(403,'invalid');
      if (Number(req.headers['content-length']) > maxBody) return fail(413,'invalid');
      if (webhook && !handle.test(query.get('k') || '')) return fail(403,'invalid');

      const rpc = async (name,args={}) => {
        const response = await request(config.db+'/rest/v1/rpc/medar_card_'+name,{
          method:'POST',headers:{apikey:config.dbSecret,Accept:'application/json','Content-Type':'application/json'},
          body:JSON.stringify(args),redirect:'error',signal:AbortSignal.timeout(5000)
        });
        if (!response.ok) throw new Error('checkout offline');
        return response.json();
      };
      if ((start || availability) && await readPaymentMode(env,request) !== 'sandbox')
        return availability ? send(200,off) : fail(503,'unavailable');
      if (availability) {
        if (!await readSecret(env,request,providerName)) return send(200,off);
        return send(200,(await rpc(catalog ? (crmEnabled(env)?'catalog_ready_v2':'catalog_ready_v1') : 'ready_v2')) === true ? {available:true,mode:'sandbox'} : off);
      }

      const mac = (purpose,value,encoding='base64url') => createHmac('sha256',config.dbSecret)
        .update('medar:card:sandbox:'+purpose+':'+value).digest(encoding);
      const adapter = name => name==='hutko'?hutko:wayforpay;
      const gateway = async name => {
        const testSecret = await readSecret(env,request,name);
        return testSecret ? adapter(name).gateway({...config,testSecret},request) : null;
      };
      const macScope = (name,purpose) => name==='hutko'?'hutko-v1:'+purpose:purpose;
      const digest = (id,name) => mac(macScope(name,'guest-lookup'),id,'hex');
      const notifyToken = (reference,name) => mac(macScope(name,'notify'),reference);
      const move = (order,state,url=null) => rpc(crmEnabled(env)?'move_v2':'move',{p_reference:order.reference,p_amount:order.amountKop,p_state:state,p_url:url});
      // 029 includes the deadline on fresh reservations. 030 restores the exact
      // same deadline on an idempotent replay or receipt lookup (none for legacy).
      // This optional read must never interfere with settlement or create a new hold.
      const windowFor = async hash => {
        try {return await rpc('receipt_window_v1',{p_hash:hash});} catch {return null;}
      };
      const windowFields = deadline => typeof deadline==='string' && Number.isFinite(Date.parse(deadline))
        ? {deadline:new Date(Date.parse(deadline)).toISOString(),serverNow:new Date(clock()).toISOString()} : {};
      let data;
      if (req.method === 'POST') {
        try { data = await readJson(req,webhook); } catch { return fail(400,'invalid'); }
      }

      if (start) {
        let extra = {};
        const draftRequired=catalog&&draft.enabled(env);
        {
          const {fulfillment,promoCode,expectedDiscountMinor,draftId,...cart} = data;
          if(draftId!==undefined&&(!draftRequired||!draft.isHandle(draftId)))return fail(400,'invalid');
          if(draftRequired&&crmPaused(env))return fail(503,'unavailable');
          if(draftRequired&&!draftId)return fail(409,'conflict');
          const recipient = normalizeFulfillment(cart.carrier,fulfillment);
          if (!recipient || (promoCode !== undefined && (typeof promoCode !== 'string' || promoCode.length > 32)) ||
              (promoCode ? (!Number.isSafeInteger(expectedDiscountMinor) || expectedDiscountMinor < 0 || expectedDiscountMinor > 1000000)
                        : expectedDiscountMinor !== undefined && expectedDiscountMinor !== 0)) return fail(400,'invalid');
          extra = {p_details_hash:mac('fulfillment',JSON.stringify(recipient),'hex'),
            p_code:promoCode || '',p_expected_discount:expectedDiscountMinor ?? 0,
            ...(draftRequired?{p_draft_hash:draft.digest(config.dbSecret,draftId)}:{})};
          data = cart;
          if (!catalog) {
            if (promoCode) return fail(422,'invalid_promo');
            extra={p_details_hash:extra.p_details_hash};
          }
        }
        const error = cartError(data);
        if (error) return fail(errors.get(error),error);
        const provider = await gateway(providerName);
        if (!provider) return fail(503,'unavailable');
        const id = mac(macScope(providerName,catalog ? 'catalog-guest-handle' : 'guest-handle'),data.requestId.toLowerCase());
        const order = await rpc(catalog ? (draftRequired?'catalog_reserve_v3':crmEnabled(env)?'catalog_reserve_v2':'catalog_reserve_v1') : 'legacy_reserve_v3',{
          p_hash:digest(id,providerName),p_items:data.items,p_carrier:data.carrier ?? 'pickup',...extra});
        if (order.error) {
          if (!errors.has(order.error)) return fail(503,'unavailable');
          return fail(errors.get(order.error),order.error);
        }
        const timed = catalog && crmEnabled(env);
        const result = (url,deadline) => ({id,url,status:'pending',mode:'sandbox',...(timed?windowFields(deadline):{})});
        if (order.url) {
          if (!adapter(providerName).validInvoiceUrl(order.url)) return fail(503,'unavailable');
          const deadline = timed ? (order.deadline || await windowFor(digest(id,providerName))) : null;
          if (deadline && Date.parse(deadline)<=clock()) return fail(409,'conflict');
          return send(200,result(order.url,deadline));
        }
        const callbackAction = providerName==='hutko'?'hutko_hook':'webhook';
        const serviceUrl = config.site+'/api/medar-checkout?action='+callbackAction+'&k='+notifyToken(order.reference,providerName);
        // No retry of CREATE_INVOICE, including on timeout: the durable
        // reservation prevents creating a second invoice for this requestId.
        if(catalog&&crmEnabled(env)){
          const remaining=Math.min(900,Math.floor((Date.parse(order.deadline)-clock())/1000));
          if(!Number.isInteger(remaining)||remaining<1)return fail(409,'conflict');
          order.ttlSeconds=remaining;
        }
        const url = await provider.create(order,serviceUrl,time());
        if (await move(order,'pending',url) !== 'pending') return fail(503,'unavailable');
        if(order.deadline&&Date.parse(order.deadline)<=clock())return fail(409,'conflict');
        return send(201,result(url,order.deadline));
      }

      let incoming,order,provider;
      if (webhook) {
        provider = await gateway(providerName);
        if (!provider) return fail(503,'unavailable');
        incoming = provider.verify(data);
        if (!incoming || !timingSafeEqual(Buffer.from(query.get('k')),Buffer.from(notifyToken(incoming.reference,providerName))))
          return fail(403,'invalid');
        order = await rpc('probe',{p_hash:null,p_reference:incoming.reference,p_amount:incoming.amountKop});
        if (!order || order.reference !== incoming.reference || order.amountKop !== incoming.amountKop)
          return fail(409,'conflict');
      } else {
        const id = query.get('id');
        if (!handle.test(id || '')) return fail(404,'not_found');
        for(const name of legacySelected ? ['wayforpay','hutko'] : ['hutko']) {
          order = await rpc('probe',{p_hash:digest(id,name),p_reference:null,p_amount:null});
          if(order){providerName=name; break;}
        }
        if (!order) return fail(404,'not_found');
      }

      let status = order.status;
      if (webhook || order.check) {
        provider ??= await gateway(providerName);
        if (!provider) return fail(503,'unavailable');
        const checked = await provider.check(order);
        if (incoming && incoming.status !== checked && checked !== 'reversed') return fail(503,'unavailable');
        if (checked !== status) status = await move(order,checked);
      }
      if (!statusList.has(status)) return fail(503,'unavailable');
      if (webhook) return send(200,provider.accept(order.reference,time()));
      const deadline = status==='pending' && crmEnabled(env) ? await windowFor(digest(query.get('id'),providerName)) : null;
      return send(200,{status,mode:'sandbox',...windowFields(deadline)});
    } catch {
      return (action === 'availability' || action === 'catalog-availability') ? send(200,off) : fail(503,'unavailable');
    }
  };
}
module.exports = handlerFactory();
module.exports.handlerFactory = handlerFactory;
