'use strict';
const assert=require('node:assert/strict');
const {PGlite}=require('@electric-sql/pglite');
const {readFileSync}=require('node:fs');
const {join}=require('node:path');
const {test}=require('node:test');
const {handlerFactory:staging}=require('../api/medar-prom-staging');
const {handlerFactory:catalog}=require('../api/medar-prom-catalog');
const owner='11111111-1111-4111-8111-111111111111';
const other='22222222-2222-4222-8222-222222222222';
const seller='33333333-3333-4333-8333-333333333333';
const alias='730201824';
const site='https://medarstore.vercel.app',project='https://fixture.supabase.co';
const env={VERCEL_ENV:'production',SUPABASE_URL:project,SUPABASE_PUBLISHABLE_KEY:'sb_publishable_fixture',
  MEDAR_DB_SECRET_KEY:'sb_secret_fixture',MEDAR_OWNER_IDS:owner+','+other,MEDAR_SELLER_IDS:seller};
const category={promId:'40',parentPromId:null,sourceRow:2,nameUk:'Мед',introUk:null,outroUk:null,imageUrl:null,
  sourceSeo:{sourceTitleUk:null,sourceDescriptionUk:null},reviewFlags:[]};
const example={
  promId:alias,categoryPromId:'40',sourceRow:2,sourceUrl:'https://medar.prom.ua/p'+alias+'-fixture.html',
  sourceSku:'PRIVATE-SOURCE-SKU',sourceVariantGroupId:null,nameUk:'Нова назва',descriptionUk:'Опис до імпорту',
  priceMinor:10000,currency:'UAH',salesUnit:'piece',declaredSalesUnit:'шт.',imageUrls:['https://images.prom.ua/1_photo.jpg'],
  characteristics:[{name:'Вага',unit:'г',value:'350'}],
  sourceSeo:{sourceTitleUk:'Заголовок',sourceDescriptionUk:'Опис SEO',sourceDescriptionRu:'ПРИВАТНЫЙ ОПИСАНИЕ'},
  reviewFlags:['duplicate_source_sku']};
const testProduct=promId=>({...example,promId,sourceUrl:'https://medar.prom.ua/p'+promId+'-fixture.html'});
const fixture=process.env.MEDAR_PROM_XLSX_FIXTURE
  ? JSON.parse(readFileSync(process.env.MEDAR_PROM_XLSX_FIXTURE,'utf8'))
  : {schemaVersion:1,sourceSha256:'e'.repeat(64),categories:[category],products:[example,testProduct('12345'),testProduct('34567')]};
const sql=file=>readFileSync(join(__dirname,'..','supabase','migrations',file+'.sql'),'utf8');
const revise=(fn,categoryFn=(c=>c))=>({...fixture,products:fixture.products.map(fn),categories:fixture.categories.map(categoryFn)});
const request=(api,{action='',method='GET',body={},actor=owner,headers={}}={})=>{
  const res={statusCode:200,headers:{},setHeader(k,v){this.headers[k]=v},end(raw){this.body=JSON.parse(raw);}};
  return api({method,url:'/api'+(action?'?action='+action:''),body,
    headers:{host:'medarstore.vercel.app',origin:site,'content-type':'application/json',
      cookie:actor?'__Host-medar-session=actor.'+actor+'.end':'',...headers}},res).then(()=>res);
};

