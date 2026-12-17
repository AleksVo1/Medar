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
const fake = {name:'Олена Шевченко',phone:'+380501234567'};
const np = {...fake,delivery:{type:'branch',city:'Одеса',cityRef:'fixture-city',point:'Відділення 10'}};
const up = {...fake,delivery:{tariff:'standard',city:'Одеса',cityRef:'123',postcode:'65123',point:'Відділення 123'}};
const body = {requestId:'33333333-3333-4333-8333-333333333333',items:[item],carrier:'novaposhta',fulfillment:np};
const off = {available:false,mode:'off'};

function fixture(patch={}) {
  const calls = [], db = {ready_v2:true,order_v2:{created:true,status:'unpaid'},status:'unpaid'};
  const handler = handlerFactory({...env,...patch},async (url,options)=>{
    const action = url.split('/').pop().replace(/^medar_cod_/,'');
    calls.push({url,action,args:JSON.parse(options.body)});
    if (url !== env.SUPABASE_URL+'/rest/v1/rpc/medar_cod_'+action || !Object.hasOwn(db,action))
      throw new Error('unexpected outbound request');
    if (db[action] === undefined) return new Response('missing migration',{status:404});
    return Response.json(db[action]);
  });
  const hit = async (query,method='GET',payload,headers={})=>{
    const req = {url:'/api/medar-cod?'+query,method,body:payload,
      headers:{origin:site,'content-type':'application/json',...headers}};
    const res = {headers:{},setHeader(k,v){this.headers[k]=v;},end(raw){this.body=JSON.parse(raw);}};
    await handler(req,res);
    assert.equal(res.headers['Cache-Control'],'private, no-store');
    return res;
  };
  const start = (payload=body,headers)=>hit('action=start','POST',payload,headers);
  return {hit,start,calls,db};
}

test('COD is off until a trusted deployment, database and delivery options are ready',async()=>{
  for (const patch of [{MEDAR_COD_TEST_DISABLED:'true'},{VERCEL_ENV:'preview'},
      {MEDAR_COD_TEST_ORIGIN:'https://other.invalid'},{MEDAR_DB_SECRET_KEY:''}]) {
    const f = fixture(patch);
    assert.deepEqual((await f.hit('action=availability')).body,off);
    assert.equal((await f.start()).statusCode,503);
    assert.equal(f.calls.length,0);
  }
  const f = fixture();
  for (const ready of [false,undefined]) {
    f.db.ready_v2 = ready;
    assert.deepEqual((await f.hit('action=availability')).body,off);
  }
});

test('guest COD works without card configuration, credentials or an account',async()=>{
  const f = fixture({MEDAR_CHECKOUT_MODE:undefined,MEDAR_CHECKOUT_ORIGIN:undefined,
    SUPABASE_PUBLISHABLE_KEY:undefined,MEDAR_OWNER_IDS:undefined});
  assert.deepEqual((await f.hit('action=availability')).body,{available:true,mode:'sandbox'});
  const first = await f.start();
  assert.equal(first.statusCode,201);
  assert.deepEqual((await f.hit('action=status&id='+first.body.id)).body,{status:'unpaid',mode:'sandbox'});
  assert.equal((await f.hit('action=status&id=bad')).statusCode,404);
});

test('rejects cross-origin, ambiguous, invalid and oversized requests before RPC',async()=>{
  const f = fixture();
  assert.equal((await f.start(body,{origin:'https://other.invalid'})).statusCode,403);
  assert.equal((await f.start(body,{'content-type':'text/plain'})).statusCode,403);
  assert.equal((await f.start(body,{'content-length':'17000'})).statusCode,413);
  assert.equal((await f.hit('action=start')).statusCode,405);
  assert.equal((await f.hit('action=availability&action=start')).statusCode,400);
  assert.equal((await f.hit('action=webhook','POST',{})).statusCode,404);
  for (const value of ['{',Buffer.alloc(17000),{...body,carrier:'invalid'},{...body,address:'private'},{...body,fulfillment:null},{...body,fulfillment:{...np,name:'Олена'}},{...body,fulfillment:{...np,phone:'000'}},{...body,fulfillment:{...fake,delivery:{}}},{...body,promoCode:'SALE',expectedDiscountMinor:-1},
      {...body,amount:5},{...body,requestId:'not-a-uuid'},{...body,items:[]},{...body,items:[item,item]},
      {...body,items:[{...item,quantity:0}]},{...body,items:[{...item,quantity:100}]},
      {...body,items:[{...item,priceKop:1}]}]) assert.equal((await f.start(value)).statusCode,400);
  for (const variantIndex of [-1,1.5,100,NaN,'1'])
    assert.equal((await f.start({...body,items:[{...item,variantIndex}]})).statusCode,400);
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
  assert.match(f.calls[1].args.p_details_hash,/^[0-9a-f]{64}$/);
  assert.deepEqual(f.calls[1].args,{p_hash:hash,p_items:[item],p_carrier:'novaposhta',p_shared:false,p_promo:null,p_discount:0,p_details_hash:f.calls[1].args.p_details_hash});
  assert.ok(!JSON.stringify(f.calls).includes(fake.phone));
  f.db.order_v2.created = false;
  const replay = await f.start();
  assert.deepEqual(replay.body,first.body);
  assert.equal(replay.statusCode,200);
  assert.deepEqual((await f.hit('action=status&id='+first.body.id)).body,{status:'unpaid',mode:'sandbox'});
  assert.deepEqual(f.calls.map(x=>x.action),['ready_v2','order_v2','order_v2','status']);
  assert.deepEqual(f.calls[3].args,{p_hash:hash});
  const second = await f.start({...body,requestId:'44444444-4444-4444-8444-444444444444'});
  assert.notEqual(second.body.id,first.body.id);
  assert.notEqual(f.calls.at(-1).args.p_hash,hash);
});

