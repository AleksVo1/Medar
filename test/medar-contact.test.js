'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const {handlerFactory}=require('../api/medar-contact');
const host='medarstore.vercel.app',origin='https://'+host,db='https://fixture.supabase.co';
const owner='10000000-1111-4111-8111-100000000001',seller='20000000-2222-4222-8222-200000000002';
const id='30000000-3333-4333-8333-300000000003',requestId='40000000-4444-4444-8444-400000000004';
const contact='@example_handle',topic='Допомога з вибором меду',name='Synthetic Tester',message='Fixture message';
const body={requestId,name,contact,topic,message,contactWebsite:''};
const counts={new:1,done:0};
const publicRow={id,sequence:1,status:'new',createdAt:'2026-12-18T20:00:00.001+00:00',topic};
const detailRow={id,status:'new',createdAt:publicRow.createdAt,topic,name,contact,message};
const cookie={cookie:'__Host-medar-session=fixture.session.synthetic'};
const pidx='2001:db8::1';
function fixture({env={},identity=owner,confirmed=true,reply={created:true},status=200}={}){
 const config={VERCEL_ENV:'production',SUPABASE_URL:db,SUPABASE_PUBLISHABLE_KEY:'sb_publishable_fixture',
  MEDAR_DB_SECRET_KEY:'sb_secret_fixture',MEDAR_OWNER_IDS:owner,MEDAR_SELLER_IDS:seller,MEDAR_CONTACT_ENABLED:'true',...env};
 const calls=[];
 const handler=handlerFactory(config,async(url,opts)=>{
  calls.push({path:new URL(url).pathname,body:opts.body&&JSON.parse(opts.body)});
  if(url===db+'/auth/v1/user')return Response.json({id:identity,email_confirmed_at:confirmed?'2026-01-01':null});
  assert.ok(url.startsWith(db+'/rest/v1/rpc/medar_contact_'));
  return Response.json(reply,{status});
 });
 return {calls,async hit(method,query='',data,headers={}){
  const res={headers:{},setHeader(k,v){this.headers[k]=v;},end(str){this.body=JSON.parse(str);}};
  await handler({url:'/api/medar-contact'+query,method,body:data,headers:{host,origin,'content-type':'application/json',...headers}},res);
  assert.equal(res.headers['Cache-Control'],'private, no-store');assert.equal(res.headers['X-Robots-Tag'],'noindex, nofollow');
  return res;
 }};
}

test('guest writes normalized values; only a receipt acknowledgement leaves the server',async()=>{
 const f=fixture({reply:{created:true,contact,name,secret:'private'}});
 const result=await f.hit('POST','',{...body,contact:'https://t.me/Example_Handle',name:'  '+name,message:' a\r\nb '},{'x-vercel-forwarded-for':pidx});
 assert.equal(result.statusCode,201);assert.deepEqual(result.body,{received:true});
 const [{path,body:args}]=f.calls;assert.equal(path,'/rest/v1/rpc/medar_contact_submit_v1');
 assert.match(args.p_request_hash,/^[a-f0-9]{64}$/);assert.match(args.p_actor,/^[a-f0-9]{64}$/);
 assert.notEqual(args.p_request_hash,args.p_actor);assert.equal(args.p_name,name);assert.equal(args.p_contact,contact);
 assert.equal(args.p_message,'a\nb');assert.doesNotMatch(JSON.stringify(f.calls),new RegExp(requestId+'|'+pidx));
 const normalized=fixture({reply:{created:false}});
 assert.deepEqual((await normalized.hit('POST','',{...body,contact:'0 (50) 000-00-00'},{'x-vercel-forwarded-for':pidx})).body,{received:true});
 assert.equal(normalized.calls[0].body.p_request_hash,args.p_request_hash);
 assert.equal(normalized.calls[0].body.p_contact,'+380500000000');
});

test('inbound form never stores oversize fields, noncontact text, unapproved topics or different content types',async()=>{
 const f=fixture();
 for(const data of [{...body,contact:'unknown'},{...body,topic:'new topic'},{...body,name:'a'.repeat(81)},
  {...body,message:'x'.repeat(2001)},{...body,requestId:'invalid'},{...body,contactWebsite:'website'},
  {...body,staffId:owner},{...body,message:'\ud800'},{...body,message:'\n\t'},{...body,name:'two\nlines'}]){
   assert.equal((await f.hit('POST','',data)).statusCode,400);
 }
 assert.equal((await f.hit('POST','',body,{origin:undefined})).statusCode,403);
 assert.equal((await f.hit('POST','',body,{origin:'https://example.invalid'})).statusCode,403);
 assert.equal((await f.hit('POST','',body,{'content-type':'text/plain'})).statusCode,403);
 assert.equal((await f.hit('POST','',body,{'content-length':'12289'})).statusCode,400);
 assert.equal((await f.hit('POST','?action=inbox',body)).statusCode,400);assert.equal(f.calls.length,0);
});

