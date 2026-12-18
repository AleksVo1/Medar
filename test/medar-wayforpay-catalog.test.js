'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {createHmac}=require('node:crypto');
const vaultRow=require('./fixtures/wayforpay-vault.cjs');
const {handlerFactory}=require('../api/medar-checkout');
const site='https://medarstore.vercel.app', db='https://fixture.supabase.co';
const reference='MD'+'a'.repeat(32), link='https://secure.wayforpay.com/pay/invoice?acc=test_merch_n1&id=12345678&sign='+'d'.repeat(32);
const basket={requestId:'11111111-2222-4333-8444-555555555555',carrier:'ukrposhta',fulfillment:{name:'Марія Коваль',phone:'0501234567',delivery:{city:'Одеса',cityRef:'123',tariff:'standard',point:'Відділення',postcode:'65123'}},items:[
  {productId:'nuts-mix',variantIndex:1,quantity:2},{productId:'wax-candle',variantIndex:0,quantity:1}]};
const offlineSecret='offline-fixture-only';
function fixture(env={},remaining=420,missingWindow=false) {
  let deadline;
  let mode='sandbox',paid=false,stored=null,url='',orderStatus='InProcessing';
  const calls=[];
  const {mockVaultKey=offlineSecret,...overrides}=env;
  const config={VERCEL_ENV:'production',SUPABASE_URL:db,MEDAR_DB_SECRET_KEY:'sb_secret_fixture',...overrides};
  const handler=handlerFactory(config,async(target,opts)=>{
    const u=new URL(target), raw=opts.body?JSON.parse(opts.body):null; calls.push({target,raw});
    if(u.pathname==='/rest/v1/medar_payment_credentials'){
      assert.equal(u.searchParams.get('provider'),'eq.wayforpay');
      return Response.json([vaultRow(config,mockVaultKey)]);
    }
    if(u.pathname==='/rest/v1/medar_payment_settings')return Response.json([{mode,revision:1}]);
    if(u.pathname.endsWith('ready_v2')||u.pathname.endsWith('catalog_ready_v1'))return Response.json(true);
    if(u.pathname.endsWith('legacy_reserve_v3')||u.pathname.endsWith('catalog_reserve_v1')||u.pathname.endsWith('catalog_reserve_v2')||u.pathname.endsWith('catalog_reserve_v3')) {
      if(stored)return Response.json({url});
      deadline=/catalog_reserve_v[23]$/.test(u.pathname)?new Date(Date.now()+remaining*1000).toISOString():null;
      stored=raw; return Response.json({reference,amountKop:76500,...(/catalog_reserve_v[23]$/.test(u.pathname)?{deadline:deadline}:{}),lines:[
        {name:'Мед з горіхами',quantity:2,priceKop:29500},{name:'Свічка',quantity:1,priceKop:13000},
        {name:'Укрпошта',quantity:1,priceKop:4500}]});
    }
    if(u.pathname.endsWith('receipt_window_v1'))return missingWindow ? Response.json({code:'PGRST202'},{status:404}):Response.json(stored && raw.p_hash===stored.p_hash ? deadline : null);
    if(u.pathname.endsWith('probe'))return Response.json(stored && (raw.p_hash===stored.p_hash||raw.p_reference===reference)?
      {reference,status:paid?'paid':'pending',amountKop:76500,check:true}:null);
    if(u.pathname.endsWith('move')||u.pathname.endsWith('move_v2')){if(raw.p_state==='paid')paid=true; return Response.json(raw.p_state);}
    if(target==='https://api.wayforpay.com/api' && raw.transactionType==='CREATE_INVOICE') {
      url=link; return Response.json({reasonCode:1100,invoiceUrl:link});
    }
    if(target==='https://api.wayforpay.com/api' && raw.transactionType==='CHECK_STATUS'){
      const res={merchantAccount:'test_merch_n1',orderReference:reference,amount:'765.00',currency:'UAH',
        authCode:'123',cardPan:'42****4242',transactionStatus:orderStatus,reasonCode:1100,paymentSystem:'card'};
      const text=[res.merchantAccount,reference,res.amount,'UAH','123','42****4242',orderStatus,1100].join(';');
      return Response.json({...res,merchantSignature:createHmac('md5',offlineSecret).update(text).digest('hex')});
    }
    throw Error('unexpected call');
  },Date.now,value=>value===offlineSecret);
  const call=async(q,body)=>{
    const res={setHeader(){},end(raw){this.body=JSON.parse(raw);}};
    await handler({url:'/api/medar-checkout?'+q,method:body?'POST':'GET',body,headers:{origin:site,'content-type':'application/json'}},res);
    return res;
  };
  return {call,calls,disable:()=>{mode='off';},markApproved:()=>{orderStatus='Approved';}};
}
test('guest mixed-cart creates and independently checks only the fixed WayForPay sandbox invoice',async()=>{
  const f=fixture();
  assert.equal((await f.call('action=availability')).body.available,true);
  const result=await f.call('action=start',basket);
  assert.equal(result.statusCode,201);
  assert.equal(result.body.url,link);
  const create=f.calls.find(c=>c.raw?.transactionType==='CREATE_INVOICE').raw;
  assert.equal(create.merchantAccount,'test_merch_n1');
  assert.equal(create.amount,765);
  assert.equal(create.paymentSystems,'card');
  assert.match(create.serviceUrl,/\?action=webhook&k=[A-Za-z0-9_-]{43}$/);
  assert.equal((await f.call('action=start',basket)).body.url,link);
  assert.equal(f.calls.filter(c=>c.raw?.transactionType==='CREATE_INVOICE').length,1);
  f.markApproved();
  f.disable();
  assert.equal((await f.call('action=availability')).body.available,false);
  assert.equal((await f.call('action=start',basket)).statusCode,503);
  assert.equal((await f.call('action=status&id='+result.body.id)).body.status,'paid');
});

