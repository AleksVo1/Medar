'use strict';
const {createCipheriv,createDecipheriv,createHash,hkdfSync,randomBytes,timingSafeEqual} = require('node:crypto');
const sandboxProvider = 'rozetkapay';
const validRevision = v => Number.isSafeInteger(v) && v >= 1 && v <= 2147483647;
// Only a documented sandbox merchant for hosted cards is accepted. Never put
// merchant credentials in browser bundles, source, URLs or environment defaults.
const expected = Buffer.from('a7849bd6fe04d4fa090cfe336c5267c71bc0628afad8ace4e04f4425e111f47c','hex');
const pack = pair => pair.login+':'+pair.password;
function validPair(pair) {
  return pair && typeof pair.login==='string' && typeof pair.password==='string' &&
    /^[a-zA-Z0-9_-]{1,64}$/.test(pair.login) && /^[\x21-\x7e]{8,120}$/.test(pair.password) && pack(pair).length<=128;
}
function verifyOfficialFixture(pair) {
  return timingSafeEqual(createHash('sha256').update(pack(pair),'utf8').digest(),expected);
}

function vault(env,verifyFixture=verifyOfficialFixture) {
  const db = env.SUPABASE_URL?.replace(/\/$/,'');
  const dbSecret = env.MEDAR_DB_SECRET_KEY;
  if (!/^https:\/\/[a-z0-9-]+\.supabase\.co$/.test(db) || !dbSecret?.startsWith('sb_secret_'))
    throw Error('credential vault unavailable');
  const key = new Uint8Array(hkdfSync('sha256',Buffer.from(dbSecret,'utf8'),Buffer.from('medar:payment-vault:v1:' + db),
    Buffer.from('aes-256-gcm:payment-provider-secrets'),32));
  return {db,dbSecret,key,verifyFixture};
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
function unpackEnvelope(config,{provider,revision,envelope}) {
  try {
    const m = envelopePattern.exec(envelope);
    if (!m) return null;
    const [nonce,bytes,tag] = m.slice(1).map(value=>Buffer.from(value,'base64url'));
    const dec = createDecipheriv('aes-256-gcm',config.key,nonce,{authTagLength:16});
    dec.setAAD(aad(provider,revision));
    dec.setAuthTag(tag);
    return Buffer.concat([dec.update(bytes),dec.final()]).toString('utf8');
  } catch { return null; }
}
function open(config,row) {
  if(row.provider !== sandboxProvider)return null;
  const result = unpackEnvelope(config,row);
  const split = result?.indexOf(':') ?? -1;
  if(split<1)return null;
  const pair = {login:result.slice(0,split),password:result.slice(split+1)};
  return validPair(pair) && config.verifyFixture(pair) ? pair : null;
}

// Only an explicit key saved by the owner can activate this payment gateway.
// Revision 1 (including a historical deployment with provider env vars) stays empty.
function resolve(config,row) {
  return row.envelope===null ? {secret:null,source:'none'} : {secret:open(config,row),source:'admin'};
}
const validRow = row => row && row.provider===sandboxProvider && validRevision(row.revision) &&
  (row.envelope===null || typeof row.envelope==='string') && (row.revision>1 || row.envelope===null);
const status = (config,row) => {
  const {secret,source}=resolve(config,row);
  return {configured:secret!==null,source,revision:row.revision};
};
async function rows(config,request,change) {
  const search = new URLSearchParams({select:'provider,revision,envelope', provider:'eq.'+sandboxProvider});
  const headers = {apikey:config.dbSecret, Accept:'application/json'};
  const options = {headers,redirect:'error',cache:'no-store',signal:AbortSignal.timeout(5000)};
  if (change) {
    const revision=change.revision+1;
    search.set('revision','eq.'+change.revision);
    headers['Content-Type']='application/json';
    headers.Prefer='return=representation';
    options.method='PATCH';
    options.body=JSON.stringify({revision,envelope:change.operation==='set'?seal(config,sandboxProvider,revision,pack(change)):null});
  }
  const response=await request(config.db+'/rest/v1/medar_payment_credentials?'+search,options);
  if (!response.ok) throw Error('credential vault unavailable');
  const data=await response.json();
  if (change && Array.isArray(data) && !data.length) return null;
  if (!Array.isArray(data) || data.length!==1 || !validRow(data[0]) ||
      (change && (data[0].revision!==change.revision+1 ||
        (change.operation==='set' && pack(open(config,data[0]) || {})!==pack(change)) ||
        (change.operation==='clear' && data[0].envelope!==null))))
    throw Error('credential vault unavailable');
  return data;
}

async function credentialStatus(env,request,verifyFixture) {
  const config=vault(env,verifyFixture);
  const [row]=await rows(config,request);
  return {[sandboxProvider]:status(config,row)};
}
async function changeCredential(env,request,change,verifyFixture) {
  if (!credentialChange(change,verifyFixture)) throw Error('invalid credential change');
  const config=vault(env,verifyFixture);
  const saved=await rows(config,request,change);
  return saved ? status(config,saved[0]) : null;
}
async function readRozetkaCredentials(env,request,verifyFixture) {
  try {
    const config=vault(env,verifyFixture);
    const [row]=await rows(config,request);
    return resolve(config,row).secret;
  } catch { return null; }
}
function credentialChange(data,verifyFixture=verifyOfficialFixture) {
  if (!data || typeof data!=='object' || Array.isArray(data) || data.provider!==sandboxProvider ||
    !validRevision(data.revision) || data.revision===2147483647) return false;
  const keys=Object.keys(data);
  if (data.operation==='set') return keys.length===5 && validPair(data) && verifyFixture({login:data.login,password:data.password}) &&
    keys.every(k=>['provider','revision','operation','login','password'].includes(k));
  return data.operation==='clear' && keys.length===3 && keys.every(k=>['provider','revision','operation'].includes(k));
}
module.exports={credentialStatus,changeCredential,readRozetkaCredentials,credentialChange};
