'use strict';
const {test} = require('node:test');
const assert = require('node:assert/strict');
const {createHmac} = require('node:crypto');
const {handlerFactory} = require('../api/medar-checkout');
const vaultRow = require('./fixtures/wayforpay-vault.cjs');
const {validInvoiceUrl} = require('../server/medar-wayforpay');

// All requests terminate in this process. The secret below is synthetic,
// not a credential for the documented test merchant.
const site = 'https://medarstore.vercel.app';
const env = {
  SUPABASE_URL:'https://fixture.supabase.co',SUPABASE_PUBLISHABLE_KEY:'sb_publishable_fixture',
  MEDAR_DB_SECRET_KEY:'sb_secret_fixture',
  VERCEL_ENV:'production',MEDAR_CHECKOUT_ORIGIN:site,MEDAR_CHECKOUT_MODE:'sandbox',
  MEDAR_WFP_TEST_SECRET:'synthetic-offline-key'
};
const requestId = '33333333-3333-4333-8333-333333333333';
const item = {productId:'nuts-mix',variantIndex:0,quantity:2}, body = {requestId,items:[item],carrier:'pickup',fulfillment:{name:'Марія Коваль',phone:'0501234567',delivery:{}}};
const ref = 'MD'+'a'.repeat(32), now = 1800000000;
const invoice = 'https://secure.wayforpay.com/invoice/itest01234567';
const sign = input => createHmac('md5',env.MEDAR_WFP_TEST_SECRET).update(input).digest('hex');
function signed(changes={}) {
  const row = {merchantAccount:'test_merch_n1',orderReference:ref,amount:'960.00',currency:'UAH',
    authCode:'123',cardPan:'42****4242',transactionStatus:'Approved',reasonCode:1100,paymentSystem:'card',...changes};
  row.merchantSignature = sign(['merchantAccount','orderReference','amount','currency','authCode',
                               'cardPan','transactionStatus','reasonCode'].map(k=>row[k]).join(';'));
  return row;
}

function fixture(patch={}, verifyFixture=value=>value===env.MEDAR_WFP_TEST_SECRET) {
  const calls = [], moves = [];
  const db = {
    ready_v2:true,
    legacy_reserve_v3:{reference:ref,amountKop:96000,lines:[{name:'Горіхи в меді акації',quantity:2,priceKop:48000}]},
    probe:{reference:ref,status:'pending',amountKop:96000,check:true}
  };
  const service = {create:{reasonCode:1100,invoiceUrl:invoice},check:signed()};
  const {MEDAR_WFP_TEST_SECRET:synthetic,...config} = {...env,...patch};
  const handler = handlerFactory(config,async (url,options)=>{
    if(url.includes('/rest/v1/medar_payment_credentials'))return Response.json([vaultRow(config,synthetic)]);
    if(url.includes('/rest/v1/medar_payment_settings'))return service.settings ?? Response.json([{mode:'sandbox',revision:1}]);
    const data = options.body ? JSON.parse(options.body) : null;
    calls.push({url,options,data});
    if (url === 'https://api.wayforpay.com/api') {
      const reply = data.transactionType === 'CREATE_INVOICE' ? service.create : service.check;
      if (!reply) throw new Error('simulated timeout');
      return reply instanceof Response ? reply : Response.json(reply);
    }
    const action = url.slice((env.SUPABASE_URL+'/rest/v1/rpc/medar_card_').length);
    if (action === 'move') { moves.push(data); return db.move ?? Response.json(data.p_state); }
    if (Object.hasOwn(db,action)) return db[action] instanceof Response ? db[action] : Response.json(db[action]);
    throw new Error('unexpected outbound request');
  },()=>now*1000,verifyFixture ?? undefined);
  const hit = async (query,method='GET',payload,headers={})=>{
    const req = {url:'/api/medar-checkout?'+query,method,body:payload,
      headers:{origin:site,'content-type':'application/json',...headers}};
    const res = {headers:{},setHeader(k,v){this.headers[k]=v;},end(raw){this.body=JSON.parse(raw);}};
    await handler(req,res);
    assert.equal(res.headers['Cache-Control'],'private, no-store');
    return res;
  };
  const start = (payload=body,headers) => hit('action=start','POST',payload,headers);
  const provider = () => calls.filter(c=>c.url==='https://api.wayforpay.com/api').map(c=>c.data);
  return {hit,start,db,service,calls,moves,provider};
}