test('shared basket rejects missing contact, binds a valid delivery without PII in gateway or DB requests',async()=>{
  const f=fixture();
  assert.equal((await f.call('action=catalog-availability')).body.available,true);
  const data={...basket,carrier:'pickup',items:[{productId:'new-import-id',quantity:1,variantIndex:0}],
    fulfillment:{name:'Тестове Ім’я',phone:'0502345678',delivery:{}}};
  for(const body of [{...data,fulfillment:undefined},{...data,cardNumber:'ignored'},{...data,carrier:'ukrposhta'},
    {...data,promoCode:'BAD',expectedDiscountMinor:-1}])
    assert.equal((await f.call('action=catalog-start',body)).statusCode,400);
  assert.equal(f.calls.filter(c=>c.target.includes('reserve')).length,0);
  const result=await f.call('action=catalog-start',data);
  assert.equal(result.statusCode,201); assert.equal(result.body.url,link);
  const reserve=f.calls.find(c=>c.target.endsWith('/medar_card_catalog_reserve_v1'));
  assert.equal(reserve.raw.p_items[0].productId,'new-import-id');
  assert.match(reserve.raw.p_details_hash,/^[0-9a-f]{64}$/);
  assert.equal(reserve.raw.p_code,''); assert.equal(reserve.raw.p_expected_discount,0);
  assert.doesNotMatch(JSON.stringify(f.calls),/0502345678|Тестове|Ім’я/);
  assert.equal(f.calls.find(c=>c.raw?.transactionType==='CREATE_INVOICE').raw.merchantAccount,'test_merch_n1');
  assert.equal((await f.call('action=catalog-start',data)).statusCode,200);
  assert.equal(f.calls.filter(c=>c.raw?.transactionType==='CREATE_INVOICE').length,1);
  f.disable();
  assert.equal((await f.call('action=catalog-availability')).body.available,false);
});

test('retired callback returns 404 with no request or lookup',async()=>{
  const f=fixture();
  assert.equal((await f.call('action=hutko_hook&k='+'a'.repeat(43),{})).statusCode,404);
  assert.equal(f.calls.length,0);
});

test('missing WayForPay credential disables both checkout routes before reservations or gateway contact',async()=>{
  const f=fixture({mockVaultKey:null,MEDAR_HUTKO_TEST_SECRET:offlineSecret,MEDAR_SANDBOX_GATEWAY:'hutko'});
  for(const prefix of ['', 'catalog-']) {
    assert.deepEqual((await f.call('action='+prefix+'availability')).body,{available:false,mode:'off'});
    assert.equal((await f.call('action='+prefix+'start',basket)).statusCode,503);
  }
  assert.equal(f.calls.filter(c=>c.target.includes('reserve')||c.target.startsWith('https://api.wayforpay.com/')).length,0);
});