test('database errors fail closed; a paid status can never be fabricated',async()=>{
  const f = fixture();
  for (const [error,code] of Object.entries({unsupported_carrier:422,unsupported_item:422,rate_limit:429,conflict:409})) {
    f.db.order_v2 = {error};
    assert.equal((await f.start({...body,carrier:'ukrposhta',fulfillment:up})).statusCode,code);
    assert.equal(f.calls.at(-1).args.p_carrier,'ukrposhta');
  }
  for (const value of [undefined,null,{created:true,status:'paid'}]) {
    f.db.order_v2 = value;
    assert.equal((await f.start()).statusCode,503);
  }
  const query = 'action=status&id='+'k'.repeat(43);
  f.db.status = 'paid';
  assert.equal((await f.hit(query)).statusCode,503);
  f.db.status = null;
  assert.equal((await f.hit(query)).statusCode,404);
});


test('guests can order pickup with multiple products and variants, canonically; no payment side effects',async()=>{
  const f = fixture();
  const variant = {...item,variantIndex:1,quantity:1};
  const another = {productId:'honey-acacia',variantIndex:2,quantity:3};
  const pickup = {...body,carrier:'pickup',fulfillment:{...fake,delivery:{}},items:[variant,item,another]};
  const response = await f.start(pickup);
  assert.equal(response.statusCode,201);
  assert.deepEqual(response.body,{id:response.body.id,status:'unpaid',mode:'sandbox'});
  assert.deepEqual(f.calls.map(x=>x.action),['order_v2']);
  assert.deepEqual(f.calls[0].args.p_items,[another,item,variant]);
  assert.equal(f.calls[0].args.p_carrier,'pickup');

  f.db.order_v2 = {created:false,status:'unpaid'};
  const replay = await f.start({...pickup,items:[another,item,variant]});
  assert.equal(replay.statusCode,200);
  assert.deepEqual(replay.body,response.body);
  assert.deepEqual(f.calls[0].args,f.calls[1].args);

  f.db.order_v2 = {error:'unsupported_carrier'};
  assert.equal((await f.start(pickup)).statusCode,422);
  f.db.order_v2 = {error:'unsupported_item'};
  assert.equal((await f.start({...pickup,items:[{...item,variantIndex:33}]})).statusCode,422);
});

test('catalog paths never downgrade to legacy checkout when migration or stock is missing',async()=>{
  const f=fixture();
  assert.deepEqual((await f.hit('action=catalog-availability')).body,off);
  f.db.order_v2=undefined;
  assert.equal((await f.hit('action=catalog-start','POST',body)).statusCode,503);
  f.db.catalog_ready_v2=true;
  f.db.order_v2={created:true,status:'unpaid'};
  assert.deepEqual((await f.hit('action=catalog-availability')).body,{available:true,mode:'sandbox'});
  for(const headers of [{origin:'https://elsewhere.invalid'},{'content-type':'text/plain'}])
    assert.equal((await f.hit('action=catalog-start','POST',body,headers)).statusCode,403);
  const shared=await f.hit('action=catalog-start','POST',body);
  assert.equal(shared.statusCode,201);
  const args=f.calls.at(-1).args;
  assert.deepEqual(args.p_items,body.items);
  assert.equal((await f.hit('action=status&id='+shared.body.id)).body.status,'unpaid');
  assert.equal(f.calls.at(-1).args.p_hash,args.p_hash);
  f.db.order_v2={created:false,status:'unpaid'};
  const replay=await f.hit('action=catalog-start','POST',body);
  assert.equal(replay.statusCode,200);
  assert.deepEqual(replay.body,shared.body);
  assert.notEqual((await f.start()).body.id,shared.body.id);
  for(const [error,code] of Object.entries({insufficient_stock:409,unsupported_item:422,unsupported_carrier:422,conflict:409,rate_limit:429,unavailable:503})){
    f.db.order_v2={error};
    assert.equal((await f.hit('action=catalog-start','POST',body)).statusCode,code);
  }
  for (const patch of [{MEDAR_COD_TEST_DISABLED:'true'},{MEDAR_CHECKOUT_MODE:'live'},{MEDAR_CHECKOUT_MODE:'off'}]) {
    const disabled=fixture(patch);
    assert.deepEqual((await disabled.hit('action=catalog-availability')).body,off);
    assert.equal((await disabled.hit('action=catalog-start','POST',body)).statusCode,503);
    assert.equal(disabled.calls.length,0);
  }
});
