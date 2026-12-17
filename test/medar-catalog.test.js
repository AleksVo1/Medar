'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {handlerFactory}=require('../api/medar-catalog');
const owner='11111111-1111-4111-8111-111111111111';
const seller='22222222-2222-4222-8222-222222222222';
const comment='33333333-3333-4333-8333-333333333333';
const base={SUPABASE_URL:'https://fixture.supabase.co',SUPABASE_PUBLISHABLE_KEY:'sb_publishable_test',MEDAR_DB_SECRET_KEY:'sb_secret_test',MEDAR_OWNER_IDS:owner,MEDAR_SELLER_IDS:seller,VERCEL_ENV:'production'};
const row={id:comment,product_id:'nuts-mix',display_name:null,body:'Відгук',status:'pending',created_at:'2026-12-17T08:00Z',moderated_by:owner};
function fixture(env=base) {
  const calls=[];
  const handler=handlerFactory(env,async (raw,opt)=>{
    const url=new URL(raw);const query=url.searchParams;
    calls.push({url,opt});
    if(url.pathname==='/auth/v1/user') return Response.json({id:opt.headers.Authorization.endsWith('.seller')?seller:owner,email_confirmed_at:'2026-12-17'});
    assert.equal(opt.headers.apikey,base.MEDAR_DB_SECRET_KEY);
    if(url.pathname.endsWith('/medar_products')) return Response.json(query.get('id')==='eq.missing'?[]:[{id:'nuts-mix',price_kop:48000}]);
    if(url.pathname.endsWith('/medar_submit_review')) {
      const args=JSON.parse(opt.body); assert.match(args.p_actor,/^[a-f0-9]{64}$/);
      assert.equal(args.p_name,'Тест');
      return args.p_body==='limited'?Response.json({}, {status:429}):Response.json([{...row,display_name:args.p_name,rating:args.p_rating,city:args.p_city}]);
    }
    if(opt.method==='PATCH') return Response.json([{...row,status:JSON.parse(opt.body).status}]);
    return Response.json([{...row,status:query.get('status').slice(3)}]);
  });
  const hit=async (path,method='GET',body,headers={})=>{
    const req={url:'/api/medar-catalog?'+path,method,body,headers:{origin:'https://medarstore.vercel.app','content-type':'application/json',...headers}};
    const response={headers:{},setHeader(k,v){this.headers[k]=v},end(body){this.body=JSON.parse(body)}};
    await handler(req,response); return response;
  };
  return {hit,calls};
}
test('catalog uses only published products and lists without stock or costs',async()=>{
  const {hit,calls}=fixture();
  const response=await hit('action=products');
  assert.equal(response.statusCode,200);
  assert.equal(calls[0].url.searchParams.get('published'),'eq.true');
  assert.equal(calls[0].url.searchParams.get('select'),'id,sku,name,description,price_kop');
});
test('guest sees only approved comments and no moderation identity',async()=>{
  const {hit,calls}=fixture();
  const response=await hit('action=comments&product=nuts-mix');
  assert.equal(calls[1].url.searchParams.get('status'),'eq.approved');
  assert.equal(response.body.comments[0].status,'approved');
  assert.equal('moderated_by' in response.body.comments[0],false);
  assert.equal((await hit('action=comments&product=missing')).statusCode,404);
});
test('guest submission stores pending; browser cannot supply own status',async()=>{
  const {hit,calls}=fixture();
  const response=await hit('action=comments&product=nuts-mix','POST',{text:'Відгук',displayName:'Тест',rating:4,city:'одеса',status:'approved'});
  assert.equal(response.statusCode,201);
  assert.equal(response.body.comment.status,'pending');
  assert.equal(response.body.comment.rating,4);
  assert.equal(response.body.comment.city,'Одеса');
  assert.equal('status' in JSON.parse(calls[0].opt.body),false);
});
test('validates size and origin before contacting DB; propagates limit',async()=>{
  const {hit,calls}=fixture();
  const route='action=comments&product=nuts-mix';
  assert.equal((await hit(route,'POST',{text:'  '})).statusCode,400);
  assert.equal((await hit(route,'POST',{text:'Hello',displayName:'a'.repeat(81)})).statusCode,400);
  assert.equal((await hit(route,'POST',{text:'Hello'},{origin:'https://example.org'})).statusCode,403);
  assert.equal(calls.length,0);
  assert.equal((await hit(route,'POST',{text:'limited',displayName:'Тест',rating:5})).statusCode,429);
});
test('owner session required for moderation; seller denied',async()=>{
  const {hit,calls}=fixture(); const route='action=moderation&status=pending';
  assert.equal((await hit(route)).statusCode,401);
  assert.equal((await hit(route,'GET',undefined,{cookie:'__Host-medar-session=aa.bb.seller'})).statusCode,401);
  assert.equal(calls.length,1);
  assert.equal((await hit(route,'GET',undefined,{cookie:'__Host-medar-session=aa.bb.owner'})).statusCode,200);
});
test('owner update uses a compare-and-set status and records moderator',async()=>{
  const {hit,calls}=fixture();
  assert.equal((await hit('action=moderation&comment='+comment,'PATCH',{status:'approved'},{cookie:'__Host-medar-session=aa.bb.owner'})).statusCode,200);
  assert.equal(calls[1].url.searchParams.get('status'),'in.(pending,hidden)');
  assert.equal(JSON.parse(calls[1].opt.body).moderated_by,owner);
});
test('unconfigured DB fails closed',async()=>{
  const {hit,calls}=fixture({...base,MEDAR_DB_SECRET_KEY:''});
  assert.equal((await hit('action=products')).statusCode,503);
  assert.equal(calls.length,0);
});
test('filters automated forms and oversized bodies before reaching the database',async()=>{
  const {hit,calls}=fixture();
  const route='action=comments&product=nuts-mix';
  assert.equal((await hit(route,'POST',{text:'Мед',contactWebsite:'example.com'})).statusCode,400);
  assert.equal((await hit(route,'POST',{text:'Мед',contactWebsite:null})).statusCode,400);
  assert.equal((await hit(route,'POST',{text:'Мед'},{'content-length':'17000'})).statusCode,413);
  assert.equal(calls.length,0);
  assert.equal((await hit(route,'POST',{text:'Мед',displayName:'Тест',rating:5,contactWebsite:''})).statusCode,201);
});
test('global burst limit sends a short bounded retry time',async()=>{
  const handler=handlerFactory(base,async()=>Response.json({message:'comment burst'},{status:429}));
  const res={headers:{},setHeader(k,v){this.headers[k]=v},end(){}};
  await handler({url:'/api/medar-catalog?action=comments&product=nuts-mix',method:'POST',
    headers:{origin:'https://medarstore.vercel.app','content-type':'application/json'},body:{text:'Мед',displayName:'Тест',rating:5}},res);
  assert.equal(res.statusCode,429);
  assert.ok(Number(res.headers['Retry-After'])>=1 && Number(res.headers['Retry-After'])<=60);
});