test('CRM catalog sends WayForPay only the remaining server window; expired attempts never request an invoice',async()=>{
  const payload={...basket,items:[{productId:'shared-1',variantIndex:0,quantity:1}]};
  const f=fixture({MEDAR_CRM_PICKUP_ENABLED:'true'},420);
  assert.equal((await f.call('action=catalog-start',payload)).statusCode,201);
  const lifetime=f.calls.find(c=>c.raw?.transactionType==='CREATE_INVOICE').raw.orderTimeout;
  assert.ok(lifetime>=418&&lifetime<=420);
  assert.ok(f.calls.some(c=>c.target.endsWith('/medar_card_move_v2')));
  assert.equal((await f.call('action=catalog-start',payload)).statusCode,200);
  assert.equal(f.calls.filter(c=>c.raw?.transactionType==='CREATE_INVOICE').length,1);
  const stale=fixture({MEDAR_CRM_PICKUP_ENABLED:'true'},-1);
  assert.equal((await stale.call('action=catalog-start',payload)).statusCode,409);
  assert.equal(stale.calls.filter(c=>c.target.startsWith('https://api.wayforpay.com/')).length,0);
});

test('timed receipt: first response, replay and pending status share one original DB expiry; no extras for terminal or legacy',async()=>{
  const payload={...basket,items:[{productId:'shared-1',variantIndex:0,quantity:1}]};
  const f=fixture({MEDAR_CRM_PICKUP_ENABLED:'true'});
  const created=(await f.call('action=catalog-start',payload)).body;
  assert.ok(Date.parse(created.deadline)>Date.parse(created.serverNow));
  const resumed=(await f.call('action=catalog-start',payload)).body;
  const pending=(await f.call('action=status&id='+created.id)).body;
  assert.equal(resumed.deadline,created.deadline);assert.equal(pending.deadline,created.deadline);
  assert.deepEqual(Object.keys(pending).sort(),['deadline','mode','serverNow','status']);
  assert.equal((await f.call('action=status&id='+'x'.repeat(43))).statusCode,404);
  assert.equal(f.calls.filter(c=>c.raw?.transactionType==='CREATE_INVOICE').length,1);
  f.markApproved();assert.deepEqual((await f.call('action=status&id='+created.id)).body,{status:'paid',mode:'sandbox'});
  const legacy=fixture({MEDAR_CRM_PICKUP_ENABLED:'false'});
  const old=(await legacy.call('action=catalog-start',payload)).body;assert.equal(old.deadline,undefined);
  assert.equal((await legacy.call('action=status&id='+old.id)).body.deadline,undefined);
});
test('029 without optional recovery RPC still gives first hold and preserves subsequent payment status and retry',async()=>{
  const payload={...basket,items:[{productId:'shared-1',variantIndex:0,quantity:1}]};
  const f=fixture({MEDAR_CRM_PICKUP_ENABLED:'true'},120,true);
  const created=(await f.call('action=catalog-start',payload)).body;assert.ok(created.deadline);
  assert.deepEqual((await f.call('action=status&id='+created.id)).body,{status:'pending',mode:'sandbox'});
  assert.equal((await f.call('action=catalog-start',payload)).statusCode,200);
  assert.equal(f.calls.filter(c=>c.raw?.transactionType==='CREATE_INVOICE').length,1);
});


test('draft-backed hosted checkout requires its own capability and uses the remaining original window',async()=>{
  const f=fixture({MEDAR_CRM_PICKUP_ENABLED:'true',MEDAR_CRM_DRAFTS_ENABLED:'true'},120);
  const payload={...basket,items:[{productId:'shared-1',variantIndex:0,quantity:1}]};
  assert.equal((await f.call('action=catalog-start',payload)).statusCode,409);
  assert.equal(f.calls.filter(c=>c.target.startsWith('https://api.wayforpay.com/')).length,0);
  assert.equal((await f.call('action=catalog-start',{...payload,draftId:'q'.repeat(43)})).statusCode,201);
  const reserve=f.calls.find(c=>c.target.endsWith('catalog_reserve_v3'));
  assert.match(reserve.raw.p_draft_hash,/^[a-f0-9]{64}$/);
  const ttl=f.calls.find(c=>c.raw?.transactionType==='CREATE_INVOICE').raw.orderTimeout;
  assert.ok(ttl>=118&&ttl<=120);
});
