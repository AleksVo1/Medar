'use strict';
const {originsFor, ownerFor} = require('./medar-access');
const readSmallJson = require('./medar-small-json');
const {settingsRow, validMode, validRevision, inspectSandbox} = require('./medar-payment-settings');

module.exports = async function paymentSettings(req,res,send,env,request) {
  const write = req.method === 'PATCH';
  if (!write && req.method !== 'GET') {
    res.setHeader('Allow','GET, PATCH');
    return send(405,{error:'method'});
  }
  if (write && (!originsFor(env).has(req.headers.origin) ||
      !/^application\/json(?:;|$)/i.test(req.headers['content-type'] || ''))) return send(403,{error:'origin'});
  if (write && Number(req.headers['content-length']) > 1024) return send(413,{error:'size'});
  try {
    let change;
    if (write) {
      try { change = await readSmallJson(req); } catch { return send(400,{error:'input'}); }
      if (!change || typeof change !== 'object' || Array.isArray(change) ||
          Object.keys(change).length !== 2 || !Object.hasOwn(change,'mode') || !Object.hasOwn(change,'revision') ||
          !validMode(change.mode) || !validRevision(change.revision) || change.revision === 2147483647)
        return send(400,{error:'input'});
    }
    const owner = await ownerFor(req,env,request);
    if (!owner || (env.MEDAR_SELLER_IDS || '').split(',').some(id => id.trim() === owner)) return send(403,{error:'owner'});

    if (!write) {
      const [current,readiness] = await Promise.all([settingsRow(env,request), inspectSandbox(env,request)]);
      return send(200,{...current,readiness});
    }
    // Never block the kill switch just because a readiness dependency is down.
    // Check enabling before issuing any writes to Supabase.
    let readiness;
    if (change.mode === 'sandbox') {
      readiness = await inspectSandbox(env,request);
      if (readiness.sandbox !== 'ready') return send(409,{error:'not_ready'});
    }
    const [saved,status] = await Promise.all([settingsRow(env,request,change),
      readiness || inspectSandbox(env,request)]);
    if (!saved) return send(409,{error:'conflict'});
    return send(200,{...saved,readiness:status});
  } catch { return send(503,{error:'unavailable'}); }
};
