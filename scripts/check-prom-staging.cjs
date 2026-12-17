'use strict';
// Optional: MEDAR_PROM_PREVIEW_FIXTURE=/private/preview.json runs the same suite
// against the actual redacted source. Never connects to a remote service.
const {PGlite}=require('@electric-sql/pglite');
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {readFileSync}=require('node:fs');
const {join}=require('node:path');
const {fromPreview}=require('../server/medar-prom-staging');
const {handlerFactory}=require('../api/medar-prom-staging');
const root=join(__dirname,'..','supabase','migrations');
const owner='11111111-1111-4111-8111-111111111111';
const input=process.env.MEDAR_PROM_PREVIEW_FIXTURE;
const sourceSha256='a'.repeat(64);
const seo={sourceTitleUk:null,sourceDescriptionUk:null};
const fixtures={
  schemaVersion:1,sourceSha256,
  categories:Array.from({length:60},(_,i)=>({promId:String(i+1),parentPromId:i?String(i):null,
    sourceRow:i+2,nameUk:'Категорія '+i,introUk:i===0?'Початок\nДва рядки':null,outroUk:null,
    imageUrl:i===1?'https://images.prom.ua/1_photo.jpg':null,sourceSeo:seo,reviewFlags:[]})),
  products:Array.from({length:316},(_,i)=>({promId:String(i+1),categoryPromId:String(i%60+1),sourceRow:i+2,
    sourceUrl:'https://medar.prom.ua/p'+(i+1)+'-fixture.html',sourceSku:i===1||i===2?'duplicate':null,
    sourceVariantGroupId:i===2?'42':null,nameUk:'Товар '+i,descriptionUk:i?'':'Опис\nРядок 2',
    priceMinor:i===1?510000:300,currency:'UAH',salesUnit:i%3===0?'kilogram':'piece',
    declaredSalesUnit:i%3===0?'кг':'шт.',imageUrls:i%2===0?['https://images.prom.ua/2_photo.jpg']:[],
    characteristics:i===0?[{name:'Вага',unit:'г',value:'350'}]:[],
    sourceSeo:i===0?{sourceTitleUk:'Початковий заголовок',sourceDescriptionUk:null}:seo,reviewFlags:[]}))
};
const fixture=input ? fromPreview(JSON.parse(readFileSync(input,'utf8'))) : fixtures;
const options={timeout:45000};
const sql=f=>readFileSync(join(root,f+'.sql'),'utf8');