test('disabled/missing storage does not claim receipt; conflict and retry headers are sanitized',async()=>{
 const off=fixture({env:{MEDAR_CONTACT_ENABLED:undefined}});
 assert.equal((await off.hit('POST','',body)).statusCode,503);assert.equal(off.calls.length,0);
 const absent=fixture({status:404,reply:{code:'PGRST202',message:'private'}});
 assert.deepEqual((await absent.hit('POST','',body)).body,{error:'unavailable'});
 const conflict=fixture({reply:{error:'conflict',message:'private'}});
 assert.deepEqual((await conflict.hit('POST','',body)).body,{error:'conflict'});
 const busy=fixture({status:429,reply:{code:'PT429',details:'75',message:'private'}});
 const response=await busy.hit('POST','',body);assert.equal(response.statusCode,429);
 assert.equal(response.headers['Retry-After'],'75');assert.deepEqual(response.body,{error:'rate_limit'});
});

test('list reveals only metadata, detail one requested contact, independent of checkout role gates',async()=>{
 for(const identity of [owner,seller]){
  const env={MEDAR_CRM_PICKUP_ENABLED:'false',MEDAR_CHECKOUT_MODE:'off'};
  const f=fixture({identity,env,reply:{inquiries:[{...publicRow,name,contact,message,request_hash:'private'}],nextBefore:null,counts}});
  const list=await f.hit('GET','?action=inbox&before=2',null,cookie);
  assert.equal(list.statusCode,200);assert.deepEqual(list.body,{inquiries:[publicRow],nextBefore:null,counts});
  assert.deepEqual(f.calls[1].body,{p_before:2,p_status:null});
  const single=fixture({identity,env,reply:{...detailRow,request_hash:'private'}});
  assert.deepEqual((await single.hit('GET','?action=detail&id='+id,null,cookie)).body,detailRow);
  assert.deepEqual(single.calls[1].body,{p_id:id});
 }
 const absent=fixture({reply:null});assert.equal((await absent.hit('GET','?action=detail&id='+id,null,cookie)).statusCode,404);
});

test('guest, nonstaff, unconfirmed and cross-site users cannot read; invalid bounded list fails closed',async()=>{
 const guest=fixture();assert.equal((await guest.hit('GET','?action=detail&id='+id)).statusCode,401);assert.equal(guest.calls.length,0);
 for(const c of [{identity:id},{identity:seller,confirmed:false}]){
  const f=fixture(c);assert.equal((await f.hit('GET','?action=inbox',null,cookie)).statusCode,403);assert.equal(f.calls.length,1);
 }
 assert.equal((await guest.hit('GET','?action=detail&id='+id,null,{...cookie,'sec-fetch-site':'cross-site'})).statusCode,403);
 for(const suffix of ['&before=0','&before=2&before=3','&before=9999999999999999','&extra=1']){
  assert.equal((await guest.hit('GET','?action=inbox'+suffix,null,cookie)).statusCode,400);
 }
 assert.equal(guest.calls.length,0);
 for(const reply of [{inquiries:[publicRow,publicRow],nextBefore:null},{inquiries:[publicRow],nextBefore:1}]){
 const failure=fixture({reply});assert.deepEqual((await failure.hit('GET','?action=inbox',null,cookie)).body,{error:'unavailable'});
 }
});

test('staff can save a target status and filter the inbox before pagination',async()=>{
 for(const identity of [seller,owner]){
  const saved={id,status:'done',counts:{new:0,done:1}};
  const f=fixture({identity,reply:saved});
  assert.deepEqual((await f.hit('POST','?action=set-status',{id,status:'done'},cookie)).body,saved);
  assert.deepEqual(f.calls[1],{path:'/rest/v1/rpc/medar_contact_set_status_v1',body:{p_id:id,p_status:'done'}});
  const page={inquiries:[{...publicRow,status:'done'}],nextBefore:null,counts:saved.counts};
  const list=fixture({identity,reply:page});
  assert.deepEqual((await list.hit('GET','?action=inbox&status=done&before=2',null,cookie)).body,page);
  assert.deepEqual(list.calls[1].body,{p_before:2,p_status:'done'});
 }
 const f=fixture();
 assert.equal((await f.hit('POST','?action=set-status',{id,status:'done'})).statusCode,401);
 assert.equal((await f.hit('POST','?action=set-status',{id,status:'done'},{...cookie,origin:undefined})).statusCode,403);
 assert.equal((await f.hit('GET','?action=inbox&status=unknown',null,cookie)).statusCode,400);
 assert.equal(f.calls.length,0);
 for(const data of [{id,status:'unknown'},{id:'bad',status:'done'},{...body,status:'new'}]){
  assert.equal((await f.hit('POST','?action=set-status',data,cookie)).statusCode,400);
 }
 assert.ok(f.calls.every(call=>call.path==='/auth/v1/user'));
 const missing=fixture({reply:null});
 assert.equal((await missing.hit('POST','?action=set-status',{id,status:'new'},cookie)).statusCode,404);
});
