'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {createHash}=require('node:crypto');
const {handlerFactory}=require('../api/medar-checkout');
const site='https://medarstore.vercel.app', db='https://fixture.supabase.co';
const reference='MD'+'a'.repeat(32), link='https://pay.hutko.org/merchants/a02323cc7b79504f1fcae9e680bf5cb546c2f155/default/index.html?token='+'d'.repeat(40);
const basket={requestId:'11111111-2222-4333-8444-555555555555',carrier:'ukrposhta',items:[
  {productId:'nuts-mix',variantIndex:1,quantity:2},{productId:'wax-candle',variantIndex:0,quantity:1}]};
function sign(fields) {
  return createHash('sha1').update(['test',...Object.keys(fields).sort().filter(k=>k!=='signature').map(k=>String(fields[k]))].join('|')).digest('hex');
}
function fixture() {
  let mode='sandbox',paid=false,stored=null,url='',orderStatus='processing';
  const calls=[];
  const handler=handlerFactory({VERCEL_ENV:'production',SUPABASE_URL:db,MEDAR_DB_SECRET_KEY:'sb_secret_fixture'},async(target,opts)=>{
    const u=new URL(target), raw=opts.body?JSON.parse(opts.body):null; calls.push({target,raw});
    if(u.pathname==='/rest/v1/medar_payment_settings')return Response.json([{mode,revision:1}]);
    if(u.pathname.endsWith('ready_v2'))return Response.json(true);
    if(u.pathname.endsWith('reserve_v2')) {
      if(stored)return Response.json({url});
      stored=raw; return Response.json({reference,amountKop:76500,lines:[
        {name:'Мед з горіхами',quantity:2,priceKop:29500},{name:'Свічка',quantity:1,priceKop:13000},
        {name:'Укрпошта',quantity:1,priceKop:4500}]});
    }
    if(u.pathname.endsWith('probe'))return Response.json(stored && (raw.p_hash===stored.p_hash||raw.p_reference===reference)?
      {reference,status:paid?'paid':'pending',amountKop:76500,check:true}:null);
    if(u.pathname.endsWith('move')){if(raw.p_state==='paid')paid=true; return Response.json(raw.p_state);}
    if(target==='https://pay.hutko.org/api/checkout/url/') {
      url=link; return Response.json({response:{response_status:'success',checkout_url:link}});
    }
    if(u.hostname==='pay.hutko.org' && u.pathname.startsWith('/api/status/')){
      const res={merchant_id:1700002,order_id:reference,amount:'76500',currency:'UAH',order_status:orderStatus,response_status:'success',payment_system:'card'};
      return Response.json({response:{...res,signature:sign(res)}});
    }
    throw Error('unexpected call');
  });
  const call=async(q,body)=>{
    const res={setHeader(){},end(raw){this.body=JSON.parse(raw);}};
    await handler({url:'/api/medar-checkout?'+q,method:body?'POST':'GET',body,headers:{origin:site,'content-type':'application/json'}},res);
    return res;
  };
  return {call,calls,disable:()=>{mode='off';},markApproved:()=>{orderStatus='approved';}};
}
test('guest mixed-cart creates and independently checks only the fixed Hutko sandbox invoice',async()=>{
  const f=fixture();
  assert.equal((await f.call('action=availability')).body.available,true);
  const result=await f.call('action=start',basket);
  assert.equal(result.statusCode,201);
  assert.equal(result.body.url,link);
  const create=f.calls.find(c=>c.target.endsWith('/checkout/url/')).raw.request;
  assert.equal(create.merchant_id,1700002);
  assert.equal(create.amount,76500);
  assert.equal(create.payment_systems,'card');
  assert.match(create.server_callback_url,/\?action=hutko_hook&k=[A-Za-z0-9_-]{43}$/);
  assert.equal((await f.call('action=start',basket)).body.url,link);
  assert.equal(f.calls.filter(c=>c.target.endsWith('/checkout/url/')).length,1);
  f.markApproved();
  f.disable();
  assert.equal((await f.call('action=availability')).body.available,false);
  assert.equal((await f.call('action=start',basket)).statusCode,503);
  assert.equal((await f.call('action=status&id='+result.body.id)).body.status,'paid');
});
