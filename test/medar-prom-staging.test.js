'use strict';
const assert=require('node:assert/strict');
const {test}=require('node:test');
const {handlerFactory}=require('../api/medar-prom-staging');
const {fromPreview}=require('../server/medar-prom-staging');
const owner='11111111-1111-4111-8111-111111111111';
const seller='22222222-2222-4222-8222-222222222222';
const otherOwner='44444444-4444-4444-8444-444444444444';
const batchId='33333333-3333-4333-8333-333333333333';
const digest='d'.repeat(64), sourceSha256='f'.repeat(64);
const site='https://medarstore.vercel.app';
const env={VERCEL_ENV:'production',
  SUPABASE_URL:'https://fixture.supabase.co',SUPABASE_PUBLISHABLE_KEY:'sb_publishable_fixture',
  MEDAR_DB_SECRET_KEY:'sb_secret_fixture',MEDAR_OWNER_IDS:owner,MEDAR_SELLER_IDS:seller};
const seo={sourceTitleUk:null,sourceDescriptionUk:null,approvalRequired:true};
const category={promId:'5',parentPromId:null,sourceRow:2,nameUk:'Мед',introUk:null,outroUk:null,imageUrl:null,
  reviewFlags:[],sourceSeo:seo};
const product={promId:'1',categoryPromId:'5',sourceRow:2,sourceUrl:'https://medar.prom.ua/p1-product.html',
  sourceSku:null,sourceVariantGroupId:null,nameUk:'Мед',descriptionUk:'Липовий мед',priceMinor:1000,currency:'UAH',
  salesUnit:'piece',declaredSalesUnit:'шт.',imageUrls:[],characteristics:[],reviewFlags:[],sourceSeo:seo};
const preview={schemaVersion:1,mode:'preview_only',publicationStatus:'not_authorized',
  source:{sha256:sourceSha256,filename:'ignored.xlsx'},stats:{productCount:1,categoryCount:1},
  categories:[category],products:[product]};
const payload=fromPreview(preview);

function fixture(patch={}) {
  const calls=[];
  const snapshot={digest,state:'draft',productCount:1,categoryCount:1};
  let auth={data:{id:owner,email_confirmed_at:'time'}};
  let rpc={data:snapshot};
  let batches=[];
  let latestFailure=null;
  const handler=handlerFactory({...env,...patch},async(url,opts)=>{
    calls.push({url,opts,data:opts.body ? JSON.parse(opts.body) : null});
    if (url===env.SUPABASE_URL+'/auth/v1/user') return Response.json(auth.data,{status:auth.status??200});
    if (url===env.SUPABASE_URL+'/rest/v1/rpc/medar_prom_inspect_v1' ||
        url===env.SUPABASE_URL+'/rest/v1/rpc/medar_prom_stage_v1')
      return Response.json(rpc.data,{status:rpc.status??200});
    if (url.startsWith(env.SUPABASE_URL+'/rest/v1/medar_prom_import_batches?')) {
      if (latestFailure) return Response.json(latestFailure.data,{status:latestFailure.status});
      const params=new URL(url).searchParams;
      const scoped=batches.filter(r=>params.get('created_by')==='eq.'+r.created_by && params.get('state')==='eq.'+r.state);
      return Response.json(scoped.sort((a,b)=>b.created_at.localeCompare(a.created_at)||b.id.localeCompare(a.id)).slice(0,1));
    }
    throw new Error('unexpected outbound request');
  });
  const hit=async (action='inspect',body={payload},headers={},method='POST')=>{
    const req={url:'/api/medar-prom-staging?action='+action,method,body,headers:{
      origin:site,host:'medarstore.vercel.app','content-type':'application/json',cookie:'__Host-medar-session=test.user.owner',...headers}};
    const res={headers:{},setHeader(k,v){this.headers[k]=v},end(raw){this.body=JSON.parse(raw);}};
    await handler(req,res);
    assert.equal(res.headers['Cache-Control'],'private, no-store');
    return res;
  };
  return {hit,calls,snapshot,auth:value=>auth=value,rpc:value=>rpc=value,
    batches:value=>batches=value,latestFailure:value=>latestFailure=value};
}

test('canonical production only, optional stop and method guard',async()=>{
  const off=fixture({MEDAR_PROM_STAGING_DISABLED:'true'});
  assert.equal((await off.hit()).statusCode,404);
  assert.equal(off.calls.length,0);
  const preview=fixture({VERCEL_ENV:'preview'});
  assert.equal((await preview.hit()).statusCode,404);
  assert.equal(preview.calls.length,0);
  const f=fixture();
  assert.equal((await f.hit('inspect',undefined,{host:'preview.vercel.app'})).statusCode,404);
  assert.equal((await f.hit('publish',undefined,{},'GET')).statusCode,405);
  assert.equal((await f.hit('inspect',undefined,{},'GET')).statusCode,405);
  assert.equal((await f.hit('inspect&action=stage')).statusCode,404);
  assert.equal(f.calls.length,0);
});

