'use strict';
const {originsFor, ownerFor} = require('../server/medar-access');
const paymentSettings = require('../server/medar-payment-settings-handler');

const channels = ['novaposhta', 'ukrposhta', 'pickup'];
const fields = ['revision', ...channels].join(',');
const exact = (obj, keys) => obj && typeof obj === 'object' && !Array.isArray(obj) &&
  Object.keys(obj).length === keys.length && keys.every(k => Object.hasOwn(obj, k));
const validDelivery = d => exact(d, channels) && channels.every(k => typeof d[k] === 'boolean') &&
  channels.some(k => d[k]);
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
      if (queryParams.size===1 && ['promo','promo-check'].includes(queryParams.get('section')))
        return require('../server/medar-promo')(req,res,send,env,request,queryParams.get('section')==='promo-check');
      if (queryParams.get('section') !== 'payment' || queryParams.size !== 1) return send(404,{error:'not_found'});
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
        options.body = JSON.stringify({...change.delivery, revision:change.revision + 1});
      }
      if (!/^https:\/\/[a-z0-9-]+\.supabase\.co$/.test(origin) || !secret?.startsWith('sb_secret_')) throw Error('config');
      const response = await request(origin + '/rest/v1/medar_store_settings?' + query,
        {...options, signal:AbortSignal.timeout(5500)});
      if (!response.ok) throw Error('database');
      const rows = await response.json();
      if (write && Array.isArray(rows) && !rows.length) return send(409, {error:'conflict'});
      if (!Array.isArray(rows) || rows.length !== 1) throw Error('row');
      const {revision, novaposhta, ukrposhta, pickup} = rows[0];
      const delivery = {novaposhta, ukrposhta, pickup};
      if (!validDelivery(delivery) || !validRevision(revision) || (write &&
          (revision !== change.revision + 1 || channels.some(k => delivery[k] !== change.delivery[k])))) throw Error('verification');
      return send(200, {delivery, revision});
    } catch { return send(503, {error:'unavailable'}); }
  };
}
module.exports = handlerFactory();
module.exports.handlerFactory = handlerFactory;
