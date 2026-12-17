'use strict';
const {test} = require('node:test');
const assert = require('node:assert/strict');
const {handlerFactory} = require('../api/medar-cod');

const owner = '11111111-1111-4111-8111-111111111111';
const seller = '22222222-2222-4222-8222-222222222222';
const site = 'https://medarstore.vercel.app';
const env = {
  SUPABASE_URL:'https://fixture.supabase.co',SUPABASE_PUBLISHABLE_KEY:'sb_publishable_fixture',
  MEDAR_DB_SECRET_KEY:'sb_secret_fixture',MEDAR_OWNER_IDS:owner,MEDAR_SELLER_IDS:seller,
  VERCEL_ENV:'production',MEDAR_CHECKOUT_ORIGIN:site,MEDAR_CHECKOUT_MODE:'sandbox'
};
const item = {productId:'nuts-mix',variantIndex:0,quantity:2};
const body = {requestId:'33333333-3333-4333-8333-333333333333',items:[item],carrier:'novaposhta'};
const off = {available:false,mode:'off'};

function fixture(patch={}) {
  const calls = [], db = {ready:true,create:{created:true,status:'unpaid'},status:'unpaid'};
  const handler = handlerFactory({...env,...patch},async (url,options)=>{
    if (url === env.SUPABASE_URL+'/auth/v1/user') return Response.json({
      id:options.headers.Authorization.endsWith('.owner') ? owner : seller,email_confirmed_at:'2026-12-17'
    });
    const action = url.split('/').pop().replace(/^medar_cod_/,'');
    calls.push({url,action,args:JSON.parse(options.body)});
    if (url !== env.SUPABASE_URL+'/rest/v1/rpc/medar_cod_'+action || !Object.hasOwn(db,action))
      throw new Error('unexpected outbound request');
    if (db[action] === undefined) return new Response('missing migration',{status:404});
    return Response.json(db[action]);
  });
  const hit = async (query,method='GET',payload,headers={})=>{
    const req = {url:'/api/medar-cod?'+query,method,body:payload,
      headers:{origin:site,'content-type':'application/json',cookie:'__Host-medar-session=fixture.session.owner',...headers}};
    const res = {headers:{},setHeader(k,v){this.headers[k]=v;},end(raw){this.body=JSON.parse(raw);}};
    await handler(req,res);
    assert.equal(res.headers['Cache-Control'],'private, no-store');
    return res;
  };
  const start = (payload=body,headers)=>hit('action=start','POST',payload,headers);
  return {hit,start,calls,db};
}

test('COD is off until the sandbox, configured origin, database and delivery options are ready',async()=>{
  for (const patch of [{MEDAR_CHECKOUT_MODE:'live'},{MEDAR_CHECKOUT_MODE:undefined},
      {MEDAR_CHECKOUT_ORIGIN:'https://other.invalid'},{MEDAR_DB_SECRET_KEY:''}]) {
    const f = fixture(patch);
    assert.deepEqual((await f.hit('action=availability')).body,off);
    assert.equal((await f.start()).statusCode,503);
    assert.equal(f.calls.length,0);
  }
  const f = fixture();
  for (const ready of [false,undefined]) {
    f.db.ready = ready;
    assert.deepEqual((await f.hit('action=availability')).body,off);
  }
});

test('anonymous, seller and overlapping roles cannot create or read a COD receipt',async()=>{
  const f = fixture();
  for (const cookie of ['', '__Host-medar-session=fixture.session.seller']) {
    assert.deepEqual((await f.hit('action=availability','GET',undefined,{cookie})).body,off);
    assert.equal((await f.start(body,{cookie})).statusCode,403);
    assert.equal((await f.hit('action=status&id='+'x'.repeat(43),'GET',undefined,{cookie})).statusCode,403);
  }
  assert.equal((await fixture({MEDAR_SELLER_IDS:owner}).start()).statusCode,403);
  assert.equal(f.calls.length,0);
});

test('rejects cross-origin, ambiguous, invalid and oversized requests before RPC',async()=>{
  const f = fixture();
  assert.equal((await f.start(body,{origin:'https://other.invalid'})).statusCode,403);
  assert.equal((await f.start(body,{'content-type':'text/plain'})).statusCode,403);
  assert.equal((await f.start(body,{'content-length':'17000'})).statusCode,413);
  assert.equal((await f.hit('action=start')).statusCode,405);
  assert.equal((await f.hit('action=availability&action=start')).statusCode,400);
  assert.equal((await f.hit('action=webhook','POST',{})).statusCode,404);
  for (const value of ['{',Buffer.alloc(17000),{...body,carrier:'pickup'},{...body,address:'private'},
      {...body,amount:5},{...body,requestId:'not-a-uuid'},{...body,items:[]},{...body,items:[item,item]},
      {...body,items:[{...item,quantity:0}]},{...body,items:[{...item,quantity:100}]},
      {...body,items:[{...item,priceKop:1}]}]) assert.equal((await f.start(value)).statusCode,400);
  assert.equal((await f.start({...body,items:[{...item,variantIndex:1}]})).statusCode,422);
  assert.equal(f.calls.length,0);
});

test('a valid order only calls the COD database RPC, without a gateway or a customer identity',async()=>{
  const f = fixture();
  assert.deepEqual((await f.hit('action=availability')).body,{available:true,mode:'sandbox'});
  const first = await f.start(Buffer.from(JSON.stringify(body)));
  assert.equal(first.statusCode,201);
  assert.match(first.body.id,/^[a-zA-Z0-9_-]{43}$/);
  assert.deepEqual(first.body,{id:first.body.id,status:'unpaid',mode:'sandbox'});
  const hash = f.calls[1].args.p_hash;
  assert.match(hash,/^[a-f0-9]{64}$/);
  assert.deepEqual(f.calls[1].args,{p_hash:hash,p_items:[item],p_carrier:'novaposhta'});
  f.db.create.created = false;
  const replay = await f.start();
  assert.deepEqual(replay.body,first.body);
  assert.equal(replay.statusCode,200);
  assert.deepEqual((await f.hit('action=status&id='+first.body.id)).body,{status:'unpaid',mode:'sandbox'});
  assert.deepEqual(f.calls.map(x=>x.action),['ready','create','create','status']);
  assert.deepEqual(f.calls[3].args,{p_hash:hash});
  const other = fixture({MEDAR_OWNER_IDS:seller,MEDAR_SELLER_IDS:''});
  await other.hit('action=status&id='+first.body.id,'GET',undefined,{cookie:'__Host-medar-session=fixture.session.seller'});
  assert.notEqual(other.calls[0].args.p_hash,hash);
});

test('database errors fail closed; a paid status can never be fabricated',async()=>{
  const f = fixture();
  for (const [error,code] of Object.entries({unsupported_carrier:422,unsupported_item:422,rate_limit:429,conflict:409})) {
    f.db.create = {error};
    assert.equal((await f.start({...body,carrier:'ukrposhta'})).statusCode,code);
    assert.equal(f.calls.at(-1).args.p_carrier,'ukrposhta');
  }
  for (const value of [undefined,null,{created:true,status:'paid'}]) {
    f.db.create = value;
    assert.equal((await f.start()).statusCode,503);
  }
  const query = 'action=status&id='+'k'.repeat(43);
  f.db.status = 'paid';
  assert.equal((await f.hit(query)).statusCode,503);
  f.db.status = null;
  assert.equal((await f.hit(query)).statusCode,404);
});
