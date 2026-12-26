'use strict';
const {test}=require('node:test'), assert=require('node:assert/strict');
const {createHash,createCipheriv,hkdfSync,randomBytes}=require('node:crypto');
const {handlerFactory}=require('../api/medar-checkout');
const {validInvoiceUrl}=require('../server/medar-rozetkapay');
const site='https://medarstore.vercel.app', db='https://fixture.supabase.co', ep='https://api-epdev.rozetkapay.com/api/payments/v1';
const reference='MD'+'a'.repeat(32), id='rp_fixture_001', link='https://pay.rozetkapay.com/checkout/rp_fixture_001';
const login='a9999999-1111-4444-9111-222222222222',password='Synthetic01', now=1800000000000;
const basket={requestId:'11111111-2222-4333-8444-555555555555',carrier:'pickup',fulfillment:{name:'Марія Коваль',phone:'0501234567',delivery:{}},
  items:[{productId:'prom-12',variantIndex:0,quantity:2},{productId:'wax-candle',variantIndex:0,quantity:1}]};
const tx={status:'success',status_code:'transaction_successful',amount:'765.00',currency:'UAH',method:'purchase'};
const info={id,external_id:reference,currency:'UAH',amount:'765.00',purchased:true,purchase_details:[tx]};
const invoice={id,external_id:reference,action_required:true,is_success:true,action:{type:'url',value:link}};
const pad=b=>b.toString('base64').replace(/\+/g,'-').replace(/\//g,'_');
const sig=b=>pad(createHash('sha1').update(password+pad(b)+password).digest());
function vaultRow(config,enabled) {
 const provider='rozetkapay';
 if(!enabled)return {provider,revision:1,envelope:null};
 const key=hkdfSync('sha256',Buffer.from(config.MEDAR_DB_SECRET_KEY),Buffer.from('medar:payment-vault:v1:'+config.SUPABASE_URL),Buffer.from('aes-256-gcm:payment-provider-secrets'),32);
 const nonce=randomBytes(12),cipher=createCipheriv('aes-256-gcm',key,nonce);
 cipher.setAAD(Buffer.from('medar:provider-credentials:v1:rozetkapay:2'));
 const bytes=Buffer.concat([cipher.update(login+':'+password,'utf8'),cipher.final()]);
 return {provider,revision:2,envelope:'v1.'+[nonce,bytes,cipher.getAuthTag()].map(b=>b.toString('base64url')).join('.')};
}
function fixture(env={},t={}) {
  const {key=true,mode='sandbox',remaining=420, ...opts}=t;
  const cfg={SUPABASE_URL:db,MEDAR_DB_SECRET_KEY:'sb_secret_fixture',VERCEL_ENV:'production',...env};
  const calls=[]; let cart,account,attached=false,stored='pending',queryHash;
  const deadline=new Date(now+remaining*1000).toISOString();
  const service={create:invoice,check:info,mode,ready:true,...opts};
  const handler=handlerFactory(cfg,async(target,options={})=>{
    const u=new URL(target),name=u.pathname.split('/').pop().replace(/^medar_card_/,'');
    const raw=options.body?JSON.parse(options.body):null;
    calls.push({target,raw,options});
    if(u.pathname.endsWith('medar_payment_credentials'))return Response.json([vaultRow(cfg,key)]);
    if(u.pathname.endsWith('medar_payment_settings'))return Response.json([{mode:service.mode,revision:1}]);
    if(name==='rozetka_ready_v1'||name==='catalog_ready_v1'||name==='catalog_ready_v2'||name==='ready_v2')return Response.json(service.ready);
    if(name==='rozetka_reserve_contacts_v1'){
      if(service.error)return Response.json({error:service.error});
      if(cart){assert.equal(raw.p_args.p_hash,queryHash);return Response.json(attached?{url:link}:{error:'pending'});}
      cart=raw.p_args;queryHash=cart.p_hash;account=raw.p_account;
      return Response.json({reference,amountKop:76500,...(/catalog_reserve_v[23]/.test(raw.p_variant)?{deadline}:{}),
        lines:[{name:'Мед',quantity:2,priceKop:29500},{name:'Свічка',quantity:1,priceKop:13000},{name:'Доставка',quantity:1,priceKop:4500}]});
    }
    if(name==='rozetka_open_v1'){attached=raw.p_id===id&&raw.p_reference===reference&&raw.p_amount===76500&&raw.p_account===account;return Response.json(attached);}
    if(name==='receipt_window_v1')return Response.json(raw.p_hash===queryHash?deadline:null);
    if(name==='rozetka_probe_v1')return Response.json(attached&&(raw.p_hash===queryHash||raw.p_reference===reference)?
      {reference,paymentId:id,amountKop:76500,status:stored,accountTag:account,check:true}:null);
    if(name==='rozetka_result_v1'){
      assert.equal(raw.p_reference,reference);assert.equal(raw.p_id,id);assert.equal(raw.p_amount,76500);assert.equal(raw.p_account,account);
      stored=raw.p_state; return Response.json(stored);
    }
    if(target===ep+'/new'||target===ep+'/info?external_id='+reference){
      assert.equal(options.headers.Authorization,'Basic '+Buffer.from(login+':'+password).toString('base64'));
      assert.equal(options.redirect,'error');
      const reply=target.endsWith('/new')?service.create:service.check;
      if(!reply)throw Error('offline');return reply instanceof Response?reply:Response.json(reply);
    }
    throw Error('unexpected URL '+u.origin+u.pathname);
  },()=>now,cred=>cred?.login===login && cred.password===password);
  async function hit(q,body,headers={}){const res={headers:{},setHeader(k,v){this.headers[k]=v;},end(raw){this.body=JSON.parse(raw);}};
    await handler({url:'/api/medar-checkout?'+q,method:body===undefined?'GET':'POST',headers:{origin:site,'content-type':'application/json',...headers},body},res);return res;}
  const start=(x=basket)=>hit('action=catalog-start',x);
  const outbound=()=>calls.filter(c=>c.target.startsWith(ep));
  return {calls,hit,start,service,outbound,deadline};
}
test('RozetkaPay sandbox, all catalog and legacy cart paths, server-only amount, tokenless return, no PII or PAN, one invoice on replay',async()=>{
 for(const action of ['catalog-start','start']){
   const f=fixture();assert.deepEqual((await f.hit('action=availability')).body,{available:true,mode:'sandbox'});
   const result=await f.hit('action='+action,basket);
   assert.equal(result.statusCode,201);assert.match(result.body.id,/^rz_[A-Za-z0-9_-]{43}$/);
   assert.equal(result.body.url,link);
   const req=f.outbound()[0].raw;
   assert.deepEqual(Object.keys(req).sort(),['external_id','mode','amount','currency','confirm','checkout_ttl','callback_url','result_url'].sort());
   assert.equal(req.confirm,true);assert.equal(req.currency,'UAH');assert.equal(req.amount,765);assert.equal(req.result_url,site+'/#/order-success');
   assert.match(req.callback_url,/\?action=rz-webhook&k=[A-Za-z0-9_-]{43}$/);
   assert.doesNotMatch(JSON.stringify(f.calls.filter(c=>!c.target.endsWith("rozetka_reserve_contacts_v1")).map(c=>c.raw)),/Марія|0501234567/);
   assert.equal((await f.hit('action='+action,basket)).statusCode,200);assert.equal(f.outbound().length,1);
   f.service.mode='off';
   assert.equal((await f.hit('action='+action,basket)).statusCode,503);
   assert.deepEqual((await f.hit('action=status&id='+result.body.id)).body,{mode:'sandbox',status:'paid'});
   assert.equal(f.calls.filter(c=>c.target.endsWith('rozetka_result_v1')).length,1);
   assert.ok(f.calls.every(c=>!c.target.includes('wayforpay')&&!/\/medar_card_move/.test(c.target)));
 }
});
test('reject malformed input, wrong origin and unsupported, pending, unavailable cart without provider contact',async()=>{
 const f=fixture();
 for(const data of [{...basket,card:'x'},{...basket,amount:3},{...basket,fulfillment:null},{...basket,carrier:'other'},
   {...basket,items:[]},{...basket,items:[basket.items[0],basket.items[0]]},{...basket,requestId:'bad'},
   {...basket,items:[{...basket.items[0],quantity:-1}]},{...basket,fulfillment:{...basket.fulfillment,phone:'123'}}]) assert.equal((await f.start(data)).statusCode,400);
 assert.equal((await f.hit('action=start',basket,{origin:'https://other.invalid'})).statusCode,403);
 for(const [error,code] of Object.entries({conflict:409,pending:409,rate_limit:429,unsupported_item:422,unsupported_carrier:422})){
   f.service.error=error; assert.equal((await f.start()).statusCode,code);}
 assert.equal(f.outbound().length,0);
 for(const env of [{MEDAR_CHECKOUT_MODE:'live'},{MEDAR_CHECKOUT_MODE:'off'},{MEDAR_DB_SECRET_KEY:''}]){
   const f=fixture(env); assert.equal((await f.start()).statusCode,503);assert.equal(f.outbound().length,0);}
 const empty=fixture({},{key:false});assert.equal((await empty.start()).statusCode,503);assert.equal(empty.outbound().length,0);
 assert.equal((await empty.hit('action=hutko_hook&k='+'a'.repeat(43),{})).statusCode,404);
});
test('CRM/drafts bind hold TTL in whole minutes; reject short/expired TTL; preserve original deadline through replay and poll',async()=>{
 const f=fixture({MEDAR_CRM_PICKUP_ENABLED:'true',MEDAR_CRM_DRAFTS_ENABLED:'true'});
 assert.equal((await f.start()).statusCode,409);
 const body={...basket,draftId:'q'.repeat(43)};
 const {body:r}=await f.start(body);assert.equal(r.deadline,f.deadline);
 assert.equal(f.outbound()[0]?.raw.checkout_ttl,7);
 const reserve=f.calls.find(c=>c.target.endsWith('rozetka_reserve_contacts_v1'));
 assert.equal(reserve.raw.p_variant,'catalog_reserve_v3');assert.match(reserve.raw.p_args.p_draft_hash,/^[0-9a-f]{64}$/);
 assert.deepEqual((await f.start(body)).body,r);
 f.service.check={...info,purchased:false,purchase_details:[{status:'pending'}]};
 assert.equal((await f.hit('action=status&id='+r.id)).body.deadline,r.deadline);
 for(const remaining of [-1,0,30]){const late=fixture({MEDAR_CRM_PICKUP_ENABLED:'true'},{remaining});assert.equal((await late.start()).statusCode,409);assert.equal(late.outbound().length,0);}
});
test('reject invalid pay URL, credential/transport errors and malformed create response without retried POST',async()=>{
 for(const u of [link.replace('https:','http:'),link.replace('.com','.com.evil.invalid'),link.replace('pay.','user@pay.'),link+'#x',
   'https://pay.rozetkapay.com:444/x','https://pay.rozetkapay.com/','https://secure.wayforpay.com/invoice/12345678'])assert.equal(validInvoiceUrl(u),false);
 for(const create of [null,new Response('sensitive detail',{status:403}),{}, {...invoice,external_id:'wrong'},
   {...invoice,is_success:false},{...invoice,action:{type:'url',value:'https://evil.invalid/pay'}}]){
   const f=fixture({},{create});const r=await f.start();assert.equal(r.statusCode,503);assert.deepEqual(r.body,{error:'unavailable'});
   assert.equal((await f.start()).statusCode,409);assert.equal(f.outbound().length,1);
 }
});
test('pinned /info: unfamiliar status, mismatched reference/id/currency/amount and partial refund never approve; distinguish failure, expired and full reversal',async()=>{
 for(const [check,state] of [[{...info,id:'wrong'},null],[{...info,amount:'765.001'},null],[{...info,currency:'USD'},null],
   [{...info,external_id:'wrong'},null],[{...info,purchase_details:[{...tx,status_code:'transaction_created'}]},null],
   [{...info,amount_refunded:'1',refunded:true},null],[new Response('sensitive',{status:404}),null],
   [{...info,purchased:false,purchase_details:[{status:'failure',status_code:'card_expired'}]},'failed'],
   [{...info,purchased:false,purchase_details:[{status:'failure',status_code:'session_expired'}]},'expired'],
   [{...info,amount_refunded:'765',refunded:true},'reversed']]){
   const f=fixture({},{check});const order=(await f.start()).body,r=await f.hit('action=status&id='+order.id);
   if(state)assert.equal(r.body.status,state);else {assert.equal(r.statusCode,503);assert.ok(!f.calls.some(c=>c.target.endsWith('rozetka_result_v1')));}
 }
});
test('signature over exact raw callback bytes, private URL, stored id and independently fetched /info; duplicate does not write twice',async()=>{
 const f=fixture();const order=(await f.start()).body;
 const q=new URL(f.outbound()[0].raw.callback_url).search.slice(1);
 const body=Buffer.from(JSON.stringify({id,external_id:reference,operation:'payment',details:{status:'success'}},null,2));
 const notify=(raw,signature,route=q)=>f.hit(route,raw,{'x-rozetkapay-signature':signature,origin:''});
 assert.equal((await notify(JSON.parse(body),sig(body))).statusCode,400);
 assert.equal((await notify(body,'bad')).statusCode,403);
 assert.equal((await notify(Buffer.concat([body,Buffer.from(' ')]),sig(body))).statusCode,403);
 assert.equal((await notify(body,sig(body),'action=rz-webhook&k='+'x'.repeat(43))).statusCode,403);
 const wrong=Buffer.from(JSON.stringify({...JSON.parse(body),id:'different'}));
 assert.equal((await notify(wrong,sig(wrong))).statusCode,409);
 f.service.check={...info,purchased:false,purchase_details:[]};
 assert.equal((await notify(body,sig(body))).statusCode,503);
 f.service.check=info;assert.equal((await notify(body,sig(body))).statusCode,200);
 assert.equal((await notify(body,sig(body))).statusCode,200);
 assert.equal(f.calls.filter(c=>c.target.endsWith('rozetka_result_v1')).length,1);
 assert.ok(!Object.hasOwn(order,'paymentId')&&!JSON.stringify(order).includes(reference));assert.equal((await f.hit('action=status&id='+order.id.slice(3))).statusCode,404);
});

test('retired callback and receipt URLs return 404 without DB or provider calls',async()=>{
  const f=fixture();
  assert.equal((await f.hit('action=webhook&k='+'a'.repeat(43),{})).statusCode,404);
  assert.equal((await f.hit('action=status&id='+'a'.repeat(43))).statusCode,404);
  assert.deepEqual(f.calls,[]);
});
