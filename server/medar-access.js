'use strict';
const SESSION='__Host-medar-session';
const tokenPattern=/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/;
const uuid=/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
function originsFor(env) {
  const origins=new Set((env.MEDAR_ORIGINS||'').split(',').map(x=>x.trim()).filter(Boolean));
  if (env.VERCEL_URL) origins.add('https://'+env.VERCEL_URL);
  if (env.VERCEL_ENV==='production'||env.VERCEL_TARGET_ENV==='production') {
    origins.add('https://medarstore.vercel.app');
    if (env.VERCEL_PROJECT_PRODUCTION_URL) origins.add('https://'+env.VERCEL_PROJECT_PRODUCTION_URL);
  }
  return origins;
}
function readToken(req) {
  const hits=(req.headers.cookie||'').split(';').map(x=>x.trim()).filter(x=>x.startsWith(SESSION+'='));
  const token=hits.length===1?hits[0].slice(SESSION.length+1):'';
  return token.length<=3500 && tokenPattern.test(token)?token:'';
}
async function ownerFor(req,env,request) {
  const token=readToken(req);
  if (!token) return null;
  const owners=(env.MEDAR_OWNER_IDS||'').split(',').map(s=>s.trim()).filter(s=>uuid.test(s));
  const origin=env.SUPABASE_URL?.replace(/\/$/,'');
  if (!/^https:\/\/[a-z0-9-]+\.supabase\.co$/.test(origin) || !env.SUPABASE_PUBLISHABLE_KEY?.startsWith('sb_publishable_')) return null;
  const response=await request(origin+'/auth/v1/user',{headers:{apikey:env.SUPABASE_PUBLISHABLE_KEY,Authorization:'Bearer '+token},redirect:'error',signal:AbortSignal.timeout(6000)});
  if (response.status>=500 || response.status===429) throw new Error('auth unavailable');
  if (!response.ok) return null;
  const user=await response.json();
  return user.email_confirmed_at && owners.includes(user.id)?user.id:null;
}
module.exports={originsFor,readToken,ownerFor};