test('off and live configurations never call a provider or database; unavailable migration stays off',async()=>{
  for (const patch of [{MEDAR_CHECKOUT_MODE:'live'},{MEDAR_CHECKOUT_MODE:'off'},{VERCEL_ENV:'preview'},
      {MEDAR_WFP_TEST_SECRET:''},{MEDAR_WFP_TEST_SECRET:undefined},{MEDAR_CHECKOUT_ORIGIN:'https://unapproved.invalid'},{MEDAR_DB_SECRET_KEY:''}]) {
    const f = fixture(patch);
    assert.deepEqual((await f.hit('action=availability')).body,{available:false,mode:'off'});
    assert.equal((await f.start()).statusCode,503);
    assert.equal(f.calls.length,0);
  }
  const f = fixture(); f.db.ready_v2 = false;
  assert.deepEqual((await f.hit('action=availability')).body,{available:false,mode:'off'});
});

test('configured legacy sandbox accepts guests; wrong origin is rejected',async()=>{
  const f = fixture({MEDAR_CHECKOUT_MODE:undefined,MEDAR_CHECKOUT_ORIGIN:undefined});
  assert.deepEqual((await f.hit('action=availability')).body,{available:true,mode:'sandbox'});
  const result = await f.start();
  assert.equal(result.statusCode,201);
  assert.match(result.body.id,/^[A-Za-z0-9_-]{43}$/);
  assert.equal((await f.start(body,{origin:'https://unapproved.invalid'})).statusCode,403);
  assert.equal((await f.start(body,{'content-type':'text/plain'})).statusCode,403);
  assert.equal((await f.start(body,{'content-length':'17000'})).statusCode,413);
  assert.equal((await f.hit('action=start')).statusCode,405);
  assert.equal((await f.hit('action=start&action=start','POST',body)).statusCode,400);
  assert.deepEqual((await f.hit('action=availability')).body,{available:true,mode:'sandbox'});
  assert.equal(f.provider().length,1);
});

test('cart shape excludes duplicate variants, extra fields, invalid shipping, prices and private details',async()=>{
  const f = fixture();
  for (const value of [{...body,fulfillment:null},{...body,fulfillment:{...body.fulfillment,phone:'1'}},{...body,amount:1},{...body,email:'fixture'},{...body,card:'no'},
       {...body,carrier:'custom'},{...body,carrier:null},{...body,status:'paid'},{...body,requestId:'not-a-uuid'},
       {requestId,items:[]},{requestId,items:[item,item]},
       {requestId,items:[{...item,price:1}]},'{}','{bad',
       ...[0,-1,2.2,'2',100].map(quantity=>({requestId,items:[{...item,quantity}]})),
       ...[-1,0.5,'0',100].map(variantIndex=>({requestId,items:[{...item,variantIndex}]}))]) {
    assert.equal((await f.start(value)).statusCode,400);
  }
  assert.equal(f.provider().length,0);
  assert.equal(f.calls.length,0);
});