test('only confirmed owner from allowlisted same origin; seller, guest and unconfirmed blocked',async()=>{
  const f=fixture();
  assert.equal((await f.hit('inspect',undefined,{cookie:''})).statusCode,403);
  assert.equal((await f.hit('inspect',undefined,{origin:'https://example.invalid'})).statusCode,403);
  assert.equal((await f.hit('inspect',undefined,{'content-type':'text/plain'})).statusCode,403);
  assert.equal(f.calls.length,0);
  f.auth({data:{id:seller,email_confirmed_at:'time'}});
  assert.equal((await f.hit()).statusCode,403);
  f.auth({data:{id:owner}});
  assert.equal((await f.hit()).statusCode,403);
  assert.ok(f.calls.every(c=>c.url.endsWith('/auth/v1/user')));
  const confused=fixture({MEDAR_OWNER_IDS:owner,MEDAR_SELLER_IDS:owner});
  assert.equal((await confused.hit()).statusCode,403);
});

test('inspection is separate from staging and returns only digest/state/counts',async()=>{
  const f=fixture();
  f.rpc({data:{...f.snapshot,created_by:owner,product_text:'not public'}});
  const result=await f.hit('inspect',Buffer.from(JSON.stringify({payload})));
  assert.equal(result.statusCode,200);
  assert.deepEqual(result.body,f.snapshot);
  assert.deepEqual(f.calls[1].data,{p_payload:payload});
  assert.ok(f.calls[1].url.endsWith('_inspect_v1'));
  assert.equal(f.calls[1].opts.headers.apikey,env.MEDAR_DB_SECRET_KEY);
  assert.equal(f.calls[1].opts.redirect,'error');
  assert.ok(f.calls[1].opts.signal);
});

test('stage uses the current authenticated owner and confirmed digest, handles replay',async()=>{
  const f=fixture();
  for(const created of [true,false]) {
    f.rpc({data:{...f.snapshot,batchId,created}});
    const stage=await f.hit('stage',{payload,confirmDigest:digest});
    assert.equal(stage.statusCode,created?201:200);
    assert.deepEqual(stage.body,{...f.snapshot,batchId,created});
  }
  assert.ok(f.calls[1].url.endsWith('_stage_v1'));
  assert.deepEqual(f.calls[1].data,{p_payload:payload,p_digest:digest,p_owner:owner});
  assert.equal((await f.hit('stage',{payload})).statusCode,400);
  assert.equal((await f.hit('stage',{payload,confirmDigest:digest,owner:seller})).statusCode,400);
});

test('rejects oversized, unredacted or malformed requests before staging and never echoes upstream errors',async()=>{
  const f=fixture();
  assert.equal((await f.hit('inspect',{payload},{'content-length':String(3*1024*1024)})).statusCode,413);
  assert.equal((await f.hit('inspect','x'.repeat(3*1024*1024))).statusCode,413);
  assert.equal((await f.hit('inspect',{payload:{...payload,privateNotes:'not allowed'}})).statusCode,400);
  assert.equal((await f.hit('inspect','{bad')).statusCode,400);
  assert.ok(f.calls.every(c=>c.url.endsWith('/auth/v1/user')));
  for(const [code,expected] of [[409,'preview_changed'],[422,'invalid_catalog'],[500,'unavailable']]) {
    f.rpc({status:code,data:{message:'do not echo source content'}});
    assert.deepEqual((await f.hit('stage',{payload,confirmDigest:digest})).body,{error:expected});
  }
  f.rpc({data:{...f.snapshot,batchId,created:true,state:'published'}});
  assert.equal((await f.hit('stage',{payload,confirmDigest:digest})).statusCode,503);
});

test('projection copies existing UA source data, not raw export, RU text, flags granting publication or SKU guesses',()=>{
  const duplicate={...product,promId:'2',sourceUrl:'https://medar.prom.ua/p2-product.html',sourceSku:'same',
    descriptionRu:'not in UA staging',suggestedInventorySku:'do not fill',note:'private',availability:'yes',quantity:42};
  const draft=fromPreview({...preview,source:{...preview.source,filename:'not persisted'},stats:{productCount:3,categoryCount:1},
    products:[duplicate,{...product,sourceSku:'same'}, {...product,promId:'3',sourceUrl:'https://medar.prom.ua/p3-product.html'}]});
  assert.equal(draft.products.length,3);
  assert.deepEqual(draft.products.map(x=>x.sourceSku),['same','same',null]);
  assert.equal(draft.sourceSha256,sourceSha256);
  const encoded=JSON.stringify(draft);
  for(const key of ['descriptionRu','suggestedInventorySku','note','availability','quantity','filename','publicationStatus','approvalRequired'])
    assert.ok(!encoded.includes('"'+key+'"'));
  assert.throws(()=>fromPreview({...preview,publicationStatus:'approved'}),/invalid preview/);
});

