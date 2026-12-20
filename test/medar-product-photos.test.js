'use strict';
const test=require('node:test'),A=require('node:assert/strict');
const {readFileSync}=require('node:fs'),{join}=require('node:path'),{createHash}=require('node:crypto');
const aiFactory=require('../api/medar-ai').handlerFactory,manager=require('../api/medar-products-admin').handlerFactory;
const publicFactory=require('../api/medar-prom-catalog').handlerFactory,media=require('../server/medar-product-media');
const {decodeCover}=require('../server/medar-blog-cover');
const data=readFileSync(join(__dirname,'../blog/assets/meadow.jpg')).toString('base64'), jpeg=decodeCover(data);
const hash=createHash('sha256').update(jpeg).digest('hex'),host='medarstore.vercel.app',id='nuts-mix',ref='/api/medar-prom-catalog?photo='+id+'.'+hash+'.jpg';
const uid='11111111-1111-4111-8111-111111111111',env={VERCEL_ENV:'production',SUPABASE_URL:'https://fixture.supabase.co',SUPABASE_PUBLISHABLE_KEY:'sb_publishable_fixture',MEDAR_DB_SECRET_KEY:'sb_secret_fixture',MEDAR_OWNER_IDS:uid,MEDAR_OPENAI_API_KEY:'unit-openai',MEDAR_GEMINI_API_KEY:'unit-gemini'};
const prom='https://images.prom.ua/123_product.jpg';
function fixture(){
 let attached=false,published=false,stored;const calls=[];
 const request=async(raw,opt)=>{
  const url=new URL(raw);calls.push({url,opt});
  if(url.hostname==='fixture.supabase.co'){
   if(url.pathname.endsWith('/user'))return Response.json({id:uid,email_confirmed_at:'fixture'});
   A.equal(opt.headers.apikey,env.MEDAR_DB_SECRET_KEY);
   if(url.pathname.endsWith('/medar_product_photo_access_v1')){
    const {p_id,p_url,p_owner}=JSON.parse(opt.body);
    return Response.json(p_id===id&&(p_owner||published)&&(p_url===null||p_url===prom||attached&&p_url===ref));
   }
   if(url.pathname.includes('/storage/v1/object/')){
    A.equal(url.pathname.split('/').slice(-3).join('/'),'medar-product-photos/'+id+'/'+hash+'.jpg');
    if(opt.method==='POST'){if(stored)return Response.json({statusCode:'409',error:'Duplicate'},{status:400});
     A.equal(opt.headers['x-upsert'],'false');stored=Buffer.from(opt.body); return Response.json({}, {status:201});}
    return stored?new Response(stored):new Response(null,{status:404});
   }
   throw Error('unexpected DB request '+url.pathname);
  }
  if(raw===prom){A.equal(opt.redirect,'error');A.deepEqual(Object.keys(opt.headers),['Accept']);return new Response(jpeg,{headers:{'content-type':'image/jpeg'}});}
  return Response.json(url.host==='api.openai.com'?{data:[{b64_json:jpeg.toString('base64')}]}:{candidates:[{content:{parts:[{inlineData:{mimeType:'image/jpeg',data:jpeg.toString('base64')}}]}}]});
 };
 const run=async(handler,url,body,method='POST',headers={})=>{
  const res={headers:{},setHeader(k,v){this.headers[k]=v;},end(payload){this.body=Buffer.isBuffer(payload)?payload:JSON.parse(payload)}};
  await handler({headers:{host,origin:'https://'+host,'content-type':'application/json',cookie:'__Host-medar-session=a.b.owner',...headers},url,body,method},res);return res;
 };
 return {calls,run,request,admin:manager(env,request),api:publicFactory(env,request),ai:aiFactory(env,request),attach:()=>{attached=true;},publish:()=>{published=true;}};
}
test('owner stages normalized JPEG: duplicate retry reuses bytes, unlinked or hidden image not public',async()=>{
 const f=fixture(),path='/api/medar-products-admin?action=photo',body={id,data};
 for(let i=0;i<2;i++){const put=await f.run(f.admin,path,body);A.equal(put.statusCode,200);A.equal(put.body.url,ref);}
 A.equal((await f.run(f.api,ref,null,'GET',{cookie:''})).statusCode,404);
 A.equal((await f.run(f.api,ref,null,'GET')).statusCode,404);
 f.attach();A.equal((await f.run(f.api,ref,null,'GET',{cookie:''})).statusCode,404);
 A.deepEqual((await f.run(f.api,ref,null,'GET')).body,jpeg); f.publish();
 const publicPhoto=await f.run(f.api,ref,null,'GET',{cookie:''});A.deepEqual(publicPhoto.body,jpeg);A.equal(publicPhoto.headers['Cache-Control'],'private, no-store');A.equal(publicPhoto.headers['Content-Type'],'image/jpeg');
});
test('upload rejects unauthorized, cross-site, invalid bytes, shape, size and missing product before any write',async()=>{
 const f=fixture(),p='/api/medar-products-admin?action=photo';
 for(const [input,headers,status] of [[{id,data},{cookie:''},403],[{id,data},{origin:'https://elsewhere.test'},403],[{id,data:'AAAA'},{},400],[{id,data,x:1},{},400],[{id:'prom-8',data},{},404],[{id,data},{'content-length':'30000000'},413]])
   A.equal((await f.run(f.admin,p,input,'POST',headers)).statusCode,status);
 A.equal(f.calls.some(c=>c.url.pathname.startsWith('/storage')),false);
});
const base={type:'image_edit',provider:'openai',name:'Мед',pack:'',category:'Їжа'};
test('OpenAI edits endpoint gets actual selected file; no generation or write, shared image throttle',async()=>{
 const f=fixture(); const r=await f.run(f.ai,'/api/medar-ai',{...base,source:{data}}); A.equal(r.statusCode,200);
 const c=f.calls.find(c=>c.url.host==='api.openai.com');A.equal(c.url.pathname,'/v1/images/edits');
 A.deepEqual(Buffer.from(await c.opt.body.get('image').arrayBuffer()),jpeg);A.equal(c.opt.body.get('output_format'),'jpeg');A.match(c.opt.body.get('prompt'),/Preserve/);
 A.equal((await f.run(f.ai,'/api/medar-ai',{type:'image',provider:'openai',name:'A',pack:'',category:''})).statusCode,429);
 A.equal(f.calls.some(c=>c.url.pathname.includes('storage')),false);
});
test('Gemini uses real saved image bytes after checking product and legacy location; no credentials at CDN',async()=>{
 const f=fixture();let r=await f.run(f.ai,'/api/medar-ai',{...base,provider:'gemini',source:{id,url:prom}});A.equal(r.statusCode,200);
 const c=f.calls.find(c=>c.url.host.includes('googleapis'));const pic=JSON.parse(c.opt.body).contents[0].parts.find(x=>x.inlineData);
 A.equal(pic.inlineData.data,jpeg.toString('base64'));A.equal(pic.inlineData.mimeType,'image/jpeg');
 A.equal(f.calls.filter(c=>c.url.host==='images.prom.ua').length,1);
});
test('rejects unbound, unsupported, arbitrary and mis-scoped sources; no edit request or external calls',async()=>{
 for(const source of [{url:prom,id:'prom-8'},{url:'https://elsewhere.test/x.jpg',id},{url:'/api/medar-prom-catalog?photo=prom-88.'+hash+'.jpg',id},{data:'JVBERg=='},{url:'https://images.prom.ua/../a.jpg',id}]){
  const f=fixture(),r=await f.run(f.ai,'/api/medar-ai',{...base,source});A.ok(r.statusCode>=400);A.ok(f.calls.every(c=>c.url.host==='fixture.supabase.co'));
 }
 const denied=fixture();A.equal((await denied.run(denied.ai,'/api/medar-ai',{...base,source:{data}},'POST',{cookie:''})).statusCode,403);
});
test('canonical ID-specific gallery path accepted; malformed/foreign refs rejected',()=>{
 A.equal(media.allowed(ref,id),true);A.equal(media.allowed(ref,'prom-3'),false);for(const other of [ref+'#abc',ref+'&x=1','https://elsewhere.test/a.jpg','data:image/jpeg;base64,x'])A.equal(media.allowed(other,id),false);
});
