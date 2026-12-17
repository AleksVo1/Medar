'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {handlerFactory}=require('../api/medar-ai');
const uid='11111111-1111-4111-8111-111111111111',host='medarstore.vercel.app';
const env={VERCEL_ENV:'production',SUPABASE_URL:'https://fixture.supabase.co',SUPABASE_PUBLISHABLE_KEY:'sb_publishable_fixture',
 MEDAR_OWNER_IDS:uid,MEDAR_OPENAI_API_KEY:'openai-fixture-secret',MEDAR_GEMINI_API_KEY:'gemini-fixture-secret'};
const body={type:'description',provider:'auto',name:'Мед',category:'Мед',pack:'1 л'};
const copy={sub:'Мед',desc:'Опис',composition:'',origin:''};
function setup(e=env,reply) {
 const calls=[];
 const handler=handlerFactory(e,async(url,opts)=>{
  if(url.endsWith('/auth/v1/user')) return Response.json({id:uid,email_confirmed_at:'fixture'});
  calls.push({url,opts});
  if(reply)return reply(url,opts);
  if(url.includes('generativelanguage')) return Response.json({candidates:[{content:{parts:[{text:JSON.stringify(copy)}]}}]});
  if(url.endsWith('/images/generations')) return Response.json({data:[{b64_json:Buffer.from('ffd8ffe00100000000000000','hex').toString('base64')}]});
  return Response.json({status:'completed',output:[{type:'message',role:'assistant',content:[{type:'output_text',text:JSON.stringify(copy)}]}]});
 });
 const send=(method='POST',data=body,headers={})=>{
  const res={headers:{},setHeader(k,v){this.headers[k]=v},end(s){this.body=JSON.parse(s)}};
  return handler({method,url:'/api/medar-ai',body:data,headers:{host,origin:'https://'+host,'content-type':'application/json',
   cookie:'__Host-medar-session=fixture.qt.sig',...headers}},res).then(()=>res);
 };
 return {calls,send};
}
test('GET never invokes a generative API or exposes credentials',async()=>{
 const f=setup();
 const r=await f.send('GET');
 assert.deepEqual(r.body,{openai:true,gemini:true});assert.equal(f.calls.length,0);
 assert.equal(r.headers['Cache-Control'],'private, no-store');
});
test('rejects anonymous, wrong origin, preview, role collision, malformed input',async()=>{
 const f=setup(),seller=setup({...env,MEDAR_SELLER_IDS:uid});
 assert.equal((await f.send('POST',body,{cookie:''})).statusCode,403);
 assert.equal((await f.send('POST',body,{origin:'https://other.test'})).statusCode,403);
 assert.equal((await seller.send()).statusCode,403);
 assert.equal((await f.send('POST',body,{host:'preview.test'})).statusCode,404);
 assert.equal((await f.send('POST',{...body,name:'<x>'})).statusCode,400);
 assert.equal((await f.send('POST',{...body,key:'bad'})).statusCode,400);
 assert.equal(f.calls.length,0);
});
test('Auto uses one provider; keys only in headers; image flow is bounded',async()=>{
 const f=setup();
 assert.deepEqual((await f.send()).body,{provider:'gemini',draft:copy});
 const result=await f.send('POST',{...body,type:'image',provider:'openai'});
 assert.equal(result.statusCode,200);assert.equal(result.body.image.mime,'image/jpeg');
 assert.equal((await f.send('POST',{...body,type:'image',provider:'openai'})).statusCode,429);
 assert.equal(f.calls.length,2);
 assert.equal(f.calls[0].opts.headers['x-goog-api-key'],env.MEDAR_GEMINI_API_KEY);
 assert.equal(f.calls[1].opts.headers.Authorization,'Bearer '+env.MEDAR_OPENAI_API_KEY);
 assert.ok(!f.calls.some(x=>[env.MEDAR_OPENAI_API_KEY,env.MEDAR_GEMINI_API_KEY].some(k=>(x.url+x.opts.body).includes(k))));
});
test('missing key does not fall back from explicit selection',async()=>{
 const f=setup({...env,MEDAR_OPENAI_API_KEY:''});
 assert.deepEqual((await f.send('POST',{...body,provider:'openai'})).body,{error:'not_configured'});
 assert.equal(f.calls.length,0);
});

