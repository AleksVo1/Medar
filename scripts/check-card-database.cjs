'use strict';
// Optional, offline, disposable SQL checks. No connection string or real data.
const {PGlite} = require('@electric-sql/pglite');
const assert = require('node:assert/strict');
const {test} = require('node:test');
const {readFileSync} = require('node:fs');
const {join} = require('node:path');
const sql = file => readFileSync(join(__dirname,'../supabase/migrations',file),'utf8');

test('Medar checkout SQL in an empty, in-memory Postgres database', {timeout:30000}, async t=>{
  const db = new PGlite();
  t.after(()=>db.close());
  await db.exec('create role anon; create role authenticated; create role service_role bypassrls;');
  await db.exec(sql('202612170001_catalog_comments.sql'));
  await db.exec(sql('202612170006_card_sandbox.sql'));
  await db.exec("insert into medar_products (id,sku,name,price_kop,published) values ('other','A','A',105,true),('unpublished','B','B',200,false),('free','C','C',0,true);");
  const scalar = async (query,args=[]) => (await db.query('select (select '+query+') as value',args)).rows[0].value;
  const item = {productId:'nuts-mix',variantIndex:0,quantity:2};
  const key = n => n.toString(16).padStart(64,'0');
  const reserve = (n,items=[item]) => scalar('medar_card_reserve($1,$2)',[key(n), JSON.stringify(items)]);
  const move = (row,target,url=null) => scalar('medar_card_move($1,$2,$3,$4)',[row.reference,row.amountKop,target,url]);
  const probe = n => scalar('medar_card_probe($1,null,null)',[key(n)]);
  const link = 'https://secure.wayforpay.com/invoice/itest01234567';

  await t.test('public roles have neither direct table access nor RPC execution',async()=>{
    for (const role of ['anon','authenticated']) {
      await db.exec('set role '+role);
      await assert.rejects(scalar('count(*) from medar_card_tests'),{code:'42501'});
      await assert.rejects(reserve(1),{code:'42501'});
      await db.exec('reset role');
    }
  });
  await db.exec('set role service_role');
  await t.test('service can read published prices, not change them, and unsupported carts reserve nothing',async()=>{
    assert.equal(await scalar('medar_card_ready()'),true);
    await assert.rejects(db.exec("update medar_products set price_kop=1 where id='nuts-mix'"),{code:'42501'});
    for (const items of [[{...item,quantity:0}],[{...item,amount:1}],[null]])
      assert.deepEqual(await reserve(1,items),{error:'invalid'});
    for (const id of ['unpublished','missing','free','other'])
      assert.deepEqual(await reserve(1,[{...item,productId:id}]),{error:'unsupported_item'});
    for (const items of [[],[item,item],[{...item,quantity:6}],[{...item,variantIndex:1}]])
      assert.deepEqual(await reserve(1,items),{error:'unsupported_item'});
    await db.exec("reset role; update medar_products set published=false where id='nuts-mix'; set role service_role");
    assert.equal(await scalar('medar_card_ready()'),false);
    assert.deepEqual(await reserve(1),{error:'unsupported_item'});
    await db.exec("reset role; update medar_products set price_kop=48001,published=true where id='nuts-mix'; set role service_role");
    assert.equal(await scalar('count(*)::int from medar_card_tests'),0);
  });
  const cart = [{...item,quantity:5}];
  const row = await reserve(1,cart);
  await t.test('one request can create only once, at the exact price including kopiykas',async()=>{
    assert.equal(row.amountKop,240005);
    await db.exec("reset role; update medar_products set price_kop=48000 where id='nuts-mix'; set role service_role");
    assert.deepEqual(await reserve(1,cart),{error:'pending'});
    assert.deepEqual(await reserve(1),{error:'conflict'});
    assert.equal(await probe(1),null);
    assert.equal(await move(row,'paid'),'creating');
    assert.equal(await move(row,'pending',link),'pending');
    assert.deepEqual(await reserve(1,cart),{url:link});
    assert.equal(await scalar('count(*)::int from medar_card_tests'),1);
  });
  await t.test('unknown and mismatched receipts cannot move a row; duplicate polls are coalesced',async()=>{
    assert.equal(await probe(99),null);
    assert.equal(await scalar('medar_card_probe(null,$1,1)',[row.reference]),null);
    assert.equal(await move({...row,amountKop:1},'paid'),null);
    assert.equal((await probe(1)).check,true);
    assert.equal((await probe(1)).check,false);
    assert.equal((await scalar('medar_card_probe(null,$1,$2)',[row.reference,row.amountKop])).check,true);
  });
  await t.test('replay cannot re-open a paid link, overwrite payment or undo reversal',async()=>{
    assert.equal(await move(row,'paid'),'paid');
    assert.equal(await move(row,'paid'),'paid');
    assert.equal(await move(row,'failed'),'paid');
    assert.equal(await scalar('invoice_url from medar_card_tests'),null);
    assert.deepEqual(await reserve(1,cart),{error:'conflict'});
    assert.equal(await move(row,'reversed'),'reversed');
    assert.equal(await move(row,'paid'),'reversed');
    assert.equal(await move(row,'pending',link),'reversed');
    assert.equal((await probe(1)).status,'reversed');
  });
  await t.test('new intents are capped at six per minute and 30 per hour without blocking idempotent retry',async()=>{
    for (let i=2;i<=6;i++) assert.equal((await reserve(i)).amountKop,96000);
    assert.deepEqual(await reserve(7),{error:'rate_limit'});
    assert.deepEqual(await reserve(6),{error:'pending'});
    for (let i=7;i<=30;i++) {
      if ((i-1)%6===0) await db.exec("reset role; update medar_card_tests set created_at=now()-interval '2 minutes'; set role service_role");
      assert.equal((await reserve(i)).amountKop,96000);
    }
    await db.exec("reset role; update medar_card_tests set created_at=now()-interval '2 minutes'; set role service_role");
    assert.deepEqual(await reserve(31),{error:'rate_limit'});
  });
});