const latestRow={id:batchId,digest,state:'draft',product_count:316,category_count:60,
  created_at:'2026-12-17T11:20:00.190316+00:00',created_by:owner,source_sha256:'private-not-for-response'};

test('latest allows absent Origin for a normal same-origin GET but requires canonical host and owner',async()=>{
  const f=fixture();
  const get=(headers={})=>f.hit('latest',undefined,{origin:undefined,...headers},'GET');
  assert.equal((await get({origin:'https://example.invalid'})).statusCode,403);
  assert.equal((await get({origin:''})).statusCode,403);
  assert.equal((await get({'sec-fetch-site':'cross-site'})).statusCode,403);
  assert.equal((await get({host:'other.vercel.app'})).statusCode,404);
  assert.equal((await get({cookie:''})).statusCode,403);
  assert.equal(f.calls.length,0);
  f.auth({data:{id:seller,email_confirmed_at:'time'}});
  assert.equal((await get()).statusCode,403);
  assert.ok(f.calls.every(c=>c.url.endsWith('/auth/v1/user')));
  f.auth({data:{id:owner,email_confirmed_at:'time'}});
  assert.deepEqual((await get()).body,{state:'empty'});
  assert.deepEqual((await get({origin:site})).body,{state:'empty'});
  assert.equal((await f.hit('latest')).headers.Allow,'GET');
  assert.equal((await f.hit('latest&created_by='+otherOwner,undefined,{},'GET')).statusCode,404);
});

test('latest picks the newest retained private batch for every verified owner, no cache or product data',async()=>{
  const f=fixture({MEDAR_OWNER_IDS:owner+','+otherOwner});
  const older={...latestRow,id:'33333333-3333-4333-8333-333333333331',created_at:'2026-12-17T11:18:00Z'};
  const newerFromOther={...latestRow,id:'33333333-3333-4333-8333-333333333339',
    created_at:'2026-12-17T11:21:00Z',created_by:otherOwner};
  f.batches([older,newerFromOther,latestRow]);
  const latest=()=>f.hit('latest',undefined,{origin:undefined},'GET');
  for (let reopen=0;reopen<2;reopen++) {
    const returned=await latest();
    assert.equal(returned.statusCode,200);
    assert.equal(returned.headers.Vary,'Cookie, Origin');
    assert.deepEqual(returned.body,{state:'draft',batchId,digest,productCount:316,
      categoryCount:60,createdAt:latestRow.created_at});
  }
  const scoped=f.calls.find(c=>c.url.includes('/medar_prom_import_batches?'));
  assert.deepEqual(Object.fromEntries(new URL(scoped.url).searchParams),{
    select:'id,digest,state,product_count,category_count,created_at,published_at',created_by:'eq.'+owner,
    state:'eq.draft',order:'created_at.desc,id.desc',limit:'1'
  });
  assert.equal(scoped.opts.method,'GET');
  assert.equal(scoped.data,null);
  assert.equal(scoped.opts.redirect,'error');
  assert.ok(scoped.opts.signal);
  f.auth({data:{id:otherOwner,email_confirmed_at:'time'}});
  assert.equal((await latest()).body.batchId,newerFromOther.id);
  f.batches([latestRow,older]);
  assert.deepEqual((await latest()).body,{state:'empty'});
  assert.ok(f.calls.every(c=>(c.opts.method||'GET')==='GET'));
});

test('latest fails closed on missing migration, malformed rows or unexpected upstream response',async()=>{
  const f=fixture();
  const get=()=>f.hit('latest',undefined,{origin:undefined},'GET');
  f.latestFailure({status:404,data:{message:'schema has no table'}});
  assert.deepEqual((await get()).body,{error:'unavailable'});
  f.latestFailure({status:200,data:{state:'draft'}});
  assert.equal((await get()).statusCode,503);
  f.latestFailure({status:200,data:[null]});
  assert.equal((await get()).statusCode,503);
  f.latestFailure({status:200,data:[{...latestRow,product_count:'316'}]});
  assert.equal((await get()).statusCode,503);
  f.latestFailure({status:200,data:[{...latestRow,created_at:'not a timestamp'}]});
  assert.equal((await get()).statusCode,503);
  f.latestFailure({status:200,data:[latestRow,latestRow]});
  assert.equal((await get()).statusCode,503);
});
