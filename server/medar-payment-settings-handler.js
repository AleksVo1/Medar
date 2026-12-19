'use strict';
const {originsFor, ownerFor} = require('./medar-access');
const {credentialStatus,changeCredential,credentialChange} = require('./medar-payment-credentials');
const readSmallJson = require('./medar-small-json');
const {settingsRow, validMode, validRevision, inspectSandbox} = require('./medar-payment-settings');

const unavailableReadiness = {sandbox:'unavailable',live:'disabled',missing:[]};

module.exports = async function paymentSettings(req,res,send,env,request,verifyFixture) {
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
      if (!credentialChange(change,verifyFixture) && (!change || typeof change !== 'object' || Array.isArray(change) ||
          Object.keys(change).length !== 2 || !Object.hasOwn(change,'mode') || !Object.hasOwn(change,'revision') ||
          !validMode(change.mode) || !validRevision(change.revision) || change.revision === 2147483647))
        return send(400,{error:'input'});
    }
    const owner = await ownerFor(req,res,env,request);
    if (!owner || (env.MEDAR_SELLER_IDS || '').split(',').some(id => id.trim() === owner)) return send(403,{error:'owner'});

    if (!write) {
      const [current,credentials] = await Promise.all([settingsRow(env,request),credentialStatus(env,request,verifyFixture).catch(()=>null)]);
      return send(200,{...current,...(credentials?{credentials}:{}),
        readiness:credentials?await inspectSandbox(env,request,credentials):unavailableReadiness});
    }
    if (credentialChange(change,verifyFixture)) {
      const current = await settingsRow(env,request);
      const saved = await changeCredential(env,request,change,verifyFixture);
      if (!saved) return send(409,{error:'conflict'});
      const credentials={[change.provider]:saved};
      return send(200,{...current,credentials,readiness:await inspectSandbox(env,request,credentials)});
    }
    // An unavailable vault never prevents emergency disable. Enabling requires
    // the owner-saved sandbox key and a ready catalog.
    let credentials, readiness;
    if (change.mode==='sandbox') {
      credentials=await credentialStatus(env,request,verifyFixture);
      readiness=await inspectSandbox(env,request,credentials);
      if (readiness.sandbox!=='ready') return send(409,{error:'not_ready'});
    }
    const saved=await settingsRow(env,request,change);
    if (!saved) return send(409,{error:'conflict'});
    if (!credentials) credentials=await credentialStatus(env,request,verifyFixture).catch(()=>null);
    return send(200,{...saved,...(credentials?{credentials}:{}),
      readiness:readiness || (credentials ? await inspectSandbox(env,request,credentials)
        : unavailableReadiness)});
  } catch { return send(503,{error:'unavailable'}); }
};
