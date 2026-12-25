'use strict';
const {ownerFor,productionHostsFor}=require('../server/medar-access');
const {exact,matches,readStageJson,uuid}=require('../server/medar-prom-staging');
const {product,projectList,productId,id,match}=require('../server/medar-prom-catalog-projection');
const {requestedIds,stockRead}=require('../server/medar-owner-stock');
const media=require('../server/medar-product-media');
const allowedMethods=new Set(['GET','PATCH','DELETE']);
const isRevision=n=>Number.isInteger(n) && n>=1 && n<=2147483647;
const plain=(val,max)=>typeof val==='string' && [...val].length<=max &&
 !/&(?:#[0-9]{1,8}|#x[0-9a-f]{1,8}|[a-z][a-z0-9]{1,30});/i.test(val) &&
 !/[<>\u0000-\u0008\u000b-\u001f\u007f-\u009f]/.test(val);
const adminsFor=(env,uid) => !(env.MEDAR_SELLER_IDS||'').split(',').some(x=>x.trim()===uid);
const inventoryKeys=['stockQuantityMilli','costMinor'];
const baseKeys=['id','revision','name','description','priceMinor','categoryId','imageUrls','published'];
const nullableInteger=(n,max)=>n===null||(Number.isInteger(n)&&n>=0&&n<=max);
const validInventory=p=>nullableInteger(p.stockQuantityMilli,1000000000)&&nullableInteger(p.costMinor,100000000);
const adminProduct=(p,inventory=false)=>{
  if (typeof p?.published!=='boolean' || !isRevision(p.revision)) throw new Error('management row');
  if(inventory&&!validInventory(p))throw new Error('inventory row');
  return {...product(p),published:p.published,revision:p.revision,...(inventory?
    {stockQuantityMilli:p.stockQuantityMilli,costMinor:p.costMinor}:{})};
};
const valid=(method,b)=>{
  const includesInventory=method==='PATCH'&&inventoryKeys.some(k=>Object.hasOwn(b||{},k));
  if (!exact(b,method==='PATCH' ? (includesInventory?[...baseKeys,...inventoryKeys]:baseKeys) : ['id','revision']) ||
      (includesInventory&&!validInventory(b)) ||
      !match(productId,b.id) || !isRevision(b.revision)) return false;
  return method==='DELETE' || (
    plain(b.name,200) && b.name.trim().length>0 && !/[\n\t]/.test(b.name) && plain(b.description,12000) &&
    Number.isInteger(b.priceMinor) && b.priceMinor>=1 && b.priceMinor<=100000000 && match(id,b.categoryId) &&
    Array.isArray(b.imageUrls) && b.imageUrls.length<=50 && b.imageUrls.every(u=>media.allowed(u,b.id)) &&
    typeof b.published==='boolean');
};

function handlerFactory(env=process.env,request=fetch) {
  return async (req,res)=>{
    res.setHeader('Cache-Control','private, no-store');
    res.setHeader('Vary','Cookie, Origin');
    res.setHeader('Content-Type','application/json; charset=utf-8');
    res.setHeader('X-Content-Type-Options','nosniff');
    res.setHeader('X-Robots-Tag','noindex, nofollow');
    res.setHeader('Referrer-Policy','no-referrer');
    const send=(status,body)=>{res.statusCode=status;return res.end(JSON.stringify(body));};
    const fail=(status,error)=>send(status,{error});
    try {
      const target=new URL(req.url,'http://localhost');
      const upload=target.search==='?action=photo';
      const stock=target.searchParams.get('action')==='stock';
      if ((env.VERCEL_ENV!=='production' && env.VERCEL_TARGET_ENV!=='production') ||
          !productionHostsFor(env).has(req.headers.host) || (target.search&&!stock&&!upload)) return fail(404,'not_found');
      const origin='https://'+req.headers.host;
      if(stock&&req.method!=='GET'){res.setHeader('Allow','GET');return fail(405,'method');}
      const ids=stock&&target.search.length<=1750?requestedIds(target.searchParams):null;
      if(stock&&!ids)return fail(400,'invalid');
      if(upload&&req.method!=='POST'){res.setHeader('Allow','POST');return fail(405,'method');}
      if (!upload&&!allowedMethods.has(req.method)) {res.setHeader('Allow','GET, PATCH, DELETE');return fail(405,'method');}
      if (req.headers['sec-fetch-site']==='cross-site') return fail(403,'origin');
      if (req.method==='GET') {
        if (req.headers.origin!==undefined && req.headers.origin!==origin) return fail(403,'origin');
      } else if (req.headers.origin!==origin ||
          !/^application\/json(?:;|$)/i.test(req.headers['content-type']||'')) return fail(403,'origin');
      const owner=await ownerFor(req,res,env,request);
      if (!matches(uuid,owner) || !adminsFor(env,owner)) return fail(403,'owner');
      const url=env.SUPABASE_URL?.replace(/\/$/,'');
      const secret=env.MEDAR_DB_SECRET_KEY;
      if (!/^https:\/\/[a-z0-9-]+\.supabase\.co$/.test(url) || !secret?.startsWith('sb_secret_'))
        return fail(503,'unavailable');

      if(upload)return await media.storePhoto(req,env,request,send);
      if(stock)return await stockRead({env,request,url,secret,ids,send,fail});

      let rpc='medar_products_admin_list_v2',args={},data,inventory=req.method==='GET';
      if (req.method!=='GET') {
        if (Number(req.headers['content-length'])>150000) return fail(413,'size');
        try { data=await readStageJson(req); }
        catch(e) {return e.statusCode===413 ? fail(413,'size') : fail(400,'invalid');}
        if (!valid(req.method,data)) return fail(400,'invalid');
        inventory=req.method==='PATCH'&&Object.hasOwn(data,'stockQuantityMilli');
        rpc=req.method==='PATCH'?(inventory?'medar_product_admin_save_v2':'medar_product_admin_save_v1'):'medar_product_admin_archive_v1';
        args={p_id:data.id,p_revision:data.revision};
        if (req.method==='PATCH') args={...args,
          p_name:data.name.trim(),p_description:data.description,p_price:data.priceMinor,
          p_category:data.categoryId,p_images:data.imageUrls,p_published:data.published,
          ...(inventory?{p_stock_milli:data.stockQuantityMilli,p_cost_minor:data.costMinor}:{})};
      }
      const invoke=name=>request(url+'/rest/v1/rpc/'+name,{
        method:'POST',
        headers:{apikey:secret,Accept:'application/json','Content-Type':'application/json'},
        body:JSON.stringify(args),redirect:'error',signal:AbortSignal.timeout(9000)
      });
      let response=await invoke(rpc);
      if (req.method==='GET'&&response.status===404) {
        const err=await response.clone().json().catch(()=>null);
        if(err?.code==='PGRST202'){
          inventory=false;
          response=await invoke('medar_products_admin_list_v1');
        }
      }
      if (!response.ok) {
        const err=await response.json().catch(()=>null);
        if (response.status===400 && err?.code==='PT400') return fail(400,'invalid');
        if (response.status===404 && err?.code==='PT404') return fail(404,'not_found');
        if (response.status===409 && err?.code==='PT409') return fail(409,'stale');
        if (response.status===422 && err?.code==='PT422') return fail(422,'invalid_catalog');
        return fail(503,'unavailable');
      }
      const result=await response.json();
      if (req.method==='GET') return send(200,projectList(result,row=>adminProduct(row,inventory)));
      if (result?.id!==data.id || result.revision!==data.revision+1) return fail(503,'unavailable');
      if (req.method==='PATCH') return send(200,{product:adminProduct(result,inventory)});
      if (result.archived!==true) return fail(503,'unavailable');
      return send(200,{id:result.id,revision:result.revision,archived:true});
    } catch(e) {
      if(e instanceof media.MediaError)return fail(e.status,e.message);
      return fail(503,'unavailable');
    }
  };
}
module.exports=handlerFactory();
module.exports.handlerFactory=handlerFactory;