test('mixed variants and approved carriers pass to the server and create a signed invoice with trusted sums',async()=>{
  const f = fixture();
  const otherSize={...item,variantIndex:1};
  const candle={productId:'wax-candle',variantIndex:0,quantity:1};
  const mixed=[otherSize,{...item,quantity:1},candle];
  f.db.legacy_reserve_v3={reference:ref,amountKop:124500,lines:[
    {name:'Горіхи в меді акації · 200 мл',priceKop:29500,quantity:2},
    {name:'Горіхи в меді акації · 350 мл',priceKop:48000,quantity:1},
    {name:'Свічка з натурального воску · 13 см',priceKop:13000,quantity:1}]};
  f.db.legacy_reserve_v3.amountKop=120000; // threshold ≥ 1100: no delivery fee
  const result=await f.start({...body,items:mixed,carrier:'ukrposhta',fulfillment:{...body.fulfillment,delivery:{city:'Одеса',cityRef:'123',tariff:'standard',point:'Відділення',postcode:'65123'}}});
  assert.equal(result.statusCode,201);
  const rpc=f.calls.find(c=>c.url.endsWith('_legacy_reserve_v3'));
  assert.equal(rpc.data.p_carrier,'ukrposhta');
  assert.deepEqual(rpc.data.p_items,mixed);
  const order=f.provider()[0];
  assert.deepEqual(order.productPrice,[295,480,130]);
  assert.deepEqual(order.productCount,[2,1,1]);
  assert.equal(order.amount,1200);
  assert.equal(order.merchantSignature,sign([
    'test_merch_n1','medarstore.vercel.app',ref,now,1200,'UAH',...order.productName,2,1,1,295,480,130
  ].join(';')));
  f.db.legacy_reserve_v3={reference:ref,amountKop:36500,lines:[
    {name:'Горіхи в меді акації · 200 мл',priceKop:29500,quantity:1},
    {name:'Доставка · Нова пошта',priceKop:7000,quantity:1}]};
  assert.equal((await f.start({...body,items:[{...otherSize,quantity:1}],carrier:'novaposhta',fulfillment:{...body.fulfillment,delivery:{city:'Одеса',cityRef:'123',type:'branch',point:'Відділення'}}})).statusCode,201);
  assert.equal(f.provider().at(-1).amount,365);
  assert.equal(f.provider().at(-1).productName.at(-1),'Доставка · Нова пошта');
});

test('creates exactly one signed, server-priced card invoice; only scoped tokens cross boundaries',async()=>{
  const f = fixture();
  const result = await f.start(Buffer.from(JSON.stringify(body)));
  assert.equal(result.statusCode,201);
  const {id} = result.body; assert.match(id,/^[a-zA-Z0-9_-]{43}$/);
  assert.deepEqual(result.body,{id,url:invoice,status:'pending',mode:'sandbox'});
  const [order] = f.provider();
  assert.equal(order.merchantAccount,'test_merch_n1');
  assert.equal(order.paymentSystems,'card'); assert.equal(order.amount,960); assert.equal(order.currency,'UAH');
  assert.equal(order.merchantDomainName,'medarstore.vercel.app');
  assert.equal(order.merchantSignature,sign('test_merch_n1;medarstore.vercel.app;'+ref+';1800000000;960;UAH;Горіхи в меді акації;2;480'));
  assert.match(order.serviceUrl,/^https:\/\/medarstore\.vercel\.app\/api\/medar-checkout\?action=webhook&k=[A-Za-z0-9_-]{43}$/);
  assert.ok(!JSON.stringify(order).includes(id) && !JSON.stringify(order).includes(requestId));
  assert.deepEqual(f.moves,[{p_reference:ref,p_amount:96000,p_state:'pending',p_url:invoice}]);
  const reserve = f.calls.find(c=>c.url.endsWith('_legacy_reserve_v3'));
  assert.match(reserve.data.p_hash,/^[a-f0-9]{64}$/);
  assert.deepEqual(reserve.data.p_items,[item]);
  assert.equal(reserve.data.p_carrier,'pickup');
  assert.ok(f.calls.every(c=>c.options.redirect==='error' && c.options.signal));
  assert.deepEqual(f.calls.find(c=>c.data?.transactionType).options.headers,{'Content-Type':'application/json',Accept:'application/json'});
  f.db.legacy_reserve_v3 = {url:invoice};
  assert.deepEqual((await f.start()).body,result.body);
  assert.equal(f.provider().length,1);
});

