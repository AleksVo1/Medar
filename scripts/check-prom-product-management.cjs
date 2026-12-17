'use strict';
// Isolated DB only. Optional local redacted XLSX fixture, never a live service.
const assert=require('node:assert/strict');
const {test}=require('node:test');
const {readFileSync}=require('node:fs');
const {join}=require('node:path');
const {PGlite}=require('@electric-sql/pglite');
const {handlerFactory:adminFactory}=require('../api/medar-products-admin');
const {handlerFactory:publicFactory}=require('../api/medar-prom-catalog');
const owner='11111111-1111-4111-8111-111111111111';
const seller='22222222-2222-4222-8222-222222222222';
const outsider='33333333-3333-4333-8333-333333333333';
const origin='https://medarstore.vercel.app',dbOrigin='https://fixture.supabase.co';
const env={VERCEL_ENV:'production',SUPABASE_URL:dbOrigin,SUPABASE_PUBLISHABLE_KEY:'sb_publishable_fixture',
  MEDAR_DB_SECRET_KEY:'sb_secret_fixture',MEDAR_OWNER_IDS:owner+','+seller,MEDAR_SELLER_IDS:seller};
const category={promId:'40',parentPromId:null,sourceRow:2,nameUk:'Мед',introUk:null,outroUk:null,imageUrl:null,
  sourceSeo:{sourceTitleUk:null,sourceDescriptionUk:null},reviewFlags:[]};
const item=(promId)=>({
  promId,categoryPromId:'40',sourceRow:3,sourceUrl:'https://medar.prom.ua/p'+promId+'-fixture.html',
  sourceSku:'PRIVATE-SOURCE-SKU',sourceVariantGroupId:null,nameUk:'Нова назва',descriptionUk:'Опис до імпорту',
  priceMinor:10000,currency:'UAH',salesUnit:'piece',declaredSalesUnit:'шт.',imageUrls:['https://images.prom.ua/1_photo.jpg'],
  characteristics:[{name:'Вага',unit:'г',value:'350'}],
  sourceSeo:{sourceTitleUk:'Заголовок',sourceDescriptionUk:'Опис SEO',sourceDescriptionRu:'Приватний приклад'},
  reviewFlags:['duplicate_source_sku']});
const fixture=process.env.MEDAR_PROM_XLSX_FIXTURE ?
  JSON.parse(readFileSync(process.env.MEDAR_PROM_XLSX_FIXTURE,'utf8')) :
  {schemaVersion:1,sourceSha256:'e'.repeat(64),categories:[category],
    products:[item('730201824'),item('43'),item('55')]};
const sql=f=>readFileSync(join(__dirname,'..','supabase','migrations',f+'.sql'),'utf8');
const request=(handler,body={},method='GET',actor=owner,headers={})=>{
  const res={statusCode:200,headers:{},setHeader(k,v){this.headers[k]=v},end(raw){this.body=JSON.parse(raw);}};
  return handler({method,url:'/api',body,headers:{host:'medarstore.vercel.app',origin,'content-type':'application/json',
    cookie:actor?'__Host-medar-session=actor.'+actor+'.end':'',...headers}},res).then(()=>res);
};
const selectEdit=x=>Object.fromEntries(['id','revision','name','description','priceMinor','categoryId','imageUrls','published'].map(k=>[k,x[k]]));

