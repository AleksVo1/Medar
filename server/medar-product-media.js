'use strict';
const {createHash}=require('node:crypto');
const {decodeCover,maxEncoded}=require('./medar-blog-cover');
const {ownerFor}=require('./medar-access');
const {exact,readStageJson}=require('./medar-prom-staging');
const bucket='medar-product-photos',maxImage=1024*1024,maxReference=4*1024*1024;
const product=/^(?:nuts-mix|prom-[0-9]{1,24})$/;
const owned=/^\/api\/medar-prom-catalog\?photo=(nuts-mix|prom-[0-9]{1,24})\.([0-9a-f]{64})\.jpg$/;
const legacy=/^https:\/\/images\.prom\.ua\/[A-Za-z0-9_./%~-]+\.(?:jpg|jpeg|png|webp|gif|avif)$/;
const allowed=(url,id)=>typeof url==='string'&&url.length<=1000&&!url.includes('..')&&!/[\x00-\x20\x7f]/.test(url)&&
 (legacy.test(url)||owned.exec(url)?.[1]===id && typeof id==='string');
const ownURL=(id,digest)=>'/api/medar-prom-catalog?photo='+id+'.'+digest+'.jpg';
const bytesHash=b=>createHash('sha256').update(b).digest('hex');
class MediaError extends Error{constructor(status,kind){super(kind);this.status=status;}}
const bad=(s,k)=>{throw new MediaError(s,k);};
function context(env,request){
 const url=env.SUPABASE_URL?.replace(/\/$/,''), key=env.MEDAR_DB_SECRET_KEY;
 if(!/^https:\/\/[a-z0-9-]+\.supabase\.co$/.test(url)||!key?.startsWith('sb_secret_'))bad(503,'unavailable');
 return async(path,method,body,headers={})=>request(url+path,{method,redirect:'error',signal:AbortSignal.timeout(7500),headers:{apikey:key,...headers},body});
}
async function access(call,id,ref,staff){
 const result=await call('/rest/v1/rpc/medar_product_photo_access_v1','POST',JSON.stringify({p_id:id,p_url:ref,p_owner:staff}),{'Content-Type':'application/json'});
 if(!result.ok)bad(503,'unavailable');
 return (await result.json())===true;
}
async function bounded(res,limit){
 if(!res.ok||!res.body||Number(res.headers.get('content-length'))>limit)bad(422,'source_unavailable');
 const chunks=[];let total=0;
 for await(const chunk of res.body){total+=chunk.length;if(total>limit)bad(422,'source_unavailable');chunks.push(Buffer.from(chunk));}
 if(!total)bad(422,'source_unavailable');
 return Buffer.concat(chunks);
}
async function readOwned(call,id,digest){
 const response=await call('/storage/v1/object/authenticated/'+bucket+'/'+id+'/'+digest+'.jpg','GET');
 const bytes=await bounded(response,maxImage);
 if(bytesHash(bytes)!==digest)bad(503,'unavailable');
 return bytes;
}
async function storePhoto(req,env,request,send){
 let input;try{input=await readStageJson(req);}catch(e){bad(e.statusCode===413?413:400,'invalid');}
 if(!exact(input,['id','data'])||typeof input.id!=='string'||!product.test(input.id)||typeof input.data!=='string'||input.data.length>maxEncoded)bad(400,'invalid');
 const bytes=decodeCover(input.data);if(!bytes)bad(400,'invalid_image');
 const call=context(env,request),hash=bytesHash(bytes),ref=ownURL(input.id,hash);
 if(!await access(call,input.id,null,true))bad(404,'not_found');
 const res=await call('/storage/v1/object/'+bucket+'/'+input.id+'/'+hash+'.jpg','POST',bytes,{'Content-Type':'image/jpeg','x-upsert':'false'});
 if(!res.ok){
  const err=await res.json().catch(()=>null);
  if(![400,409].includes(res.status)||!(String(err?.statusCode)==='409'||['Duplicate','KeyAlreadyExists','ResourceAlreadyExists'].includes(err?.error)||['Duplicate','KeyAlreadyExists','ResourceAlreadyExists'].includes(err?.code)))bad(503,'upload_failed');
  await readOwned(call,input.id,hash); // duplicate is a retry only if bytes match.
 }
 return send(200,{url:ref});
}
async function publicImage({req,res,env,request,id,digest,fail}){
 try{
  const call=context(env,request),ref=ownURL(id,digest);
  res.setHeader('Vary','Cookie');res.setHeader('Cache-Control','private, no-store');
  if(!await access(call,id,ref,false)){
   const owner=await ownerFor(req,res,env,request);
   if(!owner||(env.MEDAR_SELLER_IDS||'').split(',').some(x=>x.trim()===owner)||!await access(call,id,ref,true))return fail(404,'not_found');
  }
  const bytes=await readOwned(call,id,digest);
  res.statusCode=200;res.setHeader('Content-Type','image/jpeg');res.setHeader('Content-Length',String(bytes.length));
  res.setHeader('Content-Disposition','inline; filename="product.jpg"');return res.end(bytes);
 }catch{return fail(503,'unavailable');}
}
async function reference(src,env,request){
 if(exact(src,['data'])){
  const bytes=decodeCover(src.data);if(!bytes)bad(400,'invalid_image');
  return {mime:'image/jpeg',bytes};
 }
 if(!exact(src,['id','url'])||typeof src.id!=='string'||!product.test(src.id)||!allowed(src.url,src.id))bad(400,'invalid_source');
 const call=context(env,request);
 if(!await access(call,src.id,src.url,true))bad(404,'source_not_found');
 const found=owned.exec(src.url);
 if(found)return {mime:'image/jpeg',bytes:await readOwned(call,src.id,found[2])};
 const source=new URL(src.url);
 if(source.origin!=='https://images.prom.ua'||source.href!==src.url)bad(400,'invalid_source');
 const response=await request(source.href,{method:'GET',redirect:'error',signal:AbortSignal.timeout(9000),headers:{Accept:'image/jpeg,image/png,image/webp'}});
 const bytes=await bounded(response,maxReference), ct=(response.headers.get('content-type')||'').split(';')[0].trim().toLowerCase();
 const mime=bytes[0]===255&&bytes[1]===216&&bytes[2]===255?'image/jpeg':
  bytes.subarray(0,8).equals(Buffer.from('89504e470d0a1a0a','hex'))?'image/png':
  bytes.toString('ascii',0,4)==='RIFF'&&bytes.toString('ascii',8,12)==='WEBP'?'image/webp':null;
 if(!mime||ct!==mime)bad(422,'unsupported_image');
 return {mime,bytes};
}
module.exports={owned,allowed,storePhoto,publicImage,reference,MediaError};
