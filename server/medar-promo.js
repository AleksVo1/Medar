'use strict';
const {ownerFor,originsFor}=require('./medar-access');
const readBody=require('./medar-small-json');
const codeOK=v=>typeof v==='string' && /^[A-Z0-9_-]{3,32}$/.test(v);
const pctOK=v=>Number.isInteger(v)&&v>=1&&v<=99;
const revOK=v=>Number.isInteger(v)&&v>0&&v<=2147483647;
const rowOK=v=>v && typeof v.enabled==='boolean' && (codeOK(v.code)||(!v.enabled && v.code==='')) && pctOK(v.percent) && revOK(v.revision);
module.exports=async function promo(req,res,send,env,request,quote){
  const write=req.method==='PATCH';
  if(quote ? req.method!=='POST' : (!write&&req.method!=='GET')){res.setHeader('Allow',quote?'POST':'GET, PATCH');return send(405,{error:'method'});}
  try{
    if((write||quote) && (!originsFor(env).has(req.headers.origin)||!/^application\/json(?:;|$)/i.test(req.headers['content-type']||'')))return send(403,{error:'origin'});
    if(!quote){
      const owner=await ownerFor(req,res,env,request);
      if(!owner||(env.MEDAR_SELLER_IDS||'').split(',').some(v=>v.trim()===owner))return send(403,{error:'owner'});
    }
    let v;
    if(write||quote){
      if(Number(req.headers['content-length'])>1024)return send(413,{error:'size'});
      try{v=await readBody(req);}catch{return send(400,{error:'input'});}
      if(!v||typeof v!=='object'||Array.isArray(v)||typeof v.code!=='string')return send(400,{error:'input'});
      v={...v,code:v.code.trim().toUpperCase()};
      if(quote ? !codeOK(v.code)||Object.keys(v).length!==1 : !rowOK(v)||v.revision===2147483647||Object.keys(v).length!==4)return send(400,{error:'input'});
    }
    const db=env.SUPABASE_URL?.replace(/\/$/,''), key=env.MEDAR_DB_SECRET_KEY;
    if(!/^https:\/\/[a-z0-9-]+\.supabase\.co$/.test(db)||!key?.startsWith('sb_secret_'))throw Error('config');
    const opts={method:req.method,headers:{apikey:key,Accept:'application/json','Content-Type':'application/json'},signal:AbortSignal.timeout(5500),redirect:'error'};
    let path='/medar_promo_settings?id=eq.1&select=enabled,code,percent,revision';
    if(quote){path='/rpc/medar_promo_percent';opts.body=JSON.stringify({p_code:v.code});}
    if(write){path+='&revision=eq.'+v.revision;opts.body=JSON.stringify({...v,revision:v.revision+1});opts.headers.Prefer='return=representation';}
    const r=await request(db+'/rest/v1'+path,opts);
    if(!r.ok)throw Error('db');
    const d=await r.json();
    if(quote)return pctOK(d)?send(200,{percent:d}):d===null?send(422,{error:'invalid_promo'}):send(503,{error:'unavailable'});
    if(write && Array.isArray(d)&&!d.length)return send(409,{error:'conflict'});
    if(!Array.isArray(d)||d.length!==1||!rowOK(d[0]))throw Error('db');
    const {enabled,code,percent,revision}=d[0];
    return send(200,{enabled,code,percent,revision});
  }catch{return send(503,{error:'unavailable'});}
};