test('Explicit Prom publication in isolated PostgreSQL', {timeout:65000}, async t=>{
  const db=new PGlite();
  t.after(()=>db.close());
  await db.exec('create role anon;create role authenticated;create role service_role bypassrls;');
  await db.exec(sql('202612170001_catalog_comments'));
  await db.exec(`
    update medar_products set name='Відредагована горіхова суміш',description='Опис власника',price_kop=49200 where id='nuts-mix';
    insert into medar_products values('unrelated','OWN-EXISTING','Окремий товар','Не змінювати',35000,true);
    insert into medar_product_comments(product_id,display_name,body,status)
      values ('nuts-mix','Перевірка','Збережений відгук','approved');
    create table existing_stock(id text primary key, quantity integer);
    insert into existing_stock values ('nuts-mix',43),('unrelated',12);
  `);
  const scalar=async(q,args=[]) => (await db.query('select ('+q+') as item',args)).rows[0].item;
  const snapshot=async()=>({
    rows:await scalar("select jsonb_agg(p order by p.id) from medar_products p where p.id in ('nuts-mix','unrelated')"),
    reviews:await scalar("select jsonb_agg(c order by c.id) from medar_product_comments c"),
    stock:await scalar("select jsonb_agg(s order by s.id) from existing_stock s")
  });
  const before=await snapshot();
  await db.exec(sql('202612170013_prom_import_staging'));
  await db.exec(sql('202612170015_prom_xlsx_seo'));
  const ins=data=>scalar('select medar_prom_inspect_v1($1::jsonb)',[JSON.stringify(data)]);
  const stage=async(data,as=owner)=>{
    const {digest}=await ins(data);
    return scalar('select medar_prom_stage_v1($1::jsonb,$2,$3)',
      [JSON.stringify(data),digest,as]);
  };
  const pub=(batch,digest=batch.digest,by=owner)=>scalar(
    'select medar_prom_publish_v1($1,$2,$3)',[batch.batchId,digest,by]);
  const publicRows=()=>scalar('select medar_prom_catalog_v1()');
  const old=await stage(revise(x=>({...x,nameUk:x.nameUk+' (v0)'})));
  await db.exec("update medar_prom_import_batches set created_at='2026-01-01' where id='"+old.batchId+"'");
  const current=await stage(fixture);
  const fullPrivate=()=>scalar("select jsonb_agg(d order by d.prom_id) from medar_prom_product_drafts d where batch_id=$1",[current.batchId]);
  const unchangedPrivate=await fullPrivate();
  await db.exec(sql('202612170016_prom_catalog_publish'));
  await db.exec(sql('202612170016_prom_catalog_publish'));
  const marks=()=>scalar('select count(*)::integer from medar_prom_import_batches where published_at is not null');

  const transport=async(url,options)=>{
    if(url===project+'/auth/v1/user'){
      const actor=options.headers.Authorization?.split(' ')[1]?.split('.')[1] ??
        options.headers.authorization?.split(' ')[1]?.split('.')[1];
      return Response.json({id:actor,email_confirmed_at:'time'});
    }
    if(url===project+'/rest/v1/rpc/medar_prom_catalog_v1')return Response.json(await publicRows());
    if(url===project+'/rest/v1/rpc/medar_prom_publish_v1'){
      const {p_batch,p_digest,p_owner}=JSON.parse(options.body);
      try {return Response.json(await pub({batchId:p_batch,digest:p_digest},p_digest,p_owner));}
      catch(e) {return Response.json({code:e.code,message:e.message},
        {status:e.code.startsWith('PT')?Number(e.code.slice(2)):500});}
    }
    if(url.startsWith(project+'/rest/v1/medar_prom_import_batches?')){
      const params=new URL(url).searchParams,actor=params.get('created_by').slice(3);
      const {rows}=await db.query('select id,digest,state,product_count,category_count,created_at,published_at from medar_prom_import_batches where created_by=$1 order by created_at desc,id desc limit 1',[actor]);
      return Response.json(rows);
    }
    throw new Error('unexpected destination');
  };
  const storefront=catalog(env,transport), admin=staging(env,transport);
  const latest=(actor=owner)=>request(admin,{action:'latest',actor});
  const publish=(b,actor=owner)=>request(admin,{action:'publish',method:'POST',actor,
    body:{batchId:b.batchId,confirmDigest:b.digest}});

  await t.test('migration and saved drafts write nothing public; direct database use denied',async()=>{
    assert.deepEqual(await snapshot(),before);
    assert.deepEqual(await publicRows(),{categories:[],products:[]});
    assert.deepEqual((await request(storefront)).body,{categories:[],products:[]});
    assert.equal(await marks(),0);
    for(const role of ['anon','authenticated']){
      await db.exec('set role '+role);
      await assert.rejects(publicRows(),{code:'42501'});
      await assert.rejects(pub(current),{code:'42501'});
      await db.exec('reset role');
    }
    await db.exec('set role service_role');
    await assert.rejects(db.exec("insert into medar_prom_catalog_categories(id,name) values('19','Bad')"),{code:'42501'});
    await db.exec('reset role');
  });

  await t.test('public GET and private publication are method, origin, owner, latest, and digest bounded',async()=>{
    assert.equal((await request(storefront,{method:'POST'})).statusCode,405);
    assert.equal((await publish(current,seller)).statusCode,403);
    assert.equal((await publish(current,null)).statusCode,403);
    assert.equal((await publish(current,other)).statusCode,404);
    assert.equal((await publish(old)).statusCode,409);
    assert.deepEqual((await publish({...current,digest:'a'.repeat(64)})).body,{error:'preview_changed'});
    assert.equal((await request(admin,{action:'publish',method:'POST',headers:{origin:'https://different.test/'}})).statusCode,403);
    assert.equal((await request(admin,{action:'publish',method:'POST',body:{...current}})).statusCode,400);
    assert.equal((await latest()).body.state,'draft');
    assert.equal(await marks(),0);
  });

  await t.test('explicit publish creates canonical listings and keeps original review identity and owner edits',async()=>{
    const stored=await publish(current);
    assert.equal(stored.statusCode,200);assert.equal(stored.body.replayed,false);
    assert.equal(stored.body.productCount,fixture.products.length);
    assert.equal(stored.body.categoryCount,fixture.categories.length);
    assert.equal((await latest()).body.state,'published');
    assert.equal(Date.parse((await latest()).body.publishedAt),Date.parse(stored.body.publishedAt));
    assert.deepEqual((await publish(current)).body,{...stored.body,replayed:true});
    assert.equal(await marks(),1);
    assert.deepEqual(await snapshot(),before);
    assert.deepEqual(await fullPrivate(),unchangedPrivate);
    const data=(await request(storefront)).body;
    assert.equal(data.products.length,fixture.products.length);
    assert.equal(data.categories.length,fixture.categories.length);
    const byId=new Map(fixture.products.map(p=>[p.promId===alias?'nuts-mix':'prom-'+p.promId,p]));
    for(const item of data.products){
      const expected=byId.get(item.id);
      assert.ok(expected);
      assert.equal(item.categoryId,expected.categoryPromId);
      assert.equal(item.seoDescriptionUk,expected.sourceSeo.sourceDescriptionUk);
      if(item.id==='nuts-mix'){
        assert.equal(item.sku,'NUT-MIX');
        assert.equal(item.name,before.rows[0].name);
        assert.equal(item.priceMinor,before.rows[0].price_kop);
      }else{
        assert.equal(item.sku,'PROM-'+expected.promId);
        assert.equal(item.priceMinor,expected.priceMinor);
        assert.equal(item.name,expected.nameUk);
      }
      for(const key of ['sourceSeo','sourceDescriptionRu','sourceSku','sourceUrl','batchId','stock','reviewFlags'])assert.ok(!(key in item));
    }
    assert.equal(await scalar("select count(*)::integer from medar_products where id='prom-730201824'"),0);
    assert.deepEqual((await latest(other)).body,{state:'empty'});
  });

  await t.test('subsequent canonical Medar updates are reflected without re-importing',async()=>{
    const p=fixture.products.find(x=>x.promId!==alias);
    const id='prom-'+p.promId;
    await db.query('update medar_products set price_kop=87654 where id=$1',[id]);
    assert.equal((await publicRows()).products.find(x=>x.id===id).priceMinor,87654);
    await db.query('update medar_products set published=false where id=$1',[id]);
    assert.ok(!(await publicRows()).products.some(x=>x.id===id));
    await db.query('update medar_products set published=true,price_kop=$1 where id=$2',[p.priceMinor,id]);
  });

  await t.test('conflict, incompatible limits or mismatched batch roll back ALL writes',async()=>{
    const prev=await publicRows();
    const p=fixture.products.find(x=>x.promId!==alias);
    const fresh='99999999999999999';
    const bad=await stage(revise(x=>x.promId!==p.promId?x:{...x,priceMinor:100000001}));
    assert.equal((await publish(bad)).statusCode,422);
    assert.deepEqual(await publicRows(),prev);
    const role=await db.query("insert into medar_products values($1,'ME-ALREADY-EXISTING','Не замінювати','Ручний товар',79000,true)",['prom-'+fresh]);
    assert.equal(role.affectedRows,1);
    const newRow={...p,promId:fresh,sourceUrl:'https://medar.prom.ua/p'+fresh+'.html'};
    const conflict=await stage({...revise(x=>({...x,nameUk:x.nameUk+' (v2)'})),products:[...fixture.products,newRow]});
    assert.deepEqual((await publish(conflict)).body,{error:'catalog_conflict'});
    assert.deepEqual(await publicRows(),prev);
    const unrelated=await scalar('select name from medar_products where id=$1',['prom-'+fresh]);
    assert.equal(unrelated,'Не замінювати');
    assert.equal(await marks(),1);
    assert.deepEqual(await snapshot(),before);
  });
});
