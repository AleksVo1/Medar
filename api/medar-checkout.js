'use strict';
const {createHmac,timingSafeEqual} = require('node:crypto');
const {originsFor} = require('../server/medar-access');
const {gateway,validInvoiceUrl} = require('../server/medar-wayforpay');

const methods = new Map([['availability','GET'],['start','POST'],['status','GET'],['webhook','POST']]);
const errors = new Map([['invalid',400],['unsupported_item',422],['conflict',409],['pending',409],['rate_limit',429]]);
const statusList = new Set(['pending','paid','failed','expired','reversed']);
const handle = /^[a-zA-Z0-9_-]{43}$/;
const off = {available:false,mode:'off'};
const maxBody = 16384;
// Public integration credentials for the fixed WayForPay test merchant only.
// https://wiki.wayforpay.com/view/852472
const publicDemoKey = 'flk3409refn54t54t*FNJRET';
const testStore = 'https://medarstore.vercel.app';

function configuration(env) {
  const site = env.MEDAR_CHECKOUT_ORIGIN || testStore;
  const db = env.SUPABASE_URL?.replace(/\/$/,'');
  const dbSecret = env.MEDAR_DB_SECRET_KEY, testSecret = env.MEDAR_WFP_TEST_SECRET ?? publicDemoKey;
  if ((env.MEDAR_CHECKOUT_MODE ?? 'sandbox') !== 'sandbox' ||
      !/^https:\/\/[a-z0-9.-]+$/.test(site) || !originsFor(env).has(site) ||
      !/^https:\/\/[a-z0-9-]+\.supabase\.co$/.test(db) || !dbSecret?.startsWith('sb_secret_') ||
      typeof testSecret !== 'string' || !/^[\x21-\x7e]{16,128}$/.test(testSecret)) return null;
  return {site,db,dbSecret,testSecret};
}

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
  if (Object.keys(data).length !== 2 || typeof data.requestId !== 'string' ||
      !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(data.requestId) ||
      !Array.isArray(data.items) || !data.items.length || data.items.length > 20) return 'invalid';
  if (data.items.length !== 1) return 'unsupported_item';
  const item = data.items[0];
  if (!item || typeof item !== 'object' || Array.isArray(item) || Object.keys(item).length !== 3 ||
      typeof item.productId !== 'string' || !Number.isInteger(item.quantity) || item.quantity < 1 ||
      item.quantity > 99 || !Number.isInteger(item.variantIndex)) return 'invalid';
  if (item.productId !== 'nuts-mix' || item.variantIndex !== 0 || item.quantity > 5) return 'unsupported_item';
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
      const webhook = action === 'webhook', availability = action === 'availability';
      if (query.getAll('action').length !== 1 ||
          query.size !== (webhook || action === 'status' ? 2 : 1)) return fail(400,'invalid');
      const config = configuration(env);
      if (!config) return availability ? send(200,off) : fail(503,'unavailable');
      if (action === 'start' && (req.headers.origin !== config.site ||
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
      if (availability) return send(200,(await rpc('ready')) === true ? {available:true,mode:'sandbox'} : off);

      const mac = (purpose,value,encoding='base64url') => createHmac('sha256',config.dbSecret)
        .update('medar:card:sandbox:'+purpose+':'+value).digest(encoding);
      const digest = id => mac('guest-lookup',id,'hex');
      const provider = gateway(config,request);
      const move = (order,state,url=null) => rpc('move',{p_reference:order.reference,p_amount:order.amountKop,p_state:state,p_url:url});
      let data;
      if (req.method === 'POST') {
        try { data = await readJson(req,webhook); } catch { return fail(400,'invalid'); }
      }

      if (action === 'start') {
        const error = cartError(data);
        if (error) return fail(errors.get(error),error);
        const id = mac('guest-handle',data.requestId.toLowerCase());
        const order = await rpc('reserve',{p_hash:digest(id),p_items:data.items});
        if (order.error) {
          if (!errors.has(order.error)) return fail(503,'unavailable');
          return fail(errors.get(order.error),order.error);
        }
        const result = url => ({id,url,status:'pending',mode:'sandbox'});
        if (order.url) return validInvoiceUrl(order.url) ? send(200,result(order.url)) : fail(503,'unavailable');
        const serviceUrl = config.site+'/api/medar-checkout?action=webhook&k='+mac('notify',order.reference);
        // No retry of CREATE_INVOICE, including on timeout: the durable
        // reservation prevents creating a second invoice for this requestId.
        const url = await provider.create(order,serviceUrl,time());
        if (await move(order,'pending',url) !== 'pending') return fail(503,'unavailable');
        return send(201,result(url));
      }

      let incoming,order;
      if (webhook) {
        incoming = provider.verify(data);
        if (!incoming || !timingSafeEqual(Buffer.from(query.get('k')),Buffer.from(mac('notify',incoming.reference))))
          return fail(403,'invalid');
        order = await rpc('probe',{p_hash:null,p_reference:incoming.reference,p_amount:incoming.amountKop});
        if (!order || order.reference !== incoming.reference || order.amountKop !== incoming.amountKop)
          return fail(409,'conflict');
      } else {
        const id = query.get('id');
        if (!handle.test(id || '')) return fail(404,'not_found');
        order = await rpc('probe',{p_hash:digest(id),p_reference:null,p_amount:null});
        if (!order) return fail(404,'not_found');
      }

      let status = order.status;
      if (webhook || order.check) {
        const checked = await provider.check(order);
        if (incoming && incoming.status !== checked && checked !== 'reversed') return fail(503,'unavailable');
        if (checked !== status) status = await move(order,checked);
      }
      if (!statusList.has(status)) return fail(503,'unavailable');
      if (webhook) return send(200,provider.accept(order.reference,time()));
      return send(200,{status,mode:'sandbox'});
    } catch {
      return action === 'availability' ? send(200,off) : fail(503,'unavailable');
    }
  };
}
module.exports = handlerFactory();
module.exports.handlerFactory = handlerFactory;
