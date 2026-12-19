'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const {handlerFactory}=require('../api/medar-cod');
const owner='10000000-1111-4111-8111-100000000001',seller='20000000-2222-4222-8222-200000000002';
const stranger='66666666-1111-4333-8111-444444444444',site='https://medarstore.vercel.app',db='https://fixture.supabase.co';
const cookie='__Host-medar-session=signed.synthetic.test';
const at='2026-03-29';
const boundaries={
 1:{days:1,startDay:at,endDay:at,startsAt:'2026-03-28T22:00:00Z',endsBefore:'2026-03-29T21:00:00Z',timeZone:'Europe/Kyiv'},
 7:{days:7,startDay:'2026-03-23',endDay:at,startsAt:'2026-03-22T22:00:00Z',endsBefore:'2026-03-29T21:00:00Z',timeZone:'Europe/Kyiv'},
 30:{days:30,startDay:'2026-02-28',endDay:at,startsAt:'2026-02-27T22:00:00Z',endsBefore:'2026-03-29T21:00:00Z',timeZone:'Europe/Kyiv'}
};
const popular=[{productId:'prom-1',name:'Fixture honey',salesUnit:'piece',receiptCount:3,quantity:5,costMinor:55},
 {productId:'prom-1',name:'Fixture tasting',salesUnit:'100g',receiptCount:1,quantity:2},
 {productId:'prom-2',name:'Fixture herbs',salesUnit:'piece',receiptCount:1,quantity:1,receipt:owner}];
const data={mode:'sandbox',range:boundaries[1],webCreated:{pickupCount:8,cardCount:3,deliveryCount:2,orderCount:13,token:'private'},
 channels:{issuedPickupCount:2,recordedPosCount:2,grossMinor:1918},attention:{newPickupCount:1,readyPickupCount:1,pendingReviewCount:2,notes:'Private fixture'},
 popular,realRevenueMinor:null,realProfitMinor:null,phone:'+380500000000'};
