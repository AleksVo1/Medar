'use strict';
const media=require('../server/medar-product-media');
const {productionHostsFor}=require('../server/medar-access');
const {product,projectList}=require('../server/medar-prom-catalog-projection');

function handlerFactory(env=process.env,request=fetch) {
  return async (req,res)=>{
    res.setHeader('Cache-Control','no-store');
    res.setHeader('Content-Type','application/json; charset=utf-8');
    res.setHeader('X-Content-Type-Options','nosniff');
    const send=(status,body)=>{res.statusCode=status;return res.end(JSON.stringify(body));};
    const fail=(status,error)=>send(status,{error});
    try {
      const query=new URL(req.url,'http://localhost').search;
      const photo=media.owned.exec('/api/medar-prom-catalog'+query);
      const repeat=query==='?action=repeat';
      if ((env.VERCEL_ENV!=='production' && env.VERCEL_TARGET_ENV!=='production') ||
          !productionHostsFor(env).has(req.headers.host) || (!repeat && !photo && query))
        return fail(404,'not_found');
      if (!repeat && req.method!=='GET') {res.setHeader('Allow','GET');return fail(405,'method');}
      const url=env.SUPABASE_URL?.replace(/\/$/,'');
      const secret=env.MEDAR_DB_SECRET_KEY;
      if (!/^https:\/\/[a-z0-9-]+\.supabase\.co$/.test(url) || !secret?.startsWith('sb_secret_'))
        return fail(503,'unavailable');
      if(photo)return await media.publicImage({req,res,env,request,id:photo[1],digest:photo[2],fail});
      if(repeat)return await require('../server/medar-repeat-quote')({req,res,env,request,url,secret,send,fail,sandbox:(env.MEDAR_CHECKOUT_MODE??'sandbox')==='sandbox'});
      const response=await request(url+'/rest/v1/rpc/medar_prom_catalog_v1',{
        method:'POST',
        headers:{apikey:secret,Accept:'application/json','Content-Type':'application/json'},
        body:'{}',redirect:'error',signal:AbortSignal.timeout(9000)
      });
      if (!response.ok) return fail(503,'unavailable');
      const data=await response.json();
      return send(200,projectList(data,row=>{
        const count=row.availableUnits;
        return {...product(row),inStock:Number.isSafeInteger(count) && count>=0 ? count>0 : row.inStock===true,
          ...(Number.isSafeInteger(count) && count>=0 ? {availableUnits:count} : {})};
      }));
    } catch {
      return fail(503,'unavailable');
    }
  };
}
module.exports=handlerFactory();
module.exports.handlerFactory=handlerFactory;
