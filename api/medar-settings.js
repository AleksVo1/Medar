'use strict';
const {originsFor, ownerFor} = require('../server/medar-access');
const paymentSettings = require('../server/medar-payment-settings-handler');

const channels = ['novaposhta', 'ukrposhta', 'pickup'];
const fields = ['revision', ...channels, 'free_shipping_kop'].join(',');
const exact = (obj, keys) => obj && typeof obj === 'object' && !Array.isArray(obj) &&
  Object.keys(obj).length === keys.length && keys.every(k => Object.hasOwn(obj, k));
const validFreeShipping = v => Number.isInteger(v) && v >= 0 && v <= 100000;
const validDelivery = d => {
  if (!d || typeof d !== 'object' || Array.isArray(d)) return false;
  const keys = Object.keys(d);
  const hasFree = Object.hasOwn(d, 'freeShippingUah');
  if (keys.length !== channels.length + (hasFree ? 1 : 0)) return false;
  if (!channels.every(k => Object.hasOwn(d, k) && typeof d[k] === 'boolean')) return false;
  if (hasFree && !validFreeShipping(d.freeShippingUah)) return false;
  return channels.some(k => d[k]);
};
const validRevision = n => Number.isInteger(n) && n > 0 && n <= 2147483647;

const readSmallJson = require('../server/medar-small-json');
async function readBody(req) {
  const data = await readSmallJson(req);
  if (!exact(data, ['revision', 'delivery']) || !validRevision(data.revision) ||
      data.revision === 2147483647 || !validDelivery(data.delivery)) throw Error('shape');
  return data;
}

function handlerFactory(env = process.env, request = fetch, verifyFixture) {
  return async function settings(req, res) {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Robots-Tag', 'noindex, nofollow');
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    const send = (status, data) => { res.statusCode = status; return res.end(JSON.stringify(data)); };
    const queryParams = new URL(req.url || '/api/medar-settings','http://localhost').searchParams;
    if (queryParams.has('section')) {
      const section = queryParams.get('section');
      if (section === 'visitors') {
        return require('../server/medar-visitors').handlerFactory({ env, fetch: request })(req, res);
      }
      if (section === 'discounts' && queryParams.size === 1) {
        return require('../server/medar-product-discounts')(req, res, send, env, request);
      }
      if (section === 'translations' && queryParams.size === 1) {
        return require('../server/medar-product-translations')(req, res, send, env, request);
      }
      if (section === 'branding' && queryParams.size === 1) {
        return require('../server/medar-branding')(req, res, send, env, request);
      }
      if (section === 'gift-sets' && queryParams.size === 1) {
        return require('../server/medar-gift-sets')(req, res, send, env, request);
      }
      if (section === 'telegram-test' && queryParams.size === 1) {
        if (req.method !== 'POST') { res.setHeader('Allow', 'POST'); return send(405, { error: 'method' }); }
        let owner;
        try { owner = await ownerFor(req, res, env, request); } catch { return send(503, { error: 'unavailable' }); }
        if (!owner) return send(403, { error: 'owner' });
        const result = await require('../server/medar-telegram').sendTestMessage(env, request);
        return send(result.ok ? 200 : 503, result);
      }
      if (queryParams.size===1 && ['promo','promo-check'].includes(section))
        return require('../server/medar-promo')(req,res,send,env,request,section==='promo-check');
      if (section !== 'payment' || queryParams.size !== 1) return send(404,{error:'not_found'});
      return paymentSettings(req,res,send,env,request,verifyFixture);
    }
    const write = req.method === 'PATCH';
    if (!write && req.method !== 'GET') {
      res.setHeader('Allow', 'GET, PATCH');
      return send(405, {error:'method'});
    }
    try {
      const query = new URLSearchParams({select:fields, id:'eq.1'});
      const origin = env.SUPABASE_URL?.replace(/\/$/, '');
      const secret = env.MEDAR_DB_SECRET_KEY;
      const options = {method:req.method, headers:{apikey:secret, Accept:'application/json'}, redirect:'error'};
      let change;
      if (write) {
        if (!originsFor(env).has(req.headers.origin) ||
            !/^application\/json(?:;|$)/i.test(req.headers['content-type'] || '')) return send(403, {error:'origin'});
        if (Number(req.headers['content-length']) > 1024) return send(413, {error:'size'});
        try { change = await readBody(req); } catch { return send(400, {error:'input'}); }
        const owner = await ownerFor(req, res, env, request);
        if (!owner || (env.MEDAR_SELLER_IDS || '').split(',').some(id => id.trim() === owner))
          return send(403, {error:'owner'});
        // Compare and update in one statement; a stale tab must not overwrite another save.
        query.set('revision', 'eq.' + change.revision);
        options.headers.Prefer = 'return=representation';
        options.headers['Content-Type'] = 'application/json';
        const patchBody = {
          novaposhta: change.delivery.novaposhta,
          ukrposhta: change.delivery.ukrposhta,
          pickup: change.delivery.pickup,
          revision: change.revision + 1
        };
        if (Object.hasOwn(change.delivery, 'freeShippingUah')) {
          patchBody.free_shipping_kop = change.delivery.freeShippingUah * 100;
        }
        options.body = JSON.stringify(patchBody);
      }
      if (!/^https:\/\/[a-z0-9-]+\.supabase\.co$/.test(origin) || !secret?.startsWith('sb_secret_')) throw Error('config');
      const response = await request(origin + '/rest/v1/medar_store_settings?' + query,
        {...options, signal:AbortSignal.timeout(5500)});
      if (!response.ok) throw Error('database');
      const rows = await response.json();
      if (write && Array.isArray(rows) && !rows.length) return send(409, {error:'conflict'});
      if (!Array.isArray(rows) || rows.length !== 1) throw Error('row');
      const {revision, novaposhta, ukrposhta, pickup, free_shipping_kop} = rows[0];
      const delivery = {novaposhta, ukrposhta, pickup};
      if (Number.isInteger(free_shipping_kop) && free_shipping_kop >= 0 && free_shipping_kop <= 10000000) {
        delivery.freeShippingUah = Math.round(free_shipping_kop / 100);
      }
      if (!validDelivery(delivery) || !validRevision(revision) || (write &&
          (revision !== change.revision + 1 || channels.some(k => delivery[k] !== change.delivery[k]) ||
          (Object.hasOwn(change.delivery, 'freeShippingUah') && delivery.freeShippingUah !== change.delivery.freeShippingUah)))) throw Error('verification');
      return send(200, {delivery, revision});
    } catch { return send(503, {error:'unavailable'}); }
  };
}
module.exports = handlerFactory();
module.exports.handlerFactory = handlerFactory;
