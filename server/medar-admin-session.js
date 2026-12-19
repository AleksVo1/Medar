'use strict';

const {createCipheriv,createDecipheriv,createHash,randomBytes}=require('node:crypto');
const legacyCookie='__Host-medar-session';
const accessCookie='__Host-medar-access';
const anchorCookie='__Host-medar-anchor';
const credentialsCookie='__Host-medar-credentials';
const DAY=86400, ACCESS_MAX=900;
const staffId=/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const jwt=/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/;
const encoded=/^[A-Za-z0-9_-]+$/;
const refreshPattern=/^[A-Za-z0-9._~-]{8,1024}$/;
const inflight=new Map();

const accessValid=value=>typeof value==='string'&&value.length<=3500&&jwt.test(value);
const hash=value=>createHash('sha256').update(value).digest('base64url');
const time=clock=>Math.floor(clock()/1000);
const modeOn=env=>env.MEDAR_ADMIN_SESSION_KEY!==undefined;
function settings(env){
  const url=env.SUPABASE_URL?.replace(/\/$/,'')||'', key=env.SUPABASE_PUBLISHABLE_KEY;
  if(!/^https:\/\/[a-z0-9-]+\.supabase\.co$/.test(url)||!key?.startsWith('sb_publishable_'))return null;
  if(!modeOn(env))return {url,key,sealKey:null};
  const value=env.MEDAR_ADMIN_SESSION_KEY;
  if(typeof value!=='string'||value.length!==43||!encoded.test(value))return null;
  const sealKey=Buffer.from(value,'base64url');
  return sealKey.length===32&&sealKey.toString('base64url')===value?{url,key,sealKey}:null;
}
function auth(cfg,request,path,{token,body,method}={}){
  return request(cfg.url+'/auth/v1/'+path,{
    method:method||(body?'POST':'GET'),
    headers:{apikey:cfg.key,...(token?{Authorization:'Bearer '+token}:{}),...(body?{'Content-Type':'application/json'}:{})},
    ...(body?{body:JSON.stringify(body)}:{}),redirect:'error',signal:AbortSignal.timeout(6000)
  });
}
function cookies(req){
  const raw=req.headers.cookie||'';
  if(typeof raw!=='string'||raw.length>16000)return new Map();
  const values=new Map();
  for(const row of raw.split(';')){
    const i=row.indexOf('=');
    if(i<0)continue;
    const name=row.slice(0,i).trim();
    if(![legacyCookie,accessCookie,anchorCookie,credentialsCookie].includes(name))continue;
    if(values.has(name)){values.set(name,null);continue;}
    values.set(name,row.slice(i+1));
  }
  return values;
}
const readToken=req=>{const token=cookies(req).get(legacyCookie);return accessValid(token)?token:'';};
const header=(name,value,age)=>`${name}=${value}; Max-Age=${age}; Path=/; Secure; HttpOnly; SameSite=Strict`;
function write(res,headers){
  if(headers.length)res.setHeader('Set-Cookie',headers.length===1?headers[0]:headers);
}
function clear(req,res,cfg){
  const present=cookies(req);
  const long=cfg?.sealKey||present.has(anchorCookie)||present.has(credentialsCookie)||present.has(accessCookie);
  write(res,(long?[legacyCookie,accessCookie,anchorCookie,credentialsCookie]:[legacyCookie]).map(name=>header(name,'',0)));
}
function aad(cfg,purpose){
  return Buffer.from('medar:admin-session:v1:'+cfg.url+':'+purpose);
}
function seal(cfg,purpose,data){
  const iv=randomBytes(12);
  const cipher=createCipheriv('aes-256-gcm',cfg.sealKey,iv);
  cipher.setAAD(aad(cfg,purpose));
  const payload=Buffer.concat([cipher.update(JSON.stringify(data),'utf8'),cipher.final()]);
  return ['v1',iv.toString('base64url'),payload.toString('base64url'),cipher.getAuthTag().toString('base64url')].join('.');
}
function open(cfg,purpose,cookie){
  if(typeof cookie!=='string'||cookie.length>3900)return null;
  const [version,nonce,payload,tag,extra]=cookie.split('.');
  if(version!=='v1'||extra!==undefined||nonce?.length!==16||tag?.length!==22||![nonce,payload,tag].every(v=>v&&encoded.test(v)))return null;
  try{
    const parts=[nonce,payload,tag].map(v=>Buffer.from(v,'base64url'));
    if(![nonce,payload,tag].every((v,i)=>parts[i].toString('base64url')===v))return null;
    const cipher=createDecipheriv('aes-256-gcm',cfg.sealKey,parts[0],{authTagLength:16});
    cipher.setAAD(aad(cfg,purpose));cipher.setAuthTag(parts[2]);
    return JSON.parse(Buffer.concat([cipher.update(parts[1]),cipher.final()]).toString('utf8'));
  }catch{return null;}
}
function pair(data,requireRefresh){
  const {access_token:token,refresh_token:refresh,expires_in:ttl,user}=data||{};
  if(!accessValid(token)||!Number.isInteger(ttl)||ttl<=0||typeof user?.id!=='string'||!staffId.test(user.id)||
    (requireRefresh&&(typeof refresh!=='string'||!refreshPattern.test(refresh))))return null;
  return {token,refresh,ttl,user};
}
function rolling(cfg,anchor,issued,session){
  const left=anchor.until-issued;
  if(left<=0)return [];
  const age=Math.min(left,session.ttl>15?session.ttl-5:session.ttl,ACCESS_MAX);
  const credentials=seal(cfg,'credentials:'+anchor.id,{refresh:session.refresh,digest:hash(session.token),until:issued+age});
  return [header(accessCookie,session.token,age),header(credentialsCookie,credentials,left)];
}
function start(res,cfg,session,clock){
  if(!cfg.sealKey){
    write(res,[header(legacyCookie,session.token,Math.min(session.ttl,ACCESS_MAX))]);
    return;
  }
  const now=time(clock), anchor={id:randomBytes(18).toString('base64url'),user:session.user.id,issued:now,until:now+DAY};
  write(res,[header(anchorCookie,seal(cfg,'anchor',anchor),DAY),...rolling(cfg,anchor,now,session)]);
}
function readLong(req,cfg,clock){
  const values=cookies(req),now=time(clock);
  if(!values.has(anchorCookie)&&!values.has(credentialsCookie))return {error:'missing'};
  const anchor=open(cfg,'anchor',values.get(anchorCookie));
  if(typeof anchor?.id!=='string'||anchor.id.length!==24||!encoded.test(anchor.id)||typeof anchor.user!=='string'||!staffId.test(anchor.user)||
    !Number.isSafeInteger(anchor.issued)||anchor.issued>now+30||anchor.until!==anchor.issued+DAY||anchor.until<=now)return {error:'unauthorized'};
  const credentials=open(cfg,'credentials:'+anchor.id,values.get(credentialsCookie));
  if(typeof credentials?.refresh!=='string'||!refreshPattern.test(credentials.refresh)||!Number.isSafeInteger(credentials.until)||
     credentials.until<=anchor.issued||credentials.until>anchor.until||typeof credentials.digest!=='string'||credentials.digest.length!==43||!encoded.test(credentials.digest))
    return {error:'unauthorized'};
  const token=values.get(accessCookie);
  if(values.has(accessCookie)&&!accessValid(token))return {error:'unauthorized'};
  return {anchor,credentials, token:token&&credentials.until>now&&hash(token)===credentials.digest?token:''};
}
function invalidGrant(code){return code===400||code===401||code===403||code===422;}
async function refreshed(cfg,request,anchor,credentials){
  // Deduplicate within an instance. Separate Vercel instances rely on the
  // documented Auth refresh-token reuse window and active-parent recovery.
  const group=cfg.url+':'+anchor.id+':'+hash(credentials.refresh);
  if(inflight.has(group))return inflight.get(group);
  const pending=(async()=>{
    let r;
    try{r=await auth(cfg,request,'token?grant_type=refresh_token',{body:{refresh_token:credentials.refresh}});}
    catch{return {error:'unavailable'};}
    if(!r.ok)return {error:invalidGrant(r.status)?'unauthorized':'unavailable'};
    let result;try{result=pair(await r.json(),true);}catch{return {error:'unavailable'};}
    if(!result)return {error:'unavailable'};
    return result.user.id===anchor.user?{session:result}:{error:'unauthorized'};
  })();
  inflight.set(group,pending);
  try{return await pending;}finally{if(inflight.get(group)===pending)inflight.delete(group);}
}
async function userFor(cfg,request,token){
  try{
    const r=await auth(cfg,request,'user',{token});
    if(!r.ok)return {status:r.status,error:r.status===401||r.status===403?'unauthorized':'unavailable'};
    const u=await r.json();
    return typeof u?.id==='string'&&staffId.test(u.id)&&u.email_confirmed_at?{user:u}:{error:'forbidden'};
  }catch{return {error:'unavailable'};}
}
async function inspect(req,res,cfg,request,roleFor,clock){
  if(!cfg.sealKey){
    const token=readToken(req);
    if(!token)return {error:'missing'};
    const result=await userFor(cfg,request,token);
    if(result.error)return result;
    const role=roleFor(result.user.id);
    return role?{id:result.user.id,role}:{error:'forbidden'};
  }
  const invalid=error=>{if(error!=='unavailable'&&error!=='missing')clear(req,res,cfg);return {error};};
  const input=readLong(req,cfg,clock);
  if(input.error)return invalid(input.error);
  const {anchor,credentials}=input;
  let token=input.token, session, issued, result;
  if(!roleFor(anchor.user))return invalid('forbidden');
  if(token)result=await userFor(cfg,request,token);
  if(anchor.until<=time(clock))return invalid('unauthorized');
  if(!token||result?.status===401){
    // Provider expiry can beat our short lease by a clock or network margin.
    // Attempt one provider renewal before authorizing the original action.
    // Never retry the application action itself, or rotate on a 403/outage.
    const out=await refreshed(cfg,request,anchor,credentials);
    if(out.error)return invalid(out.error);
    session=out.session;issued=time(clock);token=session.token;
    if(issued>=anchor.until)return invalid('unauthorized');
    result=await userFor(cfg,request,token);
  }
  if(anchor.until<=time(clock))return invalid('unauthorized');
  if(result.error)return invalid(result.error);
  if(result.user.id!==anchor.user)return invalid('unauthorized');
  const role=roleFor(result.user.id);
  if(!role)return invalid('forbidden');
  if(session){
    // Never write an anchor here. A late in-flight response after logout
    // cannot establish a new login, even if it carries rotated credentials.
    write(res,rolling(cfg,anchor,issued,session));
  }
  return {id:result.user.id,role};
}
async function stop(req,res,cfg,request,clock){
  clear(req,res,cfg);
  res.setHeader('X-Medar-Session-Cleared','1');
  if(!cfg.sealKey)return true;
  const input=readLong(req,cfg,clock);
  if(input.error)return true;
  let token=input.token;
  if(!token){
    const result=await refreshed(cfg,request,input.anchor,input.credentials);
    if(result.error)return result.error==='unauthorized';
    token=result.session.token;
  }
  try{
    const r=await auth(cfg,request,'logout?scope=local',{token,method:'POST'});
    return r.ok||r.status===401||r.status===403;
  }catch{return false;}
}
module.exports={settings,auth,readToken,pair,start,inspect,stop,clear};
