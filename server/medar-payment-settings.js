'use strict';
const {originsFor,siteOriginFor} = require('./medar-access');
const {readRozetkaCredentials} = require('./medar-payment-credentials');
const {enabled:crmEnabled} = require('./medar-pickup-crm');

const testStore = 'https://medarstore.vercel.app';
const validMode = mode => mode === 'off' || mode === 'sandbox';
const validRevision = revision => Number.isSafeInteger(revision) && revision > 0 && revision <= 2147483647;

function dbConfig(env) {
  const db = env.SUPABASE_URL?.replace(/\/$/,'');
  const dbSecret = env.MEDAR_DB_SECRET_KEY;
  return /^https:\/\/[a-z0-9-]+\.supabase\.co$/.test(db) && dbSecret?.startsWith('sb_secret_')
    ? {db, dbSecret} : null;
}

function describeSandbox(env) {
  const db = dbConfig(env);
  const site = env.MEDAR_CHECKOUT_ORIGIN || siteOriginFor(env) || testStore;
  const missing = [];
  if (!db) missing.push('supabase');
  if ((env.MEDAR_CHECKOUT_MODE ?? 'sandbox') !== 'sandbox') missing.push('checkout_mode');
  if (!/^https:\/\/[a-z0-9.-]+$/.test(site) || !originsFor(env).has(site)) missing.push('checkout_origin');
  return {config:missing.length ? null : {...db, site}, missing};
}

function sandboxConfiguration(env) { return describeSandbox(env).config; }

async function settingsRow(env, request, change) {
  const config = dbConfig(env);
  if (!config) throw Error('missing database config');
  const search = new URLSearchParams({select:'mode,revision', id:'eq.1'});
  const headers = {apikey:config.dbSecret, Accept:'application/json'};
  const options = {headers, redirect:'error', cache:'no-store', signal:AbortSignal.timeout(5000)};
  if (change) {
    search.set('revision','eq.'+change.revision);
    headers['Content-Type'] = 'application/json';
    headers.Prefer = 'return=representation';
    options.method = 'PATCH';
    options.body = JSON.stringify({mode:change.mode, revision:change.revision+1});
  }
  const response = await request(config.db + '/rest/v1/medar_payment_settings?' + search,options);
  if (!response.ok) throw Error('settings unavailable');
  const rows = await response.json();
  if (change && Array.isArray(rows) && !rows.length) return null;
  if (!Array.isArray(rows) || rows.length !== 1) throw Error('settings unavailable');
  const {mode, revision} = rows[0];
  if (!validMode(mode) || !validRevision(revision) || (change &&
      (mode !== change.mode || revision !== change.revision+1))) throw Error('invalid settings response');
  return {mode, revision};
}

async function readPaymentMode(env,request = fetch) {
  try { return (await settingsRow(env,request)).mode; }
  catch { return 'off'; }
}

async function inspectSandbox(env,request,knownStatus) {
  const {config, missing} = describeSandbox(env);
  const live = 'disabled';
  if (!config) return {sandbox:'not_configured',live,missing};
  try {
    if (!(knownStatus ? knownStatus.rozetkapay?.configured : await readRozetkaCredentials(env,request)))
      return {sandbox:'not_configured',live,missing:['test_key']};
    const rp = await request(config.db+'/rest/v1/rpc/medar_card_rozetka_ready_v1',{
      method:'POST', headers:{apikey:config.dbSecret, Accept:'application/json','Content-Type':'application/json'},
      body:'{}',redirect:'error',signal:AbortSignal.timeout(5000)
    });
    if(rp.status===404 || (rp.ok && await rp.json()!==true))return {sandbox:'not_configured',live,missing:['schema']};
    if(!rp.ok)throw Error('readiness unavailable');
    const version=crmEnabled(env)?'v2':'v1';
    const response = await request(config.db+'/rest/v1/rpc/medar_card_catalog_ready_'+version,{
      method:'POST', headers:{apikey:config.dbSecret, Accept:'application/json', 'Content-Type':'application/json'},
      body:'{}', redirect:'error', signal:AbortSignal.timeout(5000)
    });
    if (response.status === 404) return {sandbox:'not_configured',live,missing:['schema']};
    if (!response.ok) throw Error('readiness unavailable');
    const ready = await response.json();
    if (ready === true) return {sandbox:'ready',live,missing:[]};
    if (ready === false) return {sandbox:'not_configured',live,missing:['catalog']};
    throw Error('readiness unavailable');
  } catch { return {sandbox:'unavailable',live,missing:[]}; }
}

module.exports = {validMode, validRevision, sandboxConfiguration, settingsRow, readPaymentMode, inspectSandbox};