test('idempotency conflict, in-flight retry, quota and unsupported product do not dispatch another invoice',async()=>{
  const f = fixture();
  for (const [error,code] of Object.entries({conflict:409,pending:409,rate_limit:429,unsupported_item:422,unsupported_carrier:422})) {
    f.db.legacy_reserve_v3 = {error};
    assert.equal((await f.start()).statusCode,code);
  }
  assert.equal(f.provider().length,0);
});

test('an ambiguous provider response never exposes an unverified link or an approved state',async()=>{
  const f = fixture();
  for (const reply of [null,{invoiceUrl:invoice,reasonCode:1112},{invoiceUrl:invoice,reasonCode:1100,merchantAccount:'other'},
        {reasonCode:1100,invoiceUrl:'https://unapproved.invalid/invoice/12345678'}]) {
    f.service.create = reply;
    assert.deepEqual((await f.start()).body,{error:'unavailable'});
  }
  assert.deepEqual(f.moves,[]);
  const long = 'https://secure.wayforpay.com/pay/invoice?acc=test_merch_n1&id=12345678&sign='+'f'.repeat(32);
  assert.ok(validInvoiceUrl(long) && validInvoiceUrl(invoice));
  for (const url of [long+'&extra=1',long.replace('test_merch_n1','other'),invoice+'#extra',invoice+'?next=foo',
                     invoice.replace('https','http'),invoice.replace('secure.','secure.other.'),invoice+'/extra'])
    assert.equal(validInvoiceUrl(url),false);
});

test('only signed provider status with exact reference, currency and integer amount can mark paid',async()=>{
  const f = fixture();
  const path = 'action=status&id='+'s'.repeat(43);
  assert.equal((await f.hit(path+'&paid=true')).statusCode,400);
  for (const response of [null,{},signed({amount:959.99}),signed({amount:'960.001'}),signed({currency:'EUR'}),
      signed({orderReference:'MD'+'e'.repeat(32)}),signed({merchantAccount:'different'}),signed({reasonCode:1114}),
      signed({paymentSystem:'other'}),signed({refundAmount:5}),{...signed(),merchantSignature:'0'.repeat(32)}]) {
    f.service.check = response;
    assert.equal((await f.hit(path)).statusCode,503);
  }
  assert.deepEqual(f.moves,[]);
  f.service.check = signed({amount:960});
  assert.deepEqual((await f.hit(path)).body,{status:'paid',mode:'sandbox'});
  assert.deepEqual(f.moves,[{p_reference:ref,p_amount:96000,p_state:'paid',p_url:null}]);
  const last = f.provider().at(-1);
  assert.equal(last.transactionType,'CHECK_STATUS');
  assert.equal(last.merchantSignature,sign('test_merch_n1;'+ref));
  f.db.probe = null;
  assert.equal((await f.hit(path)).statusCode,404);
});

test('hold, pending, decline, expiry, refund and reversal are not approvals',async()=>{
  const f = fixture();
  for (const [transactionStatus,status] of Object.entries({WaitingAuthComplete:'pending',Pending:'pending',
       InProcessing:'pending',Declined:'failed',Expired:'expired',Refunded:'reversed',Voided:'reversed'})) {
    f.service.check = signed({transactionStatus,reasonCode:'1131'});
    assert.deepEqual((await f.hit('action=status&id='+'s'.repeat(43))).body,{status,mode:'sandbox'});
  }
  assert.ok(!f.moves.some(move => move.p_state === 'paid'));
});

