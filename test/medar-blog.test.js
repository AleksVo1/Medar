'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {handlerFactory}=require('../api/medar-blog');
const view=require('../server/medar-blog-view');
const owner='11111111-1111-4111-8111-111111111111';
const seller='22222222-2222-4222-8222-222222222222';
const id='33333333-3333-4333-8333-333333333333';
const env={SUPABASE_URL:'https://fixture.supabase.co',SUPABASE_PUBLISHABLE_KEY:'sb_publishable_fixture',
  MEDAR_DB_SECRET_KEY:'sb_secret_fixture',MEDAR_OWNER_IDS:owner,VERCEL_ENV:'production'};
const payload={title:'Заголовок',category:'Мед',image:'/assets/logo_medar.png',description:'Опис',body:'## Розділ\n\nТекст'};
const first={id,slug:'stattya-fixture',version:1,draft:payload,published:null,updated_at:'2026-12-17T10:00:00Z',published_at:null};
const publicRow={slug:first.slug,published:payload,published_at:'2026-12-17T10:00:00Z',published_updated_at:'2026-12-17T10:01:00Z'};
const origin='https://medarstore.vercel.app';
const ownerCookie='__Host-medar-session=aa.bb.owner';
function fixture(config=env){
  const calls=[];
  const h=handlerFactory(config,async (raw,opt)=>{
    const url=new URL(raw);calls.push({url,opt});
    if(url.pathname.endsWith('/user'))return Response.json({id:opt.headers.Authorization.endsWith('.seller')?seller:owner,email_confirmed_at:'2026-12-17'});
    const q=url.searchParams;
    if(opt.method==='POST')return Response.json([{...first,...JSON.parse(opt.body)}]);
    if(opt.method==='PATCH')return Response.json([{...first,...JSON.parse(opt.body)}]);
    if(q.get('slug')==='eq.not-found')return Response.json([]);
    return Response.json([q.get('published')==='not.is.null'?publicRow:first]);
  });
  async function hit(q,method='GET',body,cookie,requestOrigin=origin) {
    const res={headers:{},setHeader(k,v){this.headers[k]=v},end(raw){this.body=raw;}};
    await h({url:'/api/medar-blog?'+q,headers:{cookie,origin:requestOrigin,'content-type':'application/json'},method,body},res);
    return res;
  }
  return {calls,hit};
}
test('read-only public routes include published articles and metadata, never query draft columns',async()=>{
  const {calls,hit}=fixture();
  const list=await hit('view=list');
  assert.equal(list.statusCode,200);
  assert.match(list.body,/href="\/blog\/articles\/stattya-fixture\//);
  const detail=await hit('view=article&slug=stattya-fixture');
  assert.match(detail.body,/<h1 class="display-title">Заголовок<\/h1>/);
  assert.match(detail.body,/rel="canonical" href="https:\/\/medarstore.vercel.app\/blog\/articles\/stattya-fixture\//);
  assert.match((await hit('view=sitemap')).body,/stattya-fixture/);
  assert.ok(calls.every(({url})=>url.searchParams.get('published')==='not.is.null'&&!url.searchParams.get('select').includes('draft')));
  assert.equal((await hit('view=article&slug=not-found')).statusCode,404);
  assert.equal((await hit('view=list','POST',payload)).statusCode,405);
});
test('offline fallback serves the four existing pages without exposing unknown articles',async()=>{
  const {hit}=fixture({...env,MEDAR_DB_SECRET_KEY:''});
  const list=await hit('view=list');
  assert.equal(list.statusCode,200);
  for(const slug of ['chomu-med-krystalizuietsia','smak-i-kolir-medu','ivan-chai-na-hembi','stezhky-v-karpatakh']){
    assert.equal((await hit('view=article&slug='+slug)).statusCode,200);
    assert.match(list.body,new RegExp(slug));
  }
  assert.equal((await hit('view=article&slug=not-found')).statusCode,503);
});
test('server owner authorization and same-origin gate run before article writes',async()=>{
  const {calls,hit}=fixture();
  assert.equal((await hit('mode=admin','POST',payload,undefined)).statusCode,401);
  assert.equal((await hit('mode=admin','POST',payload,'__Host-medar-session=aa.bb.seller')).statusCode,401);
  assert.equal((await hit('mode=admin','POST',payload,ownerCookie,'https://example.org')).statusCode,403);
  assert.ok(calls.every(c=>c.url.pathname.endsWith('/user')));
});
test('draft create/save are separate from publication; stale revision cannot write',async()=>{
  const {calls,hit}=fixture();
  assert.equal((await hit('mode=admin','POST',payload,ownerCookie)).statusCode,201);
  assert.equal(JSON.parse(calls.at(-1).opt.body).published,undefined);
  const route='mode=admin&id='+id;
  assert.equal((await hit(route,'PATCH',{...payload,action:'save',version:1},ownerCookie)).statusCode,200);
  assert.equal(JSON.parse(calls.at(-1).opt.body).published,undefined);
  assert.equal((await hit(route,'PATCH',{action:'publish',version:2},ownerCookie)).statusCode,409);
  assert.equal(calls.at(-1).opt.method,'GET');
  assert.equal((await hit(route,'PATCH',{action:'publish',version:1},ownerCookie)).statusCode,200);
  assert.deepEqual(JSON.parse(calls.at(-1).opt.body).published,payload);
  assert.equal(calls.at(-1).url.searchParams.get('version'),'eq.1');
});
test('preview URLs and generated HTML treat editor content as text',()=>{
  assert.equal(view.safeUrl('http://example.test/foo.png',true),'');
  assert.equal(view.safeUrl('//example.test/foo.png',true),'');
  const variant={...publicRow,published:{...payload,title:'<приклад>',body:'<новий текст>\n\n**Жирний**'}};
  const html=view.detail(variant);
  assert.match(html,/&lt;приклад&gt;/);
  assert.match(html,/&lt;новий текст&gt;/);
  assert.match(html,/<strong>Жирний<\/strong>/);
});