function fixture(settings={},record={},actor=owner){
 const env={VERCEL_ENV:'production',MEDAR_DB_SECRET_KEY:'sb_secret_fixture',SUPABASE_PUBLISHABLE_KEY:'sb_publishable_fixture',
  SUPABASE_URL:db,MEDAR_OWNER_IDS:owner,MEDAR_SELLER_IDS:seller,MEDAR_CRM_OVERVIEW_ENABLED:'true',...settings};
 const values={auth:{id:actor,email_confirmed_at:at},overview_v1:{...data,...record},
  order_metrics_v1:{day:at,mode:'sandbox',pickupCount:8,cardCount:3,deliveryCount:2,orderCount:13,realRevenueMinor:null}},calls=[];
 const driver=handlerFactory(env,async(url,req)=>{
  assert.ok(url.startsWith(db+'/'),'No payment, carrier, checkout or external service.');
  const k=url===db+'/auth/v1/user'?'auth':url.slice((db+'/rest/v1/rpc/medar_cod_').length);
  calls.push({k,request:req.body&&JSON.parse(req.body)});
  return values[k]===undefined?new Response(null,{status:404}):Response.json(values[k]);
 });
 const hit=async(action='overview',over={})=>{
  const res={headers:{},setHeader(k,v){this.headers[k]=v;},end(s){this.body=JSON.parse(s);}};
  await driver({url:'/api/medar-cod?action='+action,method:'GET',headers:{cookie,origin:site},...over},res);
  assert.equal(res.headers['Cache-Control'],'private, no-store');assert.equal(res.headers['Referrer-Policy'],'no-referrer');
  return res;
 };return {hit,calls,values};
}
test('explicit opt-in, rollback, and signed-out gates; no silent 034 or fake number fallback on outage',async()=>{
 for(const env of [{MEDAR_CRM_OVERVIEW_ENABLED:undefined},{MEDAR_CRM_OVERVIEW_DISABLED:'true'}]){
  const f=fixture(env);assert.equal((await f.hit()).statusCode,503);assert.ok(f.calls.every(x=>x.k==='auth'));
 }
 const f=fixture();assert.equal((await f.hit('overview',{headers:{}})).statusCode,401);
 assert.equal((await f.hit('overview',{headers:{cookie,origin:'https://other.invalid'}})).statusCode,403);
 assert.equal((await f.hit('overview',{method:'POST'})).statusCode,405);assert.deepEqual(f.calls,[]);
 const no=fixture({}, {},stranger);assert.equal((await no.hit()).statusCode,403);
 f.values.overview_v1=undefined;assert.equal((await f.hit()).statusCode,503);
 assert.deepEqual(f.calls.map(x=>x.k),['auth','overview_v1']);
});
test('backend accepts exact Kyiv civil ranges including Spring 23h/Fall 25h; invalid, duplicated or write query rejected',async()=>{
 const f=fixture();
 for(const days of [1,7,30]){
  f.values.overview_v1={...data,range:boundaries[days]};
  const sample=await f.hit('overview&days='+days);
  assert.equal(sample.statusCode,200,JSON.stringify(sample.body));
  assert.deepEqual(f.calls.at(-1).request,{p_days:days,p_owner:true});
 }
 f.values.overview_v1={...data,range:{days:1,startDay:'2026-10-25',endDay:'2026-10-25',startsAt:'2026-10-24T21:00:00Z',endsBefore:'2026-10-25T22:00:00Z',timeZone:'Europe/Kyiv'}};
 assert.equal((await f.hit()).statusCode,200);
 for(const x of ['days=0','days=01','days=060','days=7&days=30','days=1&owner=false','day=7'])assert.equal((await f.hit('overview&'+x)).statusCode,400);
 f.values.overview_v1={...data,range:{...boundaries[1],endsBefore:'2026-03-29T22:00:00Z'}};
 assert.equal((await f.hit()).statusCode,503);
});
test('server role controls reviews; malicious mismatched seller projection fails closed independent of requested role',async()=>{
 const sellerF=fixture({}, {attention:{newPickupCount:1,readyPickupCount:1,pendingReviewCount:null}},seller);
 const reply=await sellerF.hit();
 assert.equal(reply.statusCode,200);assert.deepEqual(sellerF.calls.at(-1).request,{p_days:1,p_owner:false});
 assert.equal(reply.body.attention.pendingReviewCount,null);
 sellerF.values.overview_v1.attention={...data.attention,pendingReviewCount:77};
 const failed=await sellerF.hit();assert.equal(failed.statusCode,503);assert.deepEqual(failed.body,{error:'unavailable'});
});
test('JSON projects created different from issued/test POS; no PII or claimed income, no imputed zero for unknown',async()=>{
 const f=fixture(),r=await f.hit();
 assert.equal(r.body.webCreated.orderCount,13);assert.deepEqual(r.body.channels,{issuedPickupCount:2,recordedPosCount:2});
 assert.equal(r.body.realRevenueMinor,null);assert.equal(r.body.realProfitMinor,null);
 assert.ok(!JSON.stringify(r.body).match(/\+380|costMinor|Private|token|grossMinor|receipt"/));
 for(const bad of [{realRevenueMinor:0},{realProfitMinor:0},{webCreated:{...data.webCreated,orderCount:4}},
  {attention:{...data.attention,newPickupCount:-1}},{popular:[popular[1],popular[0]]},
  {popular:[{...popular[0],receiptCount:99}]},{popular:[{...popular[0],salesUnit:'g'}]}]){
   f.values.overview_v1={...data,...bad};assert.equal((await f.hit()).statusCode,503);
 }
 f.values.overview_v1={...data,webCreated:{pickupCount:0,cardCount:0,deliveryCount:0,orderCount:0},
   channels:{issuedPickupCount:0,recordedPosCount:0},attention:{newPickupCount:0,readyPickupCount:0,pendingReviewCount:0},popular:[]};
 const zero=await f.hit();assert.equal(zero.statusCode,200);assert.equal(zero.body.webCreated.orderCount,0);
 assert.equal(zero.body.realRevenueMinor,null);
});
test('baseline 034 unchanged and independently gated',async()=>{
 const f=fixture({MEDAR_CRM_PICKUP_ENABLED:'true',MEDAR_CRM_OVERVIEW_ENABLED:undefined});
 assert.equal((await f.hit()).statusCode,503);
 assert.equal((await f.hit('order-metrics')).statusCode,200);assert.ok(f.calls.some(x=>x.k==='order_metrics_v1'));
});