test('webhook needs private callback handle, signature, DB match and independent CHECK_STATUS before signed ack',async()=>{
  const f = fixture(); await f.start();
  const callback = new URL(f.provider()[0].serviceUrl).search.slice(1);
  const notify = (data,route=callback)=>f.hit(route,'POST',data,{cookie:'',origin:''});
  assert.equal((await notify(signed(),'action=webhook&k='+'x'.repeat(43))).statusCode,403);
  assert.equal((await notify({...signed(),merchantSignature:'bad'})).statusCode,403);
  assert.equal((await notify(signed({amount:'1.00'}))).statusCode,409);
  assert.equal(f.provider().length,1);
  f.service.check = signed({transactionStatus:'Pending',reasonCode:'1134'});
  assert.equal((await notify(signed())).statusCode,503);
  assert.equal(f.moves.length,1);
  f.service.check = signed();
  const response = await notify(JSON.stringify(signed({email:'not-stored',recToken:'not-stored'})));
  assert.deepEqual(response.body,{orderReference:ref,status:'accept',time:now,signature:sign(ref+';accept;'+now)});
  assert.equal(f.moves[1].p_state,'paid');
  assert.ok(!JSON.stringify(f.calls).includes('not-stored'));
  f.db.probe.status = 'paid';
  assert.equal((await notify(signed())).statusCode,200);
  assert.equal(f.moves.length,2);
});


test('invoice errors expose only known phases, never raw gateway response, link or credentials',async()=>{
 const denied='X-Medar-Checkout-Diagnostic';
 for(const [reply,code] of [
   [null,'gateway_unreachable'],
   [new Response('private upstream content',{status:403}),'gateway_access_denied'],
   [new Response('private upstream content',{status:422}),'gateway_request_rejected'],
   [new Response('private upstream content',{status:503}),'gateway_unreachable'],
   [new Response('private upstream content',{status:200}),'gateway_response_invalid'],
   [{reasonCode:1113,reason:'private upstream content'},'gateway_credentials_rejected'],
   [{reasonCode:'1121'},'gateway_credentials_rejected'],
   [{reasonCode:'1117'},'gateway_operation_disallowed'],
   [{reasonCode:1118},'gateway_operation_disallowed'],
   [{reasonCode:1112},'gateway_duplicate_order'],
   [{reasonCode:'1130'},'gateway_request_rejected'],
   [{reasonCode:'1100',merchantAccount:'wrong',invoiceUrl:invoice},'gateway_response_invalid'],
   [{reasonCode:'1100',invoiceUrl:invoice+'?unsafe=1'},'gateway_link_rejected'],
   [{reasonCode:'1100',invoiceUrl:'https://secure.wayforpay.com/pay/invoice?acc=unrelated&id=12345678&sign='+'a'.repeat(32)},'gateway_link_rejected']
 ]){
   const f=fixture(); f.service.create=reply;
   const result=await f.start();
   assert.equal(result.statusCode,503);
   assert.deepEqual(result.body,{error:'unavailable'});
   assert.equal(result.headers[denied],code);
   assert.doesNotMatch(JSON.stringify(result),/private upstream content|https:|synthetic-offline-key/);
   assert.equal(f.provider().length,1);
   assert.equal(f.moves.length,0);
 }
 const doc=fixture();
 doc.service.create={reason:'1100',reasonCode:'Ok',invoiceUrl:invoice};
 const success=await doc.start();
 assert.equal(success.statusCode,201);
 assert.equal(success.headers[denied],undefined);
});

