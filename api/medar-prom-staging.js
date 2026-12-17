'use strict';
const {ownerFor} = require('../server/medar-access');
const host = 'medarstore.vercel.app';
const origin = 'https://'+host;
const {uuid,sha256,exact,matches,validPayload,readStageJson} = require('../server/medar-prom-staging');

function handlerFactory(env=process.env,request=fetch) {
  return async function promStaging(req,res) {
    res.setHeader('Cache-Control','private, no-store');
    res.setHeader('Content-Type','application/json; charset=utf-8');
    res.setHeader('X-Content-Type-Options','nosniff');
    res.setHeader('X-Robots-Tag','noindex, nofollow');
    res.setHeader('Referrer-Policy','no-referrer');
    const send=(status,body)=>{res.statusCode=status;return res.end(JSON.stringify(body));};
    const fail=(status,error)=>send(status,{error});
    try {
      if (env.MEDAR_PROM_STAGING_DISABLED === 'true' ||
          (env.VERCEL_ENV !== 'production' && env.VERCEL_TARGET_ENV !== 'production') ||
          req.headers.host !== host) return fail(404,'not_found');
      const query = new URL(req.url,'http://localhost').searchParams;
      const action = query.get('action');
      if (query.size !== 1 || !['inspect','stage'].includes(action)) return fail(404,'not_found');
      if (req.method !== 'POST') {
        res.setHeader('Allow','POST');
        return fail(405,'method');
      }
      if (req.headers.origin !== origin ||
          !/^application\/json(?:;|$)/i.test(req.headers['content-type']||'')) return fail(403,'origin');
      const url = env.SUPABASE_URL?.replace(/\/$/,'');
      const secret = env.MEDAR_DB_SECRET_KEY;
      if (!/^https:\/\/[a-z0-9-]+\.supabase\.co$/.test(url) || !secret?.startsWith('sb_secret_'))
        return fail(503,'unavailable');
      const owner = await ownerFor(req,env,request);
      if (!matches(uuid,owner) || (env.MEDAR_SELLER_IDS||'').split(',').some(id=>id.trim() === owner))
        return fail(403,'owner');
      let data;
      try { data = await readStageJson(req); }
      catch (error) { return error.statusCode === 413 ? fail(413,'size') : fail(400,'invalid'); }
      const inspecting = action === 'inspect';
      if (!exact(data,inspecting ? ['payload'] : ['payload','confirmDigest']) ||
          !validPayload(data.payload) || (!inspecting && !matches(sha256,data.confirmDigest))) return fail(400,'invalid');
      const args = inspecting ? {p_payload:data.payload} :
        {p_payload:data.payload,p_digest:data.confirmDigest,p_owner:owner};
      const response = await request(url+'/rest/v1/rpc/medar_prom_'+action+'_v1',{
        method:'POST',
        headers:{apikey:secret,Accept:'application/json','Content-Type':'application/json'},
        body:JSON.stringify(args),redirect:'error',signal:AbortSignal.timeout(9000)
      });
      if (response.status === 422) return fail(422,'invalid_catalog');
      if (response.status === 409) return fail(409,'preview_changed');
      if (!response.ok) return fail(503,'unavailable');
      const result = await response.json();
      if (result?.state !== 'draft' || !matches(sha256,result.digest) ||
          result.productCount !== data.payload.products.length ||
          result.categoryCount !== data.payload.categories.length) return fail(503,'unavailable');
      const receipt = {digest:result.digest,state:'draft',productCount:result.productCount,categoryCount:result.categoryCount};
      if (inspecting) return send(200,receipt);
      if (!matches(uuid,result.batchId) || result.digest !== data.confirmDigest || typeof result.created !== 'boolean')
        return fail(503,'unavailable');
      return send(result.created ? 201 : 200,{...receipt,batchId:result.batchId,created:result.created});
    } catch {
      return fail(503,'unavailable');
    }
  };
}
module.exports=handlerFactory();
module.exports.handlerFactory=handlerFactory;
