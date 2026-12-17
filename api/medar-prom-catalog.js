'use strict';
const host='medarstore.vercel.app';
const id=/^[0-9]{1,24}$/;
const productId=/^(?:nuts-mix|prom-[0-9]{1,24})$/;
const photo=/^https:\/\/images\.prom\.ua\/[A-Za-z0-9_./%~-]+\.(jpg|jpeg|png|webp|gif|avif)$/;
const salesUnits=new Set(['piece','kilogram','100g']);
const match=(pattern,value)=>typeof value==='string' && pattern.test(value);
const normalizedText=(value,limit)=>typeof value==='string' && value.length<=limit*2;
const nullableText=(value,limit)=>value===null || normalizedText(value,limit);
const category=c=>{
  if (!c || !match(id,c.id) || !(c.parentId===null || match(id,c.parentId)) || !normalizedText(c.name,500))
    throw new Error('category');
  return {id:c.id,parentId:c.parentId,name:c.name};
};
const trait=t=>{
  if (!t || !normalizedText(t.name,255) || !nullableText(t.unit,100) || !normalizedText(t.value,2000))
    throw new Error('characteristic');
  return {name:t.name,unit:t.unit,value:t.value};
};
const product=p=>{
  if (!p || !match(productId,p.id) || !normalizedText(p.sku,64) || !match(id,p.categoryId) ||
      !normalizedText(p.name,200) || !normalizedText(p.description,12000) ||
      !Number.isInteger(p.priceMinor) || p.priceMinor<0 || p.priceMinor>100000000 ||
      !salesUnits.has(p.salesUnit) || !normalizedText(p.declaredSalesUnit,100) ||
      !Array.isArray(p.imageUrls) || p.imageUrls.length>50 ||
      p.imageUrls.some(u=>!match(photo,u) || u.includes('..')) ||
      !Array.isArray(p.characteristics) || p.characteristics.length>100 ||
      !nullableText(p.seoTitleUk,500) || !nullableText(p.seoDescriptionUk,4000))
    throw new Error('product');
  return {id:p.id,sku:p.sku,categoryId:p.categoryId,name:p.name,description:p.description,
    priceMinor:p.priceMinor,salesUnit:p.salesUnit,declaredSalesUnit:p.declaredSalesUnit,
    imageUrls:p.imageUrls,characteristics:p.characteristics.map(trait),seoTitleUk:p.seoTitleUk,
    seoDescriptionUk:p.seoDescriptionUk};
};

function handlerFactory(env=process.env,request=fetch) {
  return async (req,res)=>{
    res.setHeader('Cache-Control','no-store');
    res.setHeader('Content-Type','application/json; charset=utf-8');
    res.setHeader('X-Content-Type-Options','nosniff');
    const send=(status,body)=>{res.statusCode=status;return res.end(JSON.stringify(body));};
    const fail=(status,error)=>send(status,{error});
    try {
      if ((env.VERCEL_ENV!=='production' && env.VERCEL_TARGET_ENV!=='production') ||
          req.headers.host!==host || new URL(req.url,'http://localhost').search)
        return fail(404,'not_found');
      if (req.method!=='GET') {res.setHeader('Allow','GET');return fail(405,'method');}
      const url=env.SUPABASE_URL?.replace(/\/$/,'');
      const secret=env.MEDAR_DB_SECRET_KEY;
      if (!/^https:\/\/[a-z0-9-]+\.supabase\.co$/.test(url) || !secret?.startsWith('sb_secret_'))
        return fail(503,'unavailable');
      const response=await request(url+'/rest/v1/rpc/medar_prom_catalog_v1',{
        method:'POST',
        headers:{apikey:secret,Accept:'application/json','Content-Type':'application/json'},
        body:'{}',redirect:'error',signal:AbortSignal.timeout(9000)
      });
      if (!response.ok) return fail(503,'unavailable');
      const data=await response.json();
      if (!Array.isArray(data?.categories) || !Array.isArray(data?.products)) return fail(503,'unavailable');
      const body={categories:data.categories.map(category),products:data.products.map(product)};
      const cats=new Set(body.categories.map(c=>c.id));
      if (cats.size!==body.categories.length || new Set(body.products.map(p=>p.id)).size!==body.products.length ||
          body.products.some(p=>!cats.has(p.categoryId)) ||
          body.categories.some(c=>c.parentId && !cats.has(c.parentId))) return fail(503,'unavailable');
      return send(200,body);
    } catch {
      return fail(503,'unavailable');
    }
  };
}
module.exports=handlerFactory();
module.exports.handlerFactory=handlerFactory;
