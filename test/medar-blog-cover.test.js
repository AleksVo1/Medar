'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {readFileSync}=require('node:fs');
const {join}=require('node:path');
const {handlerFactory}=require('../api/medar-blog');
const {coverURL,coverInfo,decodeCover,maxEncoded}=require('../server/medar-blog-cover');

const config={SUPABASE_URL:'https://fixture.supabase.co',SUPABASE_PUBLISHABLE_KEY:'sb_publishable_fixture',
  MEDAR_DB_SECRET_KEY:'sb_secret_fixture',MEDAR_OWNER_IDS:'11111111-1111-4111-8111-111111111111',VERCEL_ENV:'production'};
const owner='__Host-medar-session=a.b.owner', seller='__Host-medar-session=a.b.seller';
const jpeg=readFileSync(join(__dirname,'../blog/assets/meadow.jpg'));
const payload={title:'Мед',category:'Мед',image:'',body:'Текст',description:'Опис',coverUpload:jpeg.toString('base64')};
const admin='/api/medar-blog?mode=admin';

function fixture(){
  const storage=new Map(),calls=[];
  const m={bucket:null,storage,calls,row:null};
  const handle=handlerFactory(config,async(raw,opt)=>{
    const u=new URL(raw), p=u.pathname, q=u.searchParams, method=opt.method;
    calls.push({p,q,method});
    if(p.endsWith('/user'))return Response.json({id:opt.headers.Authorization.endsWith('.owner')?config.MEDAR_OWNER_IDS:'seller',email_confirmed_at:'2026-12-17'});
    assert.equal(u.origin,config.SUPABASE_URL);
    assert.equal(opt.headers.apikey,config.MEDAR_DB_SECRET_KEY);
    assert.equal(opt.redirect,'error');
    if(p==='/storage/v1/bucket'){
      const body=JSON.parse(opt.body);
      m.bucket=body;
      return Response.json({name:body.name});
    }
    if(p==='/storage/v1/bucket/medar-blog-covers')
      return m.bucket?Response.json(m.bucket):Response.json({statusCode:'404',code:'NoSuchBucket'},{status:400});
    if(p.startsWith('/storage/v1/object/')){
      const key=p.replace(/^\/storage\/v1\/object\/(?:authenticated\/)?/,'');
      if(method==='POST'){
        assert.equal(opt.headers['Content-Type'],'image/jpeg');
        assert.equal(opt.headers['x-upsert'],'false');
        storage.set(key,opt.body);
        return Response.json({Key:key});
      }
      if(method==='DELETE'){storage.delete(key);return Response.json({});}
      assert.match(p,/^\/storage\/v1\/object\/authenticated\//);
      return storage.has(key)?new Response(storage.get(key),{headers:{'content-type':'image/jpeg'}}):new Response('',{status:404});
    }
    assert.equal(p,'/rest/v1/medar_blog_articles');
    if(method==='POST'||method==='PATCH'){
      if(m.failWrite)return Response.json([],{status:m.failWrite});
      if(m.conflict)return Response.json([]);
      m.row={version:1,...m.row,...JSON.parse(opt.body)};
    }
    if(!m.row||(q.has('id')&&q.get('id')!=='eq.'+m.row.id)||(q.has('published')&&!m.row.published))return Response.json([]);
    const select=q.get('select');
    if(select==='image:published->>image')return Response.json([{image:m.row.published?.image}]);
    if(select==='image:draft->>image')return Response.json([{image:m.row.draft.image}]);
    return Response.json([{...m.row,published_image:m.row.published?.image}]);
  });
  m.hit=async(url,method='GET',body,cookie,origin='https://medarstore.vercel.app')=>{
    const res={headers:{},setHeader(k,v){this.headers[k]=v;},end(raw){this.body=raw;}};
    await handle({url,method,headers:{cookie,origin,'content-type':'application/json'},body},res);
    return res;
  };
  m.create=()=>m.hit(admin,'POST',payload,owner);
  m.patch=(body={})=>m.hit(admin+'&id='+m.row.id,'PATCH',{action:'save',version:m.row.version,...body},owner);
  return m;
}

test('owner upload is private until publication; draft bytes never become article data',async()=>{
  const m=fixture(), result=await m.create();
  assert.equal(result.statusCode,201);
  assert.deepEqual(m.bucket,{id:'medar-blog-covers',name:'medar-blog-covers',file_size_limit:1048576,allowed_mime_types:['image/jpeg'],public:false});
  assert.equal(m.row.published,undefined);
  assert.equal(m.row.draft.coverUpload,undefined);
  const link=m.row.draft.image;
  assert.equal(coverInfo(link).id,m.row.id);
  assert.ok(!m.storage.get(coverInfo(link).path).includes('Exif'));
  assert.equal((await m.hit(link)).statusCode,404);
  assert.equal((await m.hit(link,'GET',undefined,seller)).statusCode,404);
  assert.ok(!m.calls.some(c=>c.p.includes('/object/authenticated/')||c.q.get('select')==='image:draft->>image'));
  const draft=await m.hit(link,'GET',undefined,owner);
  assert.equal(draft.statusCode,200);
  assert.equal(draft.headers['Cache-Control'],'no-store');
  assert.equal(draft.headers['X-Content-Type-Options'],'nosniff');
  assert.equal(draft.headers['Content-Type'],'image/jpeg');
  assert.deepEqual(draft.body,decodeCover(payload.coverUpload));
  assert.equal((await m.patch({action:'publish'})).statusCode,200);
  assert.equal((await m.hit(link)).statusCode,200);
  assert.equal((await m.hit(link,'HEAD')).body,undefined);
  assert.ok((await m.hit('/blog/')).body.includes('src="'+link+'"'));
  assert.ok((await m.hit('/blog/articles/'+m.row.slug+'/')).body.includes('https://medarstore.vercel.app'+link));
});

test('replacement keeps the published photograph intact; retires obsolete private objects',async()=>{
  const m=fixture();
  await m.create();
  await m.patch({action:'publish'});
  const old=m.row.published.image;
  await m.patch({...payload,image:old});
  const replacement=m.row.draft.image;
  assert.notEqual(old,replacement);
  assert.equal((await m.hit(old)).statusCode,200);
  assert.equal((await m.hit(replacement)).statusCode,404);
  await m.patch({...payload,image:replacement});
  assert.equal(m.storage.size,2);
  assert.ok(!m.storage.has(coverInfo(replacement).path));
  assert.equal((await m.patch({action:'publish'})).statusCode,200);
  assert.equal((await m.hit(old)).statusCode,404);
  assert.equal(m.storage.size,1);
  assert.ok(m.storage.has(coverInfo(m.row.published.image).path));
});

test('input rejects forged/oversized/malformed images, appended bytes and cross-article references before storage',async()=>{
  const m=fixture();
  const large=Buffer.from(jpeg);
  large.writeUInt16BE(1601,large.indexOf(Buffer.from([255,192]))+5);
  for(const bad of [false,[],{},'',Buffer.from('<svg/>').toString('base64'),payload.coverUpload.slice(0,-8),
    Buffer.concat([jpeg,Buffer.from('x')]).toString('base64'),large.toString('base64'),'A'.repeat(maxEncoded+4)])
    assert.equal((await m.hit(admin,'POST',{...payload,coverUpload:bad},owner)).statusCode,400);
  assert.equal((await m.hit(admin,'POST',{...payload,image:coverURL(config.MEDAR_OWNER_IDS)},owner)).statusCode,400);
  assert.equal((await m.hit(admin,'POST',payload)).statusCode,401);
  assert.equal((await m.hit(admin,'POST',payload,seller)).statusCode,401);
  assert.equal((await m.hit(admin,'POST',payload,owner,'https://example.com')).statusCode,403);
  assert.equal((await m.hit('/api/medar-blog?cover=not-an-object')).statusCode,404);
  assert.ok(m.calls.every(c=>c.p.endsWith('/user')));
});

test('refuses a public bucket, missing cover, foreign reference and stale version',async()=>{
  const m=fixture();
  m.bucket={id:'medar-blog-covers',public:true};
  assert.equal((await m.create()).statusCode,503);
  assert.equal(m.storage.size,0);
  assert.equal(m.row,null);
  m.bucket=null;
  await m.create();
  assert.equal((await m.patch({...payload,image:coverURL(m.row.id)})).statusCode,400);
  assert.equal((await m.patch({...payload,version:7})).statusCode,409);
  assert.equal(m.storage.size,1);
  m.storage.clear();
  assert.equal((await m.patch({action:'publish'})).statusCode,503);
  assert.equal(m.row.published,undefined);
});

test('race/rejected save cleans only the new object; uncertain write never deletes a possibly committed cover',async()=>{
  const m=fixture();
  await m.create();
  const original=coverInfo(m.row.draft.image).path;
  m.conflict=true;
  assert.equal((await m.patch(payload)).statusCode,409);
  assert.deepEqual([...m.storage.keys()],[original]);
  m.failWrite=400;
  assert.equal((await m.patch(payload)).statusCode,503);
  assert.deepEqual([...m.storage.keys()],[original]);
  m.failWrite=504;
  assert.equal((await m.patch(payload)).statusCode,503);
  assert.equal(m.storage.size,2);
  assert.ok(m.storage.has(original));
});
