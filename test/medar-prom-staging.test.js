'use strict';
const assert=require('node:assert/strict');
const {test}=require('node:test');
const {handlerFactory}=require('../api/medar-prom-staging');
const {fromPreview}=require('../server/medar-prom-staging');
const owner='11111111-1111-4111-8111-111111111111';
const seller='22222222-2222-4222-8222-222222222222';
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
  const handler=handlerFactory({...env,...patch},async(url,opts)=>{
    calls.push({url,opts,data:opts.body ? JSON.parse(opts.body) : null});
    if (url===env.SUPABASE_URL+'/auth/v1/user') return Response.json(auth.data,{status:auth.status??200});
    if (url===env.SUPABASE_URL+'/rest/v1/rpc/medar_prom_inspect_v1' ||
        url===env.SUPABASE_URL+'/rest/v1/rpc/medar_prom_stage_v1')
      return Response.json(rpc.data,{status:rpc.status??200});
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
  return {hit,calls,snapshot,auth:value=>auth=value,rpc:value=>rpc=value};
}

test('canonical production only, optional stop and no publish route',async()=>{
  const off=fixture({MEDAR_PROM_STAGING_DISABLED:'true'});
  assert.equal((await off.hit()).statusCode,404);
  assert.equal(off.calls.length,0);
  const preview=fixture({VERCEL_ENV:'preview'});
  assert.equal((await preview.hit()).statusCode,404);
  assert.equal(preview.calls.length,0);
  const f=fixture();
  assert.equal((await f.hit('inspect',undefined,{host:'preview.vercel.app'})).statusCode,404);
  assert.equal((await f.hit('publish')).statusCode,404);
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
