'use strict';
const assert = require('node:assert/strict');
const {readFileSync,readdirSync} = require('node:fs');
const {join} = require('node:path');
const {test} = require('node:test');
const {PGlite} = require('@electric-sql/pglite');

const root = join(__dirname,'..','supabase','migrations');
const need = ['001','006','007','008','009','010','011','012','013'];
const migration = readFileSync(join(root,'202612170014_retire_demo_catalog.sql'),'utf8');
const link = 'https://secure.wayforpay.com/invoice/idfixture001';
const key = n => n.toString(16).padStart(64,'0');
const basket = (id='nuts-mix',variantIndex=0) => JSON.stringify([{productId:id,variantIndex,quantity:1}]);

async function init(t) {
  const db = new PGlite();t.after(()=>db.close());
  await db.exec('create role anon;create role authenticated;create role service_role bypassrls;');
  for (const f of readdirSync(root).sort().filter(f=>need.some(n=>f.startsWith('202612170'+n+'_'))))
    await db.exec(readFileSync(join(root,f),'utf8'));
  const scalar = async (sql,args=[]) => (await db.query('select '+sql+' as r',args)).rows[0].r;
  return {db,scalar,one:async(sql,args)=>(await db.query(sql,args)).rows[0]};
}

test('retirement keeps all historical records and dynamically gates only demo catalog rows',{timeout:30000},async t=>{
  const {db,scalar,one}=await init(t);
  await db.exec(`insert into public.medar_products(id,sku,name,description,price_kop,published)
    values ('real-product','MEDAR-REAL','Перевірений товар','Чинний опис',12000,true);
    insert into public.medar_product_comments(product_id,display_name,body,status)
    values ('nuts-mix','Перевірка','Попередній відгук','approved');
    create table public.test_stock_snapshot(item text,qty integer);
    insert into public.test_stock_snapshot values ('real-product',14),('nuts-mix',2);
    update public.medar_payment_settings set mode='sandbox',revision=16 where id=1;
    insert into public.medar_prom_import_batches(id,digest,source_sha256,product_count,category_count,created_by)
    values ('33333333-3333-4333-8333-333333333333',repeat('a',64),repeat('b',64),1,1,'11111111-1111-4111-8111-111111111111');
    insert into public.medar_prom_category_drafts(batch_id,prom_id,data)
    values ('33333333-3333-4333-8333-333333333333','1','{"promId":"1","nameUk":"Категорія"}');
    insert into public.medar_prom_product_drafts(batch_id,prom_id,category_prom_id,data)
    values ('33333333-3333-4333-8333-333333333333','2','1','{"promId":"2","nameUk":"Мед"}');`);
  await db.exec('set role service_role');
  const card=await scalar('medar_card_reserve($1,$2)',[key(1),basket()]);
  assert.equal(card.amountKop,48000);
  assert.equal(await scalar("medar_card_move($1,48000,'pending',$2)",[card.reference,link]),'pending');
  const cod=await scalar("medar_cod_create($1,'pickup',$2)",[key(2),basket('honey-acacia',1)]);
  assert.deepEqual(cod,{created:true,status:'unpaid'});
  assert.equal(await scalar('medar_card_ready()'),true);
  assert.equal(await scalar('medar_card_ready_v2()'),true);
  assert.equal(await scalar('medar_cod_ready()'),true);
  const beforeCard=(await db.query('select * from medar_card_tests')).rows;
  const beforeCod=(await db.query('select * from medar_cod_tests')).rows;
  await db.exec('reset role');
  const beforeReview=(await db.query('select * from medar_product_comments')).rows;
  const beforeStock=(await db.query('select * from test_stock_snapshot order by item')).rows;
  const promTables=['medar_prom_import_batches','medar_prom_category_drafts','medar_prom_product_drafts'];
  const beforeStage=await Promise.all(promTables.map(async name=>(await db.query('select * from '+name)).rows));
  const beforeSettings=(await db.query('select * from medar_payment_settings')).rows;
  const real=await one("select * from medar_products where id='real-product'");
  const original=await one("select * from medar_products where id='nuts-mix'");
  await db.exec(migration);
  const retired=(await db.query('select product_id,variant_index,sku,retired_at from medar_test_prices order by product_id,variant_index')).rows;
  assert.equal(retired.length,17);assert.ok(retired.every(row=>row.retired_at));
  assert.deepEqual(await one("select * from medar_products where id='nuts-mix'"),{...original,published:false});
  assert.deepEqual(await one("select * from medar_products where id='real-product'"),real);
  assert.deepEqual((await db.query('select * from medar_product_comments')).rows,beforeReview);
  assert.deepEqual((await db.query('select * from test_stock_snapshot order by item')).rows,beforeStock);
  assert.deepEqual(await Promise.all(promTables.map(async name=>(await db.query('select * from '+name)).rows)),beforeStage);
  assert.deepEqual((await db.query('select * from medar_payment_settings')).rows,beforeSettings);
  await db.exec(migration);
  assert.deepEqual((await db.query('select product_id,variant_index,sku,retired_at from medar_test_prices order by product_id,variant_index')).rows,retired);

  await db.exec('set role service_role');
  assert.deepEqual((await db.query('select * from medar_card_tests')).rows,beforeCard);
  assert.deepEqual((await db.query('select * from medar_cod_tests')).rows,beforeCod);
  for(const ready of ['medar_card_ready','medar_card_ready_v2','medar_cod_ready']) assert.equal(await scalar(ready+'()'),false);
  assert.deepEqual(await scalar('medar_test_quote($1)',[basket('honey-acacia',1)]),{error:'unsupported_item'});
  assert.deepEqual(await scalar('medar_card_reserve($1,$2)',[key(3),basket()]),{error:'unsupported_item'});
  assert.deepEqual(await scalar("medar_card_reserve_v2($1,$2,'pickup')",[key(3),basket('honey-acacia',1)]),{error:'unsupported_item'});
  assert.deepEqual(await scalar("medar_cod_create($1,'pickup',$2)",[key(3),basket('honey-acacia',1)]),{error:'unsupported_item'});
  assert.deepEqual(await scalar('medar_card_reserve($1,$2)',[key(1),basket()]),{url:link});
  assert.equal((await scalar('medar_card_probe($1,null,null)',[key(1)])).status,'pending');
  assert.equal(await scalar("medar_card_move($1,48000,'paid',null)",[card.reference]),'paid');
  assert.deepEqual(await scalar("medar_cod_create($1,'pickup',$2)",[key(2),basket('honey-acacia',1)]),{created:false,status:'unpaid'});
  assert.equal(await scalar('medar_cod_status($1)',[key(2)]),'unpaid');

  await db.exec("reset role; update medar_test_prices set retired_at=null where product_id='honey-acacia' and variant_index=1; set role service_role;");
  assert.equal(await scalar('medar_card_ready_v2()'),true);
  assert.equal(await scalar('medar_cod_ready()'),true);
  assert.equal(await scalar('medar_card_ready()'),false);
  assert.equal((await scalar("medar_card_reserve_v2($1,$2,'pickup')",[key(4),basket('honey-acacia',1)])).amountKop,31000);
});

