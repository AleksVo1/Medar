'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {handlerFactory}=require('../api/medar-products-admin');
const id='11111111-1111-4111-8111-111111111111';
const host='medarstore.vercel.app';
const env={VERCEL_ENV:'production',MEDAR_OWNER_IDS:id,SUPABASE_URL:'https://fixture.supabase.co',
  SUPABASE_PUBLISHABLE_KEY:'sb_publishable_fixture',MEDAR_DB_SECRET_KEY:'sb_secret_fixture'};
const patch={id:'prom-1',revision:2,name:'Мед',description:'',priceMinor:48000,
  categoryId:'10',imageUrls:[],published:true};
const row={...patch,sku:'PROM-1',salesUnit:'piece',declaredSalesUnit:'шт.',
  characteristics:[],seoTitleUk:null,seoDescriptionUk:null};
const catalog=product=>({categories:[{id:'10',parentId:null,name:'Мед'}],products:[product]});
function setup(reply,overrides={}){
 const calls=[];
 const fn=handlerFactory({...env,...overrides},async(url,opts)=>{
  if(url.endsWith('/auth/v1/user'))return Response.json({id,email_confirmed_at:'test'});
  const name=url.split('/').at(-1);const body=JSON.parse(opts.body);calls.push({name,body});
  return reply(name,body);
 });
 return {calls,async send(method='GET',body,cookie='__Host-medar-session=fixture.token.sig'){
  const res={setHeader(){},end(str){this.body=JSON.parse(str)}};
  await fn({method,url:'/api/medar-products-admin',headers:{host,origin:'https://'+host,
   'content-type':'application/json',cookie},body},res);
  return res;
 }};
}
test('owner list exposes only the allowed warehouse fields, including zero and null',async()=>{
 const f=setup(name=>{
  assert.equal(name,'medar_products_admin_list_v2');
  return Response.json(catalog({...row,stockQuantityMilli:0,costMinor:null,privateNote:'secret'}));
 });
 const r=await f.send();
 assert.equal(r.statusCode,200);assert.equal(r.body.products[0].stockQuantityMilli,0);
 assert.equal(r.body.products[0].costMinor,null);assert(!Object.hasOwn(r.body.products[0],'privateNote'));
 assert.equal((await f.send('GET',null,'')).statusCode,403);assert.equal(f.calls.length,1);
});
test('catalog can keep working before migration without pretending stock is available',async()=>{
 const f=setup(name=>name==='medar_products_admin_list_v2'?
  Response.json({code:'PGRST202'},{status:404}):Response.json(catalog(row)));
 const r=await f.send();
 assert.equal(r.statusCode,200);assert(!Object.hasOwn(r.body.products[0],'costMinor'));
 assert.deepEqual(f.calls.map(c=>c.name),['medar_products_admin_list_v2','medar_products_admin_list_v1']);
});
test('warehouse save uses versioned SQL and rejects one-sided or invalid quantities',async()=>{
 const f=setup((name,body)=>{
  assert.equal(name,'medar_product_admin_save_v2');
  assert.equal(body.p_revision,2);assert.equal(body.p_stock_milli,5000);assert.equal(body.p_cost_minor,1020);
  return Response.json({...row,revision:3,stockQuantityMilli:5000,costMinor:1020});
 });
 for(const invalid of [{stockQuantityMilli:5000},{stockQuantityMilli:-1,costMinor:0},{stockQuantityMilli:5000,costMinor:10.23}]){
  assert.equal((await f.send('PATCH',{...patch,...invalid})).statusCode,400);
 }
 const r=await f.send('PATCH',{...patch,stockQuantityMilli:5000,costMinor:1020});
 assert.equal(r.statusCode,200);assert.equal(r.body.product.costMinor,1020);assert.equal(f.calls.length,1);
});

test('seller cannot read the private warehouse regardless of an overlapping allowlist',async()=>{
 const f=setup(()=>{throw Error('seller must not reach inventory RPC')},{MEDAR_SELLER_IDS:id});
 assert.equal((await f.send()).statusCode,403);
 assert.equal(f.calls.length,0);
});