test('checkout DB and vault failures fail closed with phase tags before provider calls',async()=>{
 const header='X-Medar-Checkout-Diagnostic';
 const absent=fixture({},null);
 assert.equal((await absent.hit('action=availability')).headers[header],'test_key_unavailable');
 assert.equal((await absent.start()).headers[header],'test_key_unavailable');
 assert.equal(absent.calls.length,0);
 const f=fixture();
 f.service.settings=new Response('do not expose raw SQL',{status:503});
 assert.equal((await f.start()).headers[header],'payment_settings_unavailable');
 assert.equal(f.provider().length,0);
 delete f.service.settings;
 f.db.legacy_reserve_v3={error:'unsupported database response'};
 assert.equal((await f.start()).headers[header],'reservation_unavailable');
 assert.equal(f.provider().length,0);
 f.db.legacy_reserve_v3={reference:ref,amountKop:0,lines:[]};
 assert.equal((await f.start()).headers[header],'invoice_data_invalid');
 assert.equal(f.provider().length,0);
 f.db.legacy_reserve_v3={reference:ref,amountKop:96000,lines:[{name:'Продукт',quantity:2,priceKop:48000}]};
 f.db.move=Response.json('creating');
 assert.equal((await f.start()).headers[header],'invoice_state_not_saved');
 assert.equal(f.provider().length,1);
});


test('a sparse provider 1151/1127 preserves an existing pending receipt and its original hold',async()=>{
  const query='action=status&id='+'s'.repeat(43),deadline=new Date((now+300)*1000).toISOString();
  for (const reply of [
    {reasonCode:1151,reason:'Invoice Is Awaiting For Payment'},
    {reasonCode:'1127',reason:'Order Not Found'},
    {reasonCode:'1151',merchantSignature:null,merchantAccount:'test_merch_n1',orderReference:ref,amount:'960.00',currency:'UAH',
      transactionStatus:'Pending',authCode:null,cardPan:null,paymentSystem:'card',refundAmount:0},
    signed({transactionStatus:'Pending',reasonCode:'1151',authCode:null,cardPan:null})
  ]) {
    const f=fixture({MEDAR_CRM_PICKUP_ENABLED:'true'});
    f.db.receipt_window_v1=deadline;f.service.check=reply;
    const result=await f.hit(query);
    assert.equal(result.statusCode,200);
    assert.deepEqual(result.body,{status:'pending',mode:'sandbox',deadline,serverNow:new Date(now*1000).toISOString()});
    assert.equal(result.headers['X-Medar-Checkout-Diagnostic'],undefined);
    assert.deepEqual(f.moves,[]);
    const [out]=f.provider();
    assert.equal(out.transactionType,'CHECK_STATUS');
    assert.equal(out.apiVersion,1);
    assert.equal(out.merchantSignature,sign('test_merch_n1;'+ref));
    assert.equal(f.calls.filter(({url})=>url.endsWith('receipt_window_v1')).length,1);
  }
});

test('no-transaction codes cannot override signed payment data, attest a webhook, or regress settled receipts',async()=>{
 const path='action=status&id='+'s'.repeat(43);
 const header='X-Medar-Checkout-Diagnostic';
 for(const data of [
   {reasonCode:'1151',merchantAccount:'unexpected'},
   {reasonCode:'1127',currency:'EUR'},
   {reasonCode:1127,amount:'959.00'},
   {reasonCode:1151,refundAmount:'1.00'},
   {reasonCode:'1151',orderReference:'MD'+'b'.repeat(32)},
   {reasonCode:'1151',transactionStatus:'Approved'},
   {reasonCode:'1127',transactionStatus:'Declined'},
   {reasonCode:1151,merchantSignature:'0'.repeat(32)},
   {reasonCode:1151,authCode:777},
   {reasonCode:1151,cardPan:'42****4242'},
   {reasonCode:1151,paymentSystem:'other'},
   signed({reasonCode:'1151'}),
   signed({transactionStatus:'Declined',reasonCode:'1127'})
 ]){
   const f=fixture();f.service.check=data;
   const result=await f.hit(path);
   assert.equal(result.statusCode,503);
   assert.deepEqual(result.body,{error:'unavailable'});
   assert.equal(result.headers[header],'status_not_yet_available');
   assert.equal(f.moves.length,0);
 }
 for(const state of ['paid','failed','expired','reversed']){
   const f=fixture();f.db.probe.status=state;
   f.service.check={reasonCode:1151};
   const res=await f.hit(path);
   assert.equal(res.statusCode,503);
   assert.equal(res.headers[header],'status_not_yet_available');
   assert.equal(f.moves.length,0);
 }
 const f=fixture();
 await f.start();
 f.service.check={reasonCode:1151};
 const callback=new URL(f.provider()[0].serviceUrl).search.slice(1);
 const res=await f.hit(callback,'POST',signed({transactionStatus:'Pending',reasonCode:1151}));
 assert.equal(res.statusCode,503);
 assert.equal(res.headers[header],undefined);
 assert.equal(f.moves.length,1);
});