test('documented provider model IDs and request shapes',async()=>{
 const f=setup();
 assert.equal((await f.send('POST',{...body,provider:'openai'})).statusCode,200);
 assert.equal(f.calls[0].url,'https://api.openai.com/v1/responses');
 const text=JSON.parse(f.calls[0].opts.body);
 assert.equal(text.model,'gpt-5.6-luna');assert.equal(text.store,false);
 assert.equal(text.text.format.type,'json_schema');assert.equal(text.reasoning.effort,'none');
 await f.send('POST',{...body,provider:'gemini'});
 assert.ok(f.calls[1].url.endsWith('/gemini-3-flash-preview:generateContent'));
 assert.deepEqual(JSON.parse(f.calls[1].opts.body).generationConfig.thinkingConfig,{thinkingLevel:'MINIMAL'});
 await f.send('POST',{...body,type:'image',provider:'openai'});
 const photo=JSON.parse(f.calls[2].opts.body);
 assert.equal(photo.model,'gpt-image-2.6-flare');
 assert.equal(photo.size,'1024x1024'); assert.equal(photo.quality,'low');assert.equal(photo.output_format,'jpeg');
});

test('distinguishes common provider rejections without exposing the upstream body or retrying',async()=>{
 const secret='private-upstream-data';
 const fixtures=[
  [400,{status:'INVALID_ARGUMENT',details:[{reason:'API_KEY_INVALID'}]},'provider_key'],
  [401,{code:'invalid_api_key'},'provider_key'],
  [400,{status:'FAILED_PRECONDITION',message:'Enable billing '+secret},'provider_billing'],
  [429,{code:'insufficient_quota'},'provider_billing'],
  [403,{},'provider_permission'],[404,{},'provider_model'],
  [400,{},'provider_request'],[429,{},'provider_limit'],[503,{},'provider_unavailable'],
 ];
 for(const [status,error,category] of fixtures){
  const f=setup(env,()=>Response.json({error:{message:secret,...error}},{status}));
  const response=await f.send();
  assert.deepEqual(response.body,{error:category,provider:'gemini',operation:'description',upstreamStatus:status});
  assert.equal(response.statusCode,category==='provider_limit'?429:502);
  assert.equal(f.calls.length,1);
  assert.ok(!JSON.stringify(response).includes(secret));
 }
});
test('Gemini expects structured text and extracts the image from a text-plus-image response',async()=>{
 const pic=Buffer.from('89504e470d0a1a0a00000000','hex').toString('base64');
 const f=setup(env,(url,opts)=>{
  const config=JSON.parse(opts.body).generationConfig;
  if(url.includes('flash-image')){
   assert.deepEqual(config.responseModalities,['TEXT','IMAGE']);
   return Response.json({candidates:[{content:{parts:[{text:'preview'}, {inlineData:{mimeType:'image/png',data:pic}}]}}]});
  }
  assert.deepEqual(config.responseJsonSchema.required,Object.keys(copy));
  return Response.json({candidates:[{content:{parts:[{text:JSON.stringify(copy)}]}}]});
 });
 assert.equal((await f.send()).statusCode,200);
 assert.deepEqual((await f.send('POST',{...body,type:'image'})).body,{provider:'gemini',image:{mime:'image/png',data:pic}});
});

test('an explicit Vercel model override still takes precedence',async()=>{
 const f=setup({...env,MEDAR_OPENAI_TEXT_MODEL:'gpt-5.6-terra'});
 const response=await f.send('POST',{...body,provider:'openai'});
 assert.equal(response.statusCode,200);
 assert.equal(JSON.parse(f.calls[0].opts.body).model,'gpt-5.6-terra');
});

test('Gemini model override affects descriptions only',async()=>{
 const f=setup({...env,MEDAR_GEMINI_TEXT_MODEL:'gemini-3.5-flash-lite'});
 assert.equal((await f.send('POST',{...body,provider:'gemini'})).statusCode,200);
 assert.ok(f.calls[0].url.endsWith('/gemini-3.5-flash-lite:generateContent'));
 assert.equal(JSON.parse(f.calls[0].opts.body).generationConfig.thinkingConfig,undefined);
 await f.send('POST',{...body,provider:'gemini',type:'image'});
 assert.ok(f.calls[1].url.endsWith('/gemini-3.1-flash-image:generateContent'));
});
