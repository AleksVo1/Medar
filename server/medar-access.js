'use strict';
const session=require('./medar-admin-session');
const uuid=/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const DEFAULT_PROD_HOSTS=['medarstore.vercel.app','medar.in.ua'];
function siteOriginFor(env) {
  const raw=String(env?.SITE_URL||'').trim().replace(/\/+$/,'');
  return /^https:\/\/[a-z0-9.-]+$/.test(raw)?raw:'';
}
function productionHostsFor(env) {
  const hosts=new Set(DEFAULT_PROD_HOSTS);
  const site=siteOriginFor(env);
  if (site) hosts.add(site.slice('https://'.length));
  if (env?.VERCEL_PROJECT_PRODUCTION_URL) hosts.add(env.VERCEL_PROJECT_PRODUCTION_URL);
  return hosts;
}
function productionOriginsFor(env) {
  return new Set([...productionHostsFor(env)].map(h=>'https://'+h));
}
function originsFor(env) {
  const origins=new Set((env.MEDAR_ORIGINS||'').split(',').map(x=>x.trim()).filter(Boolean));
  if (env.VERCEL_URL) origins.add('https://'+env.VERCEL_URL);
  if (env.VERCEL_ENV==='production'||env.VERCEL_TARGET_ENV==='production') {
    for (const o of productionOriginsFor(env)) origins.add(o);
  }
  return origins;
}
function rolesFor(env){
  const list=name=>(env[name]||'').split(',').map(x=>x.trim().toLowerCase()).filter(Boolean);
  const owners=list('MEDAR_OWNER_IDS'), sellers=list('MEDAR_SELLER_IDS');
  if(!owners.length||[...owners,...sellers].some(x=>!uuid.test(x))||owners.some(x=>sellers.includes(x)))return null;
  return id=>typeof id==='string'?(owners.includes(id.toLowerCase())?'owner':sellers.includes(id.toLowerCase())?'seller':null):null;
}
async function resolveStaff(req,res,env,request,{clock=Date.now}={}){
  if(env.MEDAR_ADMIN_SESSION_KEY===undefined&&!session.readToken(req))return {error:'missing'};
  const cfg=session.settings(env), roleFor=rolesFor(env);
  if(!cfg||!roleFor)return {error:'unavailable'};
  // All refreshed credentials and privileged responses stay out of shared caches.
  if(cfg.sealKey)res.setHeader('Cache-Control','private, no-store');
  if(cfg.sealKey&&(req.headers['sec-fetch-site']==='cross-site'||
      (req.headers.origin!==undefined&&!originsFor(env).has(req.headers.origin))))return {error:'unauthorized'};
  return session.inspect(req,res,cfg,request,roleFor,clock);
}
async function ownerFor(req,res,env,request){
  if(!rolesFor(env))return null;
  const user=await resolveStaff(req,res,env,request);
  if(user.error==='unavailable')throw Error('auth unavailable');
  return user.role==='owner'?user.id:null;
}
module.exports={originsFor,siteOriginFor,productionHostsFor,productionOriginsFor,rolesFor,resolveStaff,readToken:session.readToken,ownerFor};