test('retirement leaves edited public product and unrelated price rows untouched',{timeout:30000},async t=>{
  const {db,scalar,one}=await init(t);
  await db.exec(`update medar_products set description='Опис власника',price_kop=49300 where id='nuts-mix';
    insert into medar_test_prices (product_id,variant_index,sku,name,label,price_kop)
    values ('future-item',0,'FUTURE-01','Інший товар','Фасування',56000),
           ('honey-acacia',3,'NEW-ACACIA','Інша позиція','Велике фасування',65000);`);
  const edited=await one("select * from medar_products where id='nuts-mix'");
  await db.exec(migration);
  assert.deepEqual(await one("select * from medar_products where id='nuts-mix'"),edited);
  assert.equal(await scalar("(select count(*)::int from medar_test_prices where retired_at is not null)"),17);
  assert.equal(await scalar("(select count(*)::int from medar_test_prices where retired_at is null)"),2);
  await db.exec('set role service_role');
  assert.equal(await scalar('medar_card_ready()'),false);
  assert.equal(await scalar('medar_card_ready_v2()'),true);
  assert.deepEqual(await scalar('medar_test_quote($1)',[basket('nuts-mix')]),{error:'unsupported_item'});
  assert.equal((await scalar('medar_test_quote($1)',[basket('future-item')])).amountKop,56000);

  await db.exec('reset role; set role anon;');
  await assert.rejects(scalar('medar_card_ready_v2()'),{code:'42501'});
  await assert.rejects(scalar('medar_test_quote($1)',[basket('future-item')]),{code:'42501'});
});
