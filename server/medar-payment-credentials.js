'use strict';
const {createCipheriv,createDecipheriv,hkdfSync,randomBytes} = require('node:crypto');
const providers = Object.freeze(['hutko','wayforpay']);
const validRevision = v => Number.isSafeInteger(v) && v >= 1 && v <= 2147483647;
const validSecret = (provider,value) => providers.includes(provider) && typeof value === 'string' &&
  (provider==='hutko' ? /^[\x21-\x7e]{4,128}$/ : /^[\x21-\x7e]{16,128}$/).test(value);
const environmentSecret = (provider,env) => provider==='hutko' ? env.MEDAR_HUTKO_TEST_SECRET : env.MEDAR_WFP_TEST_SECRET;

function vault(env) {
  const db = env.SUPABASE_URL?.replace(/\/$/,'');
  const dbSecret = env.MEDAR_DB_SECRET_KEY;
  if (!/^https:\/\/[a-z0-9-]+\.supabase\.co$/.test(db) || !dbSecret?.startsWith('sb_secret_'))
    throw Error('credential vault unavailable');
  const key = new Uint8Array(hkdfSync('sha256',Buffer.from(dbSecret,'utf8'),Buffer.from('medar:payment-vault:v1:' + db),
    Buffer.from('aes-256-gcm:payment-provider-secrets'),32));
  return {db,dbSecret,key};
}
const aad = (provider,revision) => Buffer.from('medar:provider-credentials:v1:'+provider+':'+revision,'utf8');
const envelopePattern = /^v1\.([A-Za-z0-9_-]{16})\.([A-Za-z0-9_-]{6,172})\.([A-Za-z0-9_-]{22})$/;
function seal(config,provider,revision,value) {
  const nonce = randomBytes(12);
  const enc = createCipheriv('aes-256-gcm',config.key,nonce,{authTagLength:16});
  enc.setAAD(aad(provider,revision));
  const ciphertext = Buffer.concat([enc.update(value,'utf8'),enc.final()]);
  return 'v1.'+[nonce,ciphertext,enc.getAuthTag()].map(v=>v.toString('base64url')).join('.');
}
function open(config,{provider,revision,envelope}) {
  try {
    const m = envelopePattern.exec(envelope);
    if (!m) return null;
    const [nonce,bytes,tag] = m.slice(1).map(value=>Buffer.from(value,'base64url'));
    const dec = createDecipheriv('aes-256-gcm',config.key,nonce,{authTagLength:16});
    dec.setAAD(aad(provider,revision));
    dec.setAuthTag(tag);
    const result = Buffer.concat([dec.update(bytes),dec.final()]).toString('utf8');
    return validSecret(provider,result) ? result : null;
  } catch { return null; }
}

function resolve(config,row,env) {
  if (row.envelope!==null) return {secret:open(config,row),source:'admin'};
  const fallback=row.revision===1 ? environmentSecret(row.provider,env) : null;
  if (validSecret(row.provider,fallback)) return {secret:fallback,source:'environment'};
  return {secret:null,source:'none'};
}
const validRow = row => row && providers.includes(row.provider) && validRevision(row.revision) &&
  (row.envelope===null || typeof row.envelope==='string') && (row.revision>1 || row.envelope===null);
const status = (config,row,env) => {
  const {secret,source}=resolve(config,row,env);
  return {configured:secret!==null,source,revision:row.revision};
};
async function rows(config,request,provider,change) {
  const search = new URLSearchParams({select:'provider,revision,envelope'});
  if (provider) search.set('provider','eq.'+provider);
  const headers = {apikey:config.dbSecret, Accept:'application/json'};
  const options = {headers,redirect:'error',cache:'no-store',signal:AbortSignal.timeout(5000)};
  if (change) {
    const revision=change.revision+1;
    search.set('revision','eq.'+change.revision);
    headers['Content-Type']='application/json';
    headers.Prefer='return=representation';
    options.method='PATCH';
    options.body=JSON.stringify({revision,envelope:change.operation==='set'?seal(config,provider,revision,change.secret):null});
  }
  const response=await request(config.db+'/rest/v1/medar_payment_credentials?'+search,options);
  if (!response.ok) throw Error('credential vault unavailable');
  const data=await response.json();
  if (change && Array.isArray(data) && !data.length) return null;
  if (!Array.isArray(data) || data.length!==(provider?1:providers.length) || !data.every(validRow) ||
      new Set(data.map(row=>row.provider)).size!==data.length ||
      (provider && data[0].provider!==provider) ||
      (change && (data[0].revision!==change.revision+1 ||
        (change.operation==='set' && open(config,data[0])!==change.secret) ||
        (change.operation==='clear' && data[0].envelope!==null))))
    throw Error('credential vault unavailable');
  return data;
}

async function credentialStatus(env,request) {
  const config=vault(env);
  const data=await rows(config,request);
  return Object.fromEntries(data.map(row=>[row.provider,status(config,row,env)]));
}
async function changeCredential(env,request,change) {
  if (!credentialChange(change)) throw Error('invalid credential change');
  const config=vault(env);
  const saved=await rows(config,request,change.provider,change);
  return saved ? status(config,saved[0],env) : null;
}
async function readSecret(env,request,provider) {
  if (!providers.includes(provider)) return null;
  try {
    const config=vault(env);
    const [row]=await rows(config,request,provider);
    return resolve(config,row,env).secret;
  } catch { return null; }
}
function credentialChange(data) {
  if (!data || typeof data!=='object' || Array.isArray(data) || !providers.includes(data.provider) ||
    !validRevision(data.revision) || data.revision===2147483647) return false;
  const keys=Object.keys(data);
  if (data.operation==='set') return keys.length===4 && validSecret(data.provider,data.secret) &&
    keys.every(k=>['provider','revision','operation','secret'].includes(k));
  return data.operation==='clear' && keys.length===3 && keys.every(k=>['provider','revision','operation'].includes(k));
}
module.exports={credentialStatus,changeCredential,readSecret,credentialChange};
