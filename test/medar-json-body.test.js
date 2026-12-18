'use strict';

const {test} = require('node:test');
const assert = require('node:assert/strict');
const {Readable} = require('node:stream');
const readSmallJson = require('../server/medar-small-json');
const catalog = require('../api/medar-catalog').handlerFactory;
const blog = require('../api/medar-blog').handlerFactory;

function splitUtf8(raw) {
  const bytes=Buffer.from(raw);
  const at=bytes.findIndex(b=>b>=128)+1;
  assert.ok(at>0);
  return Readable.from([bytes.subarray(0,at), bytes.subarray(at)]);
}

test('small JSON preserves object, string, Buffer and stream input at the UTF-8 byte limit',async()=>{
  const data={q:'М'.repeat(508)};
  const raw=JSON.stringify(data);
  assert.equal(Buffer.byteLength(raw),1024);
  for(const req of [{body:data},{body:raw},{body:Buffer.from(raw)},splitUtf8(raw)])
    assert.deepEqual(await readSmallJson(req),data);
  for(const req of [{body:raw+' '},splitUtf8(raw+' '),{body:{q:data.q+'a'}}])
    await assert.rejects(readSmallJson(req),/size/);
});

const owner='11111111-1111-4111-8111-111111111111';
const env={SUPABASE_URL:'https://fixture.supabase.co',SUPABASE_PUBLISHABLE_KEY:'sb_publishable_fixture',
  MEDAR_DB_SECRET_KEY:'sb_secret_fixture',MEDAR_OWNER_IDS:owner,VERCEL_ENV:'production'};
async function hit(handler,url,data,{length,cookie}={}) {
  const req=data instanceof Readable?data:{body:data};
  Object.assign(req,{url,method:'POST',headers:{origin:'https://medarstore.vercel.app',
    'content-type':'application/json',...(cookie?{cookie}:{}),...(length?{'content-length':String(length)}:{})}});
  const res={headers:{},setHeader(k,v){this.headers[k]=v;},end(raw){this.body=JSON.parse(raw);}};
  await handler(req,res);
  return res;
}

test('product reviews preserve text, pending status and HTTP limits across equivalent JSON transports',async()=>{
  const data={displayName:'Марія',text:'Добре',rating:5,city:'Одеса'};
  const calls=[];
  const handler=catalog(env,async (url,opt)=>{
    calls.push({url,data:JSON.parse(opt.body)});
    return Response.json([{id:'synthetic',product_id:'nuts-mix',display_name:data.displayName,body:data.text,
      rating:data.rating,city:data.city,status:'pending'}]);
  });
  const route='/api/medar-catalog?action=comments&product=nuts-mix';
  const raw=JSON.stringify(data);
  const padded=raw+' '.repeat(16384-Buffer.byteLength(raw));
  for(const body of [data,raw,splitUtf8(padded)]) {
    const res=await hit(handler,route,body);
    assert.equal(res.statusCode,201);
    assert.equal(res.body.comment.text,data.text);
    assert.equal(res.body.comment.status,'pending');
  }
  assert.equal((await hit(handler,route,splitUtf8(padded+' '))).statusCode,400);
  assert.equal((await hit(handler,route,raw,{length:16385})).statusCode,413);
  assert.equal(calls.length,3);
  assert.ok(calls.every(c=>c.data.p_product==='nuts-mix'&&c.data.p_body===data.text));
});

test('blog creation remains a draft for a confirmed owner across equivalent JSON transports',async()=>{
  const article={title:'Тестова стаття',category:'Мед',image:'',description:'Опис',body:'Текст статті'};
  const writes=[];
  const handler=blog(env,async (url,opt)=>{
    if(new URL(url).pathname==='/auth/v1/user')return Response.json({id:owner,email_confirmed_at:'fixture'});
    assert.equal(opt.method,'POST');
    const row=JSON.parse(opt.body);
    writes.push(row);
    return Response.json([{id:owner,version:1,...row}]);
  });
  const route='/api/medar-blog?mode=admin', cookie='__Host-medar-session=fixture.bb.owner';
  const raw=JSON.stringify(article);
  for(const body of [article,raw,splitUtf8(raw)]) {
    const res=await hit(handler,route,body,{cookie});
    assert.equal(res.statusCode,201);
    assert.equal(res.body.article.title,article.title);
  }
  assert.equal(writes.length,3);
  for(const write of writes) {
    assert.deepEqual(write.draft,article);
    assert.equal(write.published,undefined);
  }
});
