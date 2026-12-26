'use strict';
const {createHmac,timingSafeEqual} = require('node:crypto');
const {normalize:normalizeFulfillment} = require('../checkout/fulfillment');
const rozetka = require('../server/medar-rozetkapay');
const {enabled:crmEnabled,paused:crmPaused} = require('../server/medar-pickup-crm');
const draft = require('../server/medar-cart-drafts');
const {readRozetkaCredentials} = require('../server/medar-payment-credentials');
const {settingsRow,sandboxConfiguration} = require('../server/medar-payment-settings');

const methods = new Map([['catalog-availability','GET'],['catalog-start','POST'],['availability','GET'],['start','POST'],['status','GET'],['rz-webhook','POST']]);
const errors = new Map([['invalid_promo',422],['insufficient_stock',409],['invalid',400],['unsupported_item',422],['conflict',409],['pending',409],['rate_limit',429],['unsupported_carrier',422]]);
const carriers = new Set(['pickup','novaposhta','ukrposhta']);
const statusList = new Set(['pending','paid','failed','expired','reversed']);
const handle = /^[a-zA-Z0-9_-]{43}$/;
const off = {available:false,mode:'off'};
const maxBody = 16384;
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

// Do not stringify parsed JSON to verify a provider signature. Vercel's lazy
// req.body getter must not be read before the native stream.
async function wireBody(req) {
  const parts=[]; let size=0;
  if(typeof req[Symbol.asyncIterator]==='function'){
    for await(const part of req){ size+=Buffer.byteLength(part); if(size>maxBody)throw Error('size'); parts.push(Buffer.from(part)); }
    if(size)return Buffer.concat(parts);
  }
  const body=req.rawBody??req.body;
  if((typeof body==='string'||Buffer.isBuffer(body))&&Buffer.byteLength(body)>0&&Buffer.byteLength(body)<=maxBody)return Buffer.from(body);
  throw Error('raw body required');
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

function handlerFactory(env=process.env,request=fetch,clock=Date.now,verifyFixture) {
  return async (req,res) => {
    res.setHeader('Cache-Control','private, no-store');
    res.setHeader('Content-Type','application/json; charset=utf-8');
    res.setHeader('X-Content-Type-Options','nosniff');
    res.setHeader('X-Robots-Tag','noindex, nofollow');
    res.setHeader('Referrer-Policy','no-referrer');
    const send = (code,value) => { res.statusCode = code; return res.end(JSON.stringify(value)); };
    const fail = (code,error) => send(code,{error});
    let action, phase, reportDiagnostic=false;
    const blocked = diagnostic => {
      if (reportDiagnostic && diagnostic) res.setHeader('X-Medar-Checkout-Diagnostic',diagnostic);
      return (action === 'availability' || action === 'catalog-availability') ? send(200,off) : fail(503,'unavailable');
    };
    try {
      const query = new URL(req.url,'http://localhost').searchParams;
      action = query.get('action');
      if (!methods.has(action)) return fail(404,'not_found');
      if (req.method !== methods.get(action)) {
        res.setHeader('Allow',methods.get(action));
        return fail(405,'invalid');
      }
      const rzHook = action === 'rz-webhook', availability = action === 'availability' || action === 'catalog-availability';
      const catalog = action === 'catalog-start' || action === 'catalog-availability';
      const start = action === 'start' || action === 'catalog-start';
      if (query.getAll('action').length !== 1 ||
          query.size !== (rzHook || action === 'status' ? 2 : 1)) return fail(400,'invalid');
      reportDiagnostic = start || availability || action === 'status';
      const config = sandboxConfiguration(env);
      if (!config) return blocked('checkout_unconfigured');
      if (start && (!(req.headers.origin === config.site || require('../server/medar-access').originsFor(env).has(req.headers.origin)) ||
          !/^application\/json(?:;|$)/i.test(req.headers['content-type'] || ''))) return fail(403,'invalid');
      if (Number(req.headers['content-length']) > maxBody) return fail(413,'invalid');
      if (rzHook && !handle.test(query.get('k') || '')) return fail(403,'invalid');

      const rpc = async (name,args={}) => {
        const response = await request(config.db+'/rest/v1/rpc/medar_card_'+name,{
          method:'POST',headers:{apikey:config.dbSecret,Accept:'application/json','Content-Type':'application/json'},
          body:JSON.stringify(args),redirect:'error',signal:AbortSignal.timeout(5000)
        });
        if (!response.ok) throw new Error('checkout offline');
        return response.json();
      };
      if (start || availability) {
        phase = 'payment_settings_unavailable';
        if ((await settingsRow(env,request)).mode !== 'sandbox') return blocked('payment_disabled');
      }
      if (availability) {
        phase = 'test_key_unavailable';
        if (!await readRozetkaCredentials(env,request,verifyFixture)) return blocked(phase);
        if (await rpc('rozetka_ready_v1') !== true) return blocked('checkout_schema_unavailable');
        phase = 'checkout_readiness_unavailable';
        if ((await rpc(catalog ? (crmEnabled(env)?'catalog_ready_v2':'catalog_ready_v1') : 'ready_v2')) !== true)
          return blocked('checkout_not_ready');
        return send(200,{available:true,mode:'sandbox'});
      }

      const mac = (purpose,value,encoding='base64url') => createHmac('sha256',config.dbSecret)
        .update('medar:card:sandbox:'+purpose+':'+value).digest(encoding);
      const digest = id => mac('guest-lookup',id,'hex');
      const rzNotify = reference => mac('rozetkapay-notify',reference);
      const rzGateway = async () => { const credentials=await readRozetkaCredentials(env,request,verifyFixture);
        return credentials ? {api:rozetka.gateway(credentials,request),account:mac('rozetkapay-account',credentials.login,'hex')} : null; };
      // 029 includes the deadline on fresh reservations. 030 restores the exact
      // same deadline on an idempotent replay or receipt lookup (none for legacy).
      // This optional read must never interfere with settlement or create a new hold.
      const windowFor = async (hash,onError) => {
        try {return await rpc('receipt_window_v1',{p_hash:hash});} catch {onError?.();return null;}
      };
      const windowFields = deadline => typeof deadline==='string' && Number.isFinite(Date.parse(deadline))
        ? {deadline:new Date(Date.parse(deadline)).toISOString(),serverNow:new Date(clock()).toISOString()} : {};
      const publicHandle=query.get('id');
      const isStatus=action==='status';
      if(isStatus && !/^rz_[a-zA-Z0-9_-]{43}$/.test(publicHandle||''))return fail(404,'not_found');
      if(rzHook || isStatus) {
        let current, incoming;
        if(rzHook){
          if(!/^application\/json(?:;|$)/i.test(req.headers['content-type']||''))return fail(400,'invalid');
          let bytes; try{bytes=await wireBody(req);}catch{return fail(400,'invalid');}
          current=await rzGateway(); if(!current)return blocked('test_key_unavailable');
          incoming=current.api.verify(bytes,req.headers['x-rozetkapay-signature']);
          if(!incoming || !timingSafeEqual(Buffer.from(query.get('k')),Buffer.from(rzNotify(incoming.reference))))return fail(403,'invalid');
        }
        phase='status_lookup_unavailable';
        const row=await rpc('rozetka_probe_v1',{p_hash:isStatus?digest(publicHandle.slice(3)):null,p_reference:incoming?.reference??null});
        if(!row)return rzHook?fail(503,'unavailable'):fail(404,'not_found');
        if(!statusList.has(row.status))return blocked('status_record_invalid');
        if(incoming && (incoming.id!==row.paymentId||incoming.reference!==row.reference))return fail(409,'conflict');
        let state=row.status;
        if(row.check){
          phase='test_key_unavailable'; current??=await rzGateway();
          if(!current || current.account!==row.accountTag)return blocked(phase);
          phase='status_check_unavailable';
          const verified=await current.api.check(row);
          if(incoming?.terminal && verified==='pending')return fail(503,'unavailable');
          if(verified!==state){
            phase='status_state_not_saved'; state=await rpc('rozetka_result_v1',{p_reference:row.reference,p_id:row.paymentId,p_amount:row.amountKop,
              p_account:current.account,p_state:verified}); if(!statusList.has(state))return blocked(phase);
          }
        }
        if(rzHook)return send(200,{ok:true});
        const deadline=state==='pending'&&crmEnabled(env)?await windowFor(digest(publicHandle.slice(3))):null;
        return send(200,{status:state,mode:'sandbox',...windowFields(deadline)});
      }
      let data;
      if (req.method === 'POST') {
        try { data = await readJson(req); } catch { return fail(400,'invalid'); }
      }

      if (start) {
        let extra = {}, contacts;
        const draftRequired=catalog&&draft.enabled(env);
        {
          const {fulfillment,promoCode,expectedDiscountMinor,draftId,...cart} = data;
          if(draftId!==undefined&&(!draftRequired||!draft.isHandle(draftId)))return fail(400,'invalid');
          if(draftRequired&&crmPaused(env))return blocked('checkout_paused');
          if(draftRequired&&!draftId)return fail(409,'conflict');
          const recipient = normalizeFulfillment(cart.carrier,fulfillment);
          if (!recipient || (promoCode !== undefined && (typeof promoCode !== 'string' || promoCode.length > 32)) ||
              (promoCode ? (!Number.isSafeInteger(expectedDiscountMinor) || expectedDiscountMinor < 0 || expectedDiscountMinor > 1000000)
                        : expectedDiscountMinor !== undefined && expectedDiscountMinor !== 0)) return fail(400,'invalid');
          contacts={p_buyer:{name:recipient.name,phone:recipient.phone},p_receiver:recipient.receiver||{name:recipient.name,phone:recipient.phone}};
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
        phase = 'test_key_unavailable';
        const provider = await rzGateway();
        if (!provider) return blocked(phase);
        phase = 'reservation_unavailable';
        const id = mac(catalog ? 'catalog-guest-handle' : 'guest-handle',data.requestId.toLowerCase());
        const order = await rpc('rozetka_reserve_contacts_v1',{...contacts,p_account:provider.account,
          p_variant:catalog ? (draftRequired?'catalog_reserve_v3':crmEnabled(env)?'catalog_reserve_v2':'catalog_reserve_v1') : 'legacy_reserve_v3',
          p_args:{p_hash:digest(id),p_items:data.items,p_carrier:data.carrier ?? 'pickup',...extra}});
        if (order.error) {
          if (!errors.has(order.error)) return blocked(phase);
          return fail(errors.get(order.error),order.error);
        }
        const timed = catalog && crmEnabled(env);
        const result = (url,deadline) => ({id:'rz_'+id,url,status:'pending',mode:'sandbox',...(timed?windowFields(deadline):{})});
        if (order.url) {
          if (!rozetka.validInvoiceUrl(order.url)) return blocked('stored_invoice_link_rejected');
          const deadline = timed ? (order.deadline || await windowFor(digest(id))) : null;
          if (deadline && Date.parse(deadline)<=clock()) return fail(409,'conflict');
          return send(200,result(order.url,deadline));
        }
        const serviceUrl = config.site+'/api/medar-checkout?action=rz-webhook&k='+rzNotify(order.reference);
        // No retry of a provider creation request, including on timeout: the durable
        // reservation prevents creating a second invoice for this requestId.
        if(catalog&&crmEnabled(env)){
          const remaining=Math.min(900,Math.floor((Date.parse(order.deadline)-clock())/1000));
          if(!Number.isInteger(remaining)||remaining<60)return fail(409,'conflict');
          order.ttlSeconds=remaining;
        }
        phase = 'invoice_creation_failed';
        const {url,id:providerId} = await provider.api.create(order,serviceUrl,config.site+'/#/order-success');
        phase = 'invoice_state_not_saved';
        if (await rpc('rozetka_open_v1',{p_reference:order.reference,p_amount:order.amountKop,p_account:provider.account,
          p_id:providerId,p_url:url}) !== true) return blocked(phase);
        if(order.deadline&&Date.parse(order.deadline)<=clock())return fail(409,'conflict');
        await require('../server/medar-telegram').notifyOrder(env,request,{
          payment:'card',
          orderNumber:order.reference||'',
          carrier:data?.carrier||'',
          amountUah:Number.isFinite(order.amountKop)?(order.amountKop/100).toFixed(2):undefined,
          items:Array.isArray(data?.items)?data.items:[],
          promoCode:extra?.p_code||''
        });
        return send(201,result(url,order.deadline));
      }

      return fail(404,'not_found');
    } catch (error) {
      return blocked(rozetka.diagnostic(error) || phase);
    }
  };
}
module.exports = handlerFactory();
module.exports.handlerFactory = handlerFactory;