test('status errors disclose typed phases only; trust no HTTP error, unsigned approval, wrong totals or full PAN',async()=>{
 const path='action=status&id='+'s'.repeat(43);
 const header='X-Medar-Checkout-Diagnostic';
 for(const [incoming,phase] of [
   [null,'gateway_unreachable'],
   [{reasonCode:'1117',reason:'secret-in-reason'},'gateway_operation_disallowed'],
   [{reasonCode:'1118'},'gateway_operation_disallowed'],
   [{reasonCode:1113},'gateway_credentials_rejected'],
   [new Response('secret-in-html',{status:403}),'gateway_access_denied'],
   [new Response(JSON.stringify({reasonCode:1151}),{status:400}),'gateway_request_rejected'],
   [new Response('secret-not-json'),'gateway_response_invalid'],
   [{...signed(),merchantSignature:undefined},'status_response_unverified'],
   [signed({amount:'959.99'}),'status_order_mismatch'],
   [signed({cardPan:4141414141414141}),'status_response_unverified'],
   [signed({cardPan:'4141414141414141'}),'status_response_unverified']
 ]){
   const f=fixture(); f.service.check=incoming;
   const res=await f.hit(path);
   assert.equal(res.statusCode,503);
   assert.deepEqual(res.body,{error:'unavailable'});
   assert.equal(res.headers[header],phase);
   assert.doesNotMatch(JSON.stringify(res),/secret-in-|secret-not-|4141414141|synthetic-offline-key/);
   assert.equal(f.moves.length,0);
 }
 const dbError=fixture();dbError.db.probe=new Response('private db details',{status:503});
 assert.equal((await dbError.hit(path)).headers[header],'status_lookup_unavailable');
 assert.equal(dbError.provider().length,0);
 const wrongRecord=fixture();wrongRecord.db.probe.amountKop=-1;
 assert.equal((await wrongRecord.hit(path)).headers[header],'status_order_invalid');
 assert.equal(wrongRecord.provider().length,0);
 const writeError=fixture();writeError.db.move=Response.json(null);
 assert.equal((await writeError.hit(path)).headers[header],'status_state_not_saved');
 const ok=fixture();ok.service.check=signed({authCode:1234,cardPan:'444444********12'});
 assert.deepEqual((await ok.hit(path)).body,{status:'paid',mode:'sandbox'});
});


test('exact processing alias preserves raw signature and optional deadline failure does not hide pending',async()=>{
 const query='action=status&id='+'s'.repeat(43),f=fixture({MEDAR_CRM_PICKUP_ENABLED:'true'});
 f.service.check=signed({transactionStatus:'inProcessing',reasonCode:1131,authCode:null,cardPan:null});
 f.db.receipt_window_v1=new Response('missing migration or unavailable',{status:503});
 const result=await f.hit(query);
 assert.equal(result.statusCode,200);
 assert.deepEqual(result.body,{status:'pending',mode:'sandbox'});
 assert.equal(result.headers['X-Medar-Checkout-Diagnostic'],'status_deadline_unavailable');
 assert.equal(f.moves.length,0);
 f.service.check={...f.service.check,transactionStatus:'InProcessing'}; // do not canonicalize bytes used for signature
 assert.equal((await f.hit(query)).statusCode,503);
});