test('Prom import isolated PostgreSQL',options,async t=>{
  const db=new PGlite();
  t.after(()=>db.close());
  await db.exec('create role anon;create role authenticated;create role service_role bypassrls;');
  await db.exec(sql('202612170001_catalog_comments'));
  await db.exec("insert into medar_product_comments(product_id,display_name,body) values ('nuts-mix','Тест','Початковий відгук');");
  await db.exec('create table existing_stock(quantity integer); insert into existing_stock values (42);');
  await db.exec('create view storefront_products as select * from medar_products where published;');
  const scalar=async (query,args=[]) => (await db.query('select ('+query+') as value',args)).rows[0].value;
  const preexisting=async()=>({
    products:await scalar('select jsonb_agg(p order by p.id) from storefront_products p'),
    reviews:await scalar('select jsonb_agg(r order by r.id) from medar_product_comments r'),
    stock:await scalar('select quantity from existing_stock'),
    view:await scalar("select pg_get_viewdef('storefront_products'::regclass)")
  });
  const prior=await preexisting();
  await db.exec(sql('202612170013_prom_import_staging'));
  assert.deepEqual(await preexisting(),prior);
  const inspect=(data=fixture)=>scalar('select medar_prom_inspect_v1($1::jsonb)',[JSON.stringify(data)]);
  const stage=(digest,data=fixture,id=owner)=>scalar('select medar_prom_stage_v1($1::jsonb,$2,$3)',
    [JSON.stringify(data),digest,id]);
  const count=table=>scalar('select count(*)::int from '+table);
  let first,digest,batchId;

  await t.test('RLS and grants: no guest/user calls; no service-role direct writes',async()=>{
    for (const role of ['anon','authenticated']) {
      await db.exec('set role '+role);
      for(const table of ['medar_prom_import_batches','medar_prom_category_drafts','medar_prom_product_drafts'])
        await assert.rejects(count(table),{code:'42501'});
      await assert.rejects(inspect(),{code:'42501'});
      await assert.rejects(stage('b'.repeat(64)),{code:'42501'});
      await db.exec('reset role');
    }
    await db.exec('set role service_role');
    await assert.rejects(db.exec("update medar_prom_product_drafts set data='{}'"),{code:'42501'});
    await assert.rejects(db.exec("delete from medar_prom_product_drafts"),{code:'42501'});
    await assert.rejects(db.exec("insert into medar_prom_product_drafts(batch_id,prom_id,category_prom_id,data) values (null,'1','1','{}')"),{code:'42501'});
  });

  await t.test('read-only inspection reports exact full catalog; invalid digest or owner cannot write',async()=>{
    first=await inspect();
    digest=first.digest;
    assert.match(digest,/^[a-f0-9]{64}$/);
    assert.deepEqual(first,{digest,state:'draft',productCount:316,categoryCount:60});
    assert.equal(await count('medar_prom_import_batches'),0);
    await assert.rejects(stage(digest,fixture,null),{code:'PT403'});
    await assert.rejects(stage('b'.repeat(64)),{code:'PT409'});
    assert.equal(await count('medar_prom_import_batches'),0);
  });

  await t.test('atomically stage all fields once; copy order/file fingerprint changes do not duplicate',async()=>{
    const saved=await stage(digest);
    batchId=saved.batchId;
    assert.deepEqual(saved,{...first,batchId,created:true});
    const retry=await stage(digest);
    assert.deepEqual(retry,{...saved,created:false});
    const reordered={...fixture,sourceSha256:'b'.repeat(64),
      categories:[...fixture.categories].reverse().map((x,i)=>({...x,sourceRow:i+2})),
      products:[...fixture.products].reverse().map((x,i)=>({...x,sourceRow:i+2}))};
    assert.equal((await inspect(reordered)).digest,digest);
    assert.deepEqual(await stage(digest,reordered),retry);
    assert.equal(await count('medar_prom_import_batches'),1);
    assert.equal(await count('medar_prom_category_drafts'),60);
    assert.equal(await count('medar_prom_product_drafts'),316);
    for (const [table,items] of [['medar_prom_category_drafts',fixture.categories],['medar_prom_product_drafts',fixture.products]]) {
      const byId = new Map(items.map(row=>[row.promId,row]));
      const {rows}=await db.query('select prom_id,state,data from '+table+' where batch_id=$1',[batchId]);
      for(const row of rows) {
        assert.equal(row.state,'draft');
        assert.deepEqual(row.data,byId.get(row.prom_id));
      }
    }
    assert.equal(await scalar("select count(*)::int from medar_prom_product_drafts where source_sku is null or source_sku=''"),
      fixture.products.filter(p=>!p.sourceSku).length);
    const counts=new Map();
    for (const p of fixture.products) if(p.sourceSku) counts.set(p.sourceSku,(counts.get(p.sourceSku)||0)+1);
    assert.equal(await scalar("select count(*)::int from (select source_sku from medar_prom_product_drafts where source_sku is not null and source_sku<>'' group by source_sku having count(*)>1) b"),
      [...counts.values()].filter(n=>n>1).length);
  });

  await t.test('forbidden columns, active metadata, bad relationships and duplicate IDs fail without writes',async()=>{
    const p=fixture.products[0], c=fixture.categories[0];
    const changedProduct=x=>({...fixture,products:[x,...fixture.products.slice(1)]});
    for (const malformed of [
      {...fixture,notes:'not permitted'},
      changedProduct({...p,availability:true}),changedProduct({...p,quantity:10}),
      changedProduct({...p,state:'published'}),changedProduct({...p,sourceSeo:'invalid'}),
      changedProduct({...p,descriptionUk:'<em>Rich HTML is not allowed</em>'}),
      changedProduct({...p,imageUrls:['https://example.invalid/img.jpg']}),
      changedProduct({...p,sourceUrl:'https://medar.prom.ua/p000-wrong-ref.html'}),
      changedProduct({...p,categoryPromId:'999999999999999999999999'}),
      {...fixture,categories:[{...c,parentPromId:c.promId},...fixture.categories.slice(1)]},
      {...fixture,products:[...fixture.products,p]},
      {...fixture,categories:[...fixture.categories,c]}
    ]) await assert.rejects(stage(digest,malformed),{code:'PT422'});
    assert.equal(await count('medar_prom_import_batches'),1);
    assert.equal(await count('medar_prom_product_drafts'),316);
  });

  await t.test('changed snapshot requires new digest, then creates a separate draft; existing storefront unchanged',async()=>{
    const [p,...rest]=fixture.products, revised={...fixture,products:[{...p,nameUk:p.nameUk+' (уточнення)'},...rest]};
    await assert.rejects(stage(digest,revised),{code:'PT409'});
    const planned=await inspect(revised);
    assert.notEqual(planned.digest,digest);
    assert.notEqual((await stage(planned.digest,revised)).batchId,batchId);
    assert.equal(await count('medar_prom_import_batches'),2);
    assert.equal(await count('medar_prom_product_drafts'),632);
    await db.exec('reset role');
    assert.deepEqual(await preexisting(),prior);
    await db.exec('set role service_role');
  });

  await t.test('server transport → owner check → real SQL rejects tampering and returns replay receipt only',async()=>{
    const origin='https://medarstore.vercel.app', supabase='https://fixture.supabase.co';
    const env={VERCEL_ENV:'production',SUPABASE_URL:supabase,
       SUPABASE_PUBLISHABLE_KEY:'sb_publishable_fixture',MEDAR_OWNER_IDS:owner,MEDAR_DB_SECRET_KEY:'sb_secret_fixture'};
    const handler=handlerFactory(env,async (url,options)=>{
      if (url===supabase+'/auth/v1/user') return Response.json({id:owner,email_confirmed_at:'time'});
      const data=JSON.parse(options.body);
      if(url===supabase+'/rest/v1/rpc/medar_prom_inspect_v1') return Response.json(await inspect(data.p_payload));
      if(url===supabase+'/rest/v1/rpc/medar_prom_stage_v1') {
        try{return Response.json(await stage(data.p_digest,data.p_payload,data.p_owner));}
        catch(e){return Response.json({code:e.code},{status:e.code==='PT409'?409:422});}
      }
      throw new Error('unexpected network destination');
    });
    const request=async (action,body)=>{
      const r={setHeader(){},end(raw){this.body=JSON.parse(raw);}};
      await handler({url:'/api/medar-prom-staging?action='+action,method:'POST',body:JSON.stringify(body),
        headers:{origin,host:'medarstore.vercel.app','content-type':'application/json',cookie:'__Host-medar-session=fixture.token.owner'}},r);
      return r;
    };
    const p=await request('inspect',{payload:fixture});
    assert.equal(p.statusCode,200);assert.deepEqual(p.body,first);
    assert.equal((await request('stage',{payload:fixture,confirmDigest:'0'.repeat(64)})).statusCode,409);
    const after=await request('stage',{payload:fixture,confirmDigest:digest});
    assert.equal(after.statusCode,200);assert.deepEqual(after.body,{...first,batchId,created:false});
    assert.equal(await count('medar_prom_import_batches'),2);
  });

  await t.test('015 preserves the old private batches and grants; accepts only optional plain-text source SEO',async()=>{
    await db.exec('reset role');
    const getAcl=()=>scalar("select proacl::text from pg_proc where oid='public.medar_prom_seo_v1(jsonb)'::regprocedure");
    const acl=await getAcl();
    const checkOld=()=>scalar('select jsonb_agg(p order by p.prom_id) from medar_prom_product_drafts p where batch_id=$1',[batchId]);
    const old=await checkOld();
    for(let n=0;n<2;n++) await db.exec(sql('202612170015_prom_xlsx_seo'));
    assert.equal(await getAcl(),acl);
    assert.deepEqual(await checkOld(),old);
    assert.deepEqual(await inspect(),first);
    for(const role of ['anon','authenticated']){
      await db.exec('set role '+role);
      await assert.rejects(scalar("select medar_prom_seo_v1('{}'::jsonb)"),{code:'42501'});
      await assert.rejects(count('medar_prom_product_drafts'),{code:'42501'});
      await db.exec('reset role');
    }
    await db.exec('set role service_role');
    const valid=obj=>scalar('select medar_prom_seo_v1($1::jsonb)',[JSON.stringify(obj)]);
    assert.equal(await valid(seo),true);
    for (const value of [null,'','а'.repeat(4000)]) {
      assert.equal(await valid({...seo,sourceDescriptionRu:value}),true);
    }
    for (const value of [false,{},[],'а'.repeat(4001),'<b>text</b>','&amp;',String.fromCharCode(7)]) {
      assert.equal(await valid({...seo,sourceDescriptionRu:value}),false);
    }
    for (const value of [{...seo,stock:1},{...seo,notes:'private'},{sourceDescriptionRu:'text'}]) {
      assert.equal(await valid(value),false);
    }
  });

  await t.test('Prom XLSX SEO changes bind the digest; both texts persist only in a private draft',async()=>{
    // Optional local-only check: supply the redacted DTO produced by the browser parser.
    const xlsx=process.env.MEDAR_PROM_XLSX_FIXTURE;
    const next=xlsx ? JSON.parse(readFileSync(xlsx,'utf8')) : {
      ...fixture,products:fixture.products.map(p=>({...p,sourceSeo:{
        ...p.sourceSeo,sourceDescriptionUk:'Опис '+p.promId,sourceDescriptionRu:'Описание '+p.promId
      }}))
    };
    assert.equal(next.products.length,316);
    assert.equal(next.categories.length,60);
    const planned=await inspect(next);
    assert.notEqual(planned.digest,digest);
    const [p,...rest]=next.products;
    const change=edits=>({...next,products:[{...p,sourceSeo:{...p.sourceSeo,...edits}},...rest]});
    for(const key of ['sourceDescriptionUk','sourceDescriptionRu']) {
      const revised=change({[key]:'changed'});
      await assert.rejects(stage(planned.digest,revised),{code:'PT409'});
      await assert.rejects(stage(planned.digest,change({[key]:'<b>text</b>'})),{code:'PT422'});
    }
    await assert.rejects(stage(planned.digest,change({quantity:10})),{code:'PT422'});
    assert.equal(await count('medar_prom_import_batches'),2);
    const saved=await stage(planned.digest,next);
    assert.equal(saved.state,'draft');
    assert.equal(saved.created,true);
    assert.deepEqual(await stage(planned.digest,next),{...saved,created:false});
    const byId=new Map(next.products.map(row=>[row.promId,row]));
    const {rows}=await db.query('select prom_id,state,data from medar_prom_product_drafts where batch_id=$1',[saved.batchId]);
    assert.equal(rows.length,316);
    for(const row of rows){
      assert.equal(row.state,'draft');
      assert.deepEqual(row.data,byId.get(row.prom_id));
      assert.ok(row.data.sourceSeo.sourceDescriptionUk);
      assert.ok(row.data.sourceSeo.sourceDescriptionRu);
    }
    assert.equal(await count('medar_prom_import_batches'),3);
    await db.exec('reset role');
    assert.deepEqual(await preexisting(),prior);
  });
});