test('Owner manages XLSX products across devices with private optimistic revisions', {timeout:45000}, async t=>{
  const db=new PGlite();
  t.after(()=>db.close());
  const init=async files=>{for(const f of files)await db.exec(sql(f));};
  await db.exec('create role anon;create role authenticated;create role service_role bypassrls;');
  await init(['202612170001_catalog_comments','202612170013_prom_import_staging','202612170015_prom_xlsx_seo','202612170016_prom_catalog_publish']);
  await db.exec("update medar_products set name='Існуюча назва власника',description='Збережений опис' where id='nuts-mix';");
  const scalar=async(q,args=[]) => (await db.query('select ('+q+') as item',args)).rows[0].item;
  async function publish(data){
    const shape=JSON.stringify(data);
    const {digest}=await scalar('select medar_prom_inspect_v1($1::jsonb)',[shape]);
    const saved=await scalar('select medar_prom_stage_v1($1::jsonb,$2,$3)',[shape,digest,owner]);
    return scalar('select medar_prom_publish_v1($1,$2,$3)',[saved.batchId,digest,owner]);
  }
  const publication=await publish(fixture);
  assert.equal(publication.productCount,fixture.products.length);
  const mgmt='202612170017_prom_product_management';
  const publicData=()=>scalar('select medar_prom_catalog_v1()');
  const before=await publicData();
  assert.equal(before.products.length,fixture.products.length);
  const first=before.products.find(x=>x.id.startsWith('prom-')).id;
  // Historical records must retain their product foreign keys.
  await db.exec(`
    insert into medar_products values('unrelated','OTHER-EXISTING','Окремий товар','Правка не потрібна',42000,true);
    insert into medar_product_comments(product_id,display_name,body,status)
      values ('nuts-mix','Читач','Історичний відгук','approved');
    create table existing_stock(id text primary key references medar_products(id), quantity integer);
    insert into existing_stock values ('nuts-mix',43),('unrelated',12);
    create table existing_order(id text primary key, product_id text not null references medar_products(id), quantity int);
    insert into existing_order values ('old-1','nuts-mix',2);
  `);
  const immutable=async()=>({
    comments:await scalar('select jsonb_agg(c order by c.id) from medar_product_comments c'),
    stock:await scalar('select jsonb_agg(s order by s.id) from existing_stock s'),
    orders:await scalar('select jsonb_agg(o order by o.id) from existing_order o'),
    unrelated:await scalar("select to_jsonb(p) from medar_products p where id='unrelated'"),
    staging:await scalar("select jsonb_agg(d order by d.prom_id) from medar_prom_product_drafts d where d.batch_id=$1",[publication.batchId])
  });
  const untouched=await immutable();
  await init([mgmt,mgmt]);

  const queries={
    medar_products_admin_list_v1:['select medar_products_admin_list_v1()',[]],
    medar_prom_catalog_v1:['select medar_prom_catalog_v1()',[]],
    medar_product_admin_archive_v1:['select medar_product_admin_archive_v1($1,$2)',['p_id','p_revision']],
    medar_product_admin_save_v1:['select medar_product_admin_save_v1($1,$2,$3,$4,$5,$6,$7::jsonb,$8)',
      ['p_id','p_revision','p_name','p_description','p_price','p_category','p_images','p_published']]
  };
  const serviceCalls=[];
  const transport=async(url,options)=>{
    if(url===dbOrigin+'/auth/v1/user'){
      const actor=options.headers.Authorization?.split(' ')[1]?.split('.')[1];
      return Response.json({id:actor,email_confirmed_at:'fixture'});
    }
    const op=url.slice((dbOrigin+'/rest/v1/rpc/').length);
    const [query,args]=queries[op],body=JSON.parse(options.body);
    serviceCalls.push(op);
    await db.exec('set role service_role');
    try {
      return Response.json(await scalar(query,args.map(k=>k==='p_images'?JSON.stringify(body[k]):body[k])));
    } catch(e) {
      return Response.json({code:e.code,message:e.message},{status:e.code?.startsWith('PT')?Number(e.code.slice(2)):500});
    } finally {await db.exec('reset role');}
  };
  const admin=adminFactory(env,transport),pub=publicFactory(env,transport);
  const get=()=>request(admin);
  const patch=(value)=>request(admin,value,'PATCH');
  const archive=(value)=>request(admin,value,'DELETE');
  const store=()=>request(pub);
  let hidden,aliasRow;

  await t.test('Apply 017 to an existing published catalog without touching storefront, orders, reviews, balances, or drafts',async()=>{
    assert.deepEqual(await publicData(),before);
    assert.deepEqual(await immutable(),untouched);
    const visible=await get();
    assert.equal(visible.headers['Cache-Control'],'private, no-store');
    assert.equal(visible.statusCode,200);
    assert.equal(visible.body.products.length,fixture.products.length);
    assert.ok(visible.body.products.every(p=>p.revision===1&&p.published===true));
    aliasRow=visible.body.products.find(p=>p.id==='nuts-mix');
    assert.equal(aliasRow.name,'Існуюча назва власника');
    const fixturePublic=await store();
    assert.equal(fixturePublic.statusCode,200);
    assert.deepEqual(fixturePublic.body,before);
    assert.ok(fixturePublic.body.products.every(p=>!('revision' in p) && !('archivedAt' in p)));
  });

  await t.test('No direct RPC for anonymous or authenticated, owner HTTP only, no cross-site/preview mutation',async()=>{
    const start=serviceCalls.length;
    assert.equal((await request(admin,{},'GET',null)).statusCode,403);
    assert.equal((await request(admin,{},'GET',seller)).statusCode,403);
    assert.equal((await request(admin,{},'GET',outsider)).statusCode,403);
    assert.equal((await request(admin,{},'GET',owner,{origin:'https://elsewhere.test'})).statusCode,403);
    assert.equal((await request(admin,{},'GET',owner,{'sec-fetch-site':'cross-site',origin:undefined})).statusCode,403);
    assert.equal((await request(admin,{},'PATCH',owner,{origin:undefined})).statusCode,403);
    assert.equal((await request(admin,{},'DELETE',owner,{host:'preview.vercel.app'})).statusCode,404);
    assert.equal(serviceCalls.length,start);
    for(const role of ['anon','authenticated']){
      await db.exec('set role '+role);
      await assert.rejects(scalar('select medar_products_admin_list_v1()'),{code:'42501'});
      await assert.rejects(scalar('select medar_product_admin_archive_v1($1,1)',[first]),{code:'42501'});
      await db.exec('reset role');
    }
    assert.equal((await request(admin,{},'GET',owner,{origin:undefined})).statusCode,200);
  });

  await t.test('Owner shows, hides, and edits canonical product; stale and invalid writes make no changes',async()=>{
    const old=(await get()).body.products.find(p=>p.id===first);
    const cats=(await get()).body.categories;
    const edit={...selectEdit(old),name:'Назва власника',description:'Ручний опис\nБез HTML.',priceMinor:140123,
      categoryId:cats.find(c=>c.id!==old.categoryId)?.id||old.categoryId,
      imageUrls:['https://images.prom.ua/2026_fixture.png'],published:false};
    for(const invalid of [{...edit,description:'<b>Профіль</b>'},{...edit,description:'&lt;html&gt;'},
      {...edit,priceMinor:0},{...edit,imageUrls:['https://invalid.test/bad.jpg']},{...edit,stock:12}]){
      assert.equal((await patch(invalid)).statusCode,400);
    }
    assert.equal((await patch({...edit,categoryId:'999999999999'})).statusCode,422);
    const save=await patch(edit);
    assert.equal(save.statusCode,200);assert.equal(save.body.product.revision,2);
    assert.equal(save.body.product.published,false);
    assert.ok(!(await store()).body.products.some(p=>p.id===first));
    assert.equal((await patch(edit)).statusCode,409);
    assert.equal((await archive({id:first,revision:1})).statusCode,409);
    assert.deepEqual(selectEdit((await get()).body.products.find(p=>p.id===first)),{...edit,revision:2});
    const show=await patch({...edit,revision:2,published:true});
    assert.equal(show.statusCode,200);
    assert.equal((await store()).body.products.find(p=>p.id===first).priceMinor,140123);
    const hide=await patch({...edit,revision:3});
    assert.equal(hide.statusCode,200);
    hidden=hide.body.product;
  });

  await t.test('Logical delete unpublishes from both catalog readers, preserves foreign keys, and cannot be republished',async()=>{
    const del=await archive({id:'nuts-mix',revision:aliasRow.revision});
    assert.deepEqual(del.body,{id:'nuts-mix',revision:2,archived:true});
    assert.ok(!(await get()).body.products.some(p=>p.id==='nuts-mix'));
    assert.ok(!(await store()).body.products.some(p=>p.id==='nuts-mix'));
    assert.equal(await scalar("select published from medar_products where id='nuts-mix'"),false);
    assert.equal((await archive({id:'nuts-mix',revision:2})).statusCode,404);
    assert.equal((await patch({...selectEdit(aliasRow),revision:2,published:true})).statusCode,404);

    assert.equal((await publish(fixture)).replayed,true);
    const fresh={...fixture,products:fixture.products.map(item=>({...item,
      nameUk:'Оновлення '+item.promId,priceMinor:item.priceMinor+100}))};
    assert.equal((await publish(fresh)).replayed,false);
    const adminAfter=(await get()).body;
    assert.equal(adminAfter.products.length,fixture.products.length-1);
    assert.ok(!adminAfter.products.some(p=>p.id==='nuts-mix'||p.id==='prom-730201824'));
    const preserved=adminAfter.products.find(p=>p.id===first);
    assert.deepEqual(selectEdit(preserved),{...selectEdit(hidden),revision:hidden.revision+1});
    const publicAfter=(await store()).body;
    assert.equal(publicAfter.products.length,fixture.products.length-2);
    assert.ok(!publicAfter.products.some(p=>p.id==='nuts-mix'||p.id===first));
    assert.deepEqual(await immutable(),untouched);
  });
});