test('new review requires a nonblank name and a whole rating from 1 to 5; city must be in the Ukrainian directory',async()=>{
  const {hit,calls}=fixture();
  const route='action=comments&product=nuts-mix';
  for(const patch of [{displayName:' '},{rating:0},{rating:6},{rating:4.5},{rating:'4'},{city:'Paris'},{city:7}]) {
    assert.equal((await hit(route,'POST',{displayName:'Тест',rating:4,text:'Добре',...patch})).statusCode,400);
  }
  assert.equal(calls.length,0);
  assert.equal((await hit(route,'POST',{displayName:'Тест',rating:1,text:'Добре',city:''})).body.comment.city,null);
});

test('deployment before migration keeps older reviews readable without inventing review fields',async()=>{
  let requests=0;
  const handler=handlerFactory(base,async raw=>{
    const url=new URL(raw);
    if (url.pathname.endsWith('/medar_products')) return Response.json([{id:'nuts-mix'}]);
    requests++;
    return url.searchParams.get('select').includes('rating')
      ?Response.json({code:'42703'},{status:400}):Response.json([{...row,status:'approved'}]);
  });
  const res={setHeader(){},end(raw){this.body=JSON.parse(raw);}};
  await handler({url:'/api/medar-catalog?action=comments&product=nuts-mix',method:'GET',headers:{}},res);
  assert.equal(requests,2);
  assert.equal(res.statusCode,200);
  assert.equal(res.body.reviewDetails,false);
  assert.equal(res.body.comments[0].rating,null);
  assert.equal(res.body.comments[0].city,null);
});
