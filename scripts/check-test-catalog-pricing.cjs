'use strict';
const {PGlite} = require('@electric-sql/pglite');
const assert = require('node:assert/strict');
const {test} = require('node:test');
const {readFileSync} = require('node:fs');
const {join} = require('node:path');
const vm = require('node:vm');
const root = join(__dirname,'..');
const sql = f => readFileSync(join(root,'supabase/migrations',f+'.sql'),'utf8');

test('009 test catalog and card price reservations on disposable PostgreSQL',{timeout:30000},async t=>{
  const db = new PGlite();
  t.after(()=>db.close());
  await db.exec('create role anon; create role authenticated; create role service_role bypassrls;');
  for(const f of ['202612170001_catalog_comments','202612170006_card_sandbox','202612170007_store_settings'])
    await db.exec(sql(f));
  const scalar=async (query,args=[]) => (await db.query('select (select '+query+') as result',args)).rows[0].result;
  const key=n => n.toString(16).padStart(64,'0');
  const item=(productId,variantIndex=0,quantity=1)=>({productId,variantIndex,quantity});
  const link='https://secure.wayforpay.com/invoice/itest01234567';
  await db.exec('set role service_role');
  const legacy=await scalar('medar_card_reserve($1,$2)',[key(1),JSON.stringify([item('nuts-mix')])]);
  assert.equal(legacy.amountKop,48000);
  assert.equal(await scalar("medar_card_move($1,48000,'pending',$2)",[legacy.reference,link]),'pending');
  await db.exec('reset role');
  await db.exec(sql('202612170009_test_catalog_pricing'));
  const cart=items=>scalar('medar_test_cart($1)',[JSON.stringify(items)]);
  const quote=items=>scalar('medar_test_quote($1)',[JSON.stringify(items)]);
  const reserve=(n,items,carrier='pickup')=>scalar('medar_card_reserve_v2($1,$2,$3)',[key(n),JSON.stringify(items),carrier]);
  const delivery=(carrier,subtotal)=>scalar('medar_test_delivery($1,$2)',[carrier,subtotal]);
  const settings=sql=>db.exec('reset role; '+sql+'; set role service_role;');

  await t.test('sample price list exactly matches all 17 variants in the storefront; previous catalog untouched',async()=>{
    const context={window:{},localStorage:{getItem:()=>null}};
    vm.runInNewContext(readFileSync(join(root,'shared-data.js'),'utf8'),context);
    const products=Array.from(context.window.MedarStore.load().products).filter(p=>p.ch.site);
    assert.equal(products.length,10);
    const expected=products.flatMap(p=>Array.from(p.variants).map((v,i)=>(
      {product_id:p.id,variant_index:i,sku:p.sku,name:p.name,label:v.label,price_kop:Math.round(v.price*100)})))
      .sort((a,b)=>a.product_id < b.product_id ? -1 : a.product_id > b.product_id ? 1 : a.variant_index-b.variant_index);
    const {rows}=await db.query('select * from medar_test_prices order by product_id collate "C",variant_index');
    assert.equal(rows.length,17);
    assert.deepEqual(rows,expected);
    assert.equal(await scalar('count(*)::int from medar_products'),1);
    assert.equal(await scalar("price_kop from medar_products where id='nuts-mix'"),48000);
  });

  await t.test('no anon/authenticated access; service role cannot rewrite sample prices',async()=>{
    for (const role of ['anon','authenticated']) {
      await db.exec('set role '+role);
      await assert.rejects(db.query('select * from medar_test_prices'),{code:'42501'});
      await assert.rejects(quote([item('nuts-mix')]),{code:'42501'});
      await assert.rejects(reserve(20,[item('nuts-mix')]),{code:'42501'});
      await db.exec('reset role');
    }
    await db.exec('set role service_role');
    await assert.rejects(db.exec("update medar_test_prices set price_kop=1"),{code:'42501'});
    assert.equal(await scalar('medar_card_ready_v2()'),true);
  });

  await t.test('require canonical distinct product/variant pairs; never price browser data or partial cart',async()=>{
    for (const malformed of [null,{},[],[null],[item('nuts-mix'),item('nuts-mix')],
      [{...item('nuts-mix'),priceKop:1}],[item('nuts-mix','1')],[item('nuts-mix',1.1)],
      [item('nuts-mix',-1)],[item('nuts-mix',100)],[item('nuts-mix',0,0)],[item('nuts-mix',0,100)],
      Array.from({length:21},(_,i)=>item('nuts-mix',i))])
      assert.deepEqual(await cart(malformed),{error:'invalid'});
    for(const unsupported of [[item('nuts-mix'),item('custom-box')],[item('nuts-mix',2)],
      [item('NUTS-MIX')],[item('nuts-mix',0,99)]])
      assert.deepEqual(await quote(unsupported),{error:'unsupported_item'});
    const mixed=[item('wax-candle'),item('nuts-mix',1,2),item('nuts-mix')];
    assert.deepEqual(await cart(mixed),{items:[mixed[2],mixed[1],mixed[0]]});
    assert.equal((await quote(mixed)).amountKop,120000);
    assert.deepEqual((await quote(mixed)).lines.map(o=>o.priceKop),[48000,29500,13000]);
  });

  await t.test('test fees match pickup, configured carrier and free-delivery boundary',async()=>{
    assert.equal(await delivery('pickup',1),0);
    for (const [carrier,fee] of [['novaposhta',7000],['ukrposhta',4500]]) {
      assert.equal(await delivery(carrier,109999),fee);
      assert.equal(await delivery(carrier,110000),0);
    }
    assert.equal(await delivery('bogus',109999),null);
    assert.equal(await delivery('pickup',0),null);
    await settings('update medar_store_settings set novaposhta=false,ukrposhta=true');
    assert.deepEqual(await reserve(14,[item('nuts-mix',1)],'novaposhta'),{error:'unsupported_carrier'});
    await settings('update medar_store_settings set novaposhta=true,pickup=false');
    assert.equal(await delivery('pickup',110000),null);
    await settings('update medar_store_settings set pickup=true');
  });

  await t.test('legacy receipts stay valid; reordered replay is idempotent; carrier or quantity changes conflict',async()=>{
    assert.deepEqual(await reserve(1,[item('nuts-mix')]),{url:link});
    assert.equal((await scalar('medar_card_probe($1,null,null)',[key(1)])).status,'pending');
    const mixed=[item('nuts-mix',1,2),item('wax-candle')];
    const order=await reserve(2,mixed,'ukrposhta');
    assert.equal(order.amountKop,76500);
    assert.deepEqual(order.lines.at(-1),{name:'Доставка · Укрпошта',priceKop:4500,quantity:1});
    assert.equal((await reserve(2,mixed.slice().reverse(),'ukrposhta')).error,'pending');
    assert.equal((await reserve(2,mixed,'novaposhta')).error,'conflict');
    assert.equal((await reserve(2,[item('nuts-mix',1),item('wax-candle')],'ukrposhta')).error,'conflict');
    assert.equal(await scalar("medar_card_move($1,$2,'pending',$3)",[order.reference,order.amountKop,link]),'pending');
    assert.deepEqual(await reserve(2,mixed.slice().reverse(),'ukrposhta'),{url:link});
    assert.equal(await scalar("medar_card_move($1,$2,'paid',null)",[order.reference,order.amountKop]),'paid');
    assert.equal((await reserve(2,mixed,'ukrposhta')).error,'conflict');
  });

  await t.test('DB override and publication are authoritative, not a browser or previously seen price',async()=>{
    await settings("update medar_products set price_kop=48001 where id='nuts-mix'");
    const mixed=[item('nuts-mix',1,2),item('nuts-mix'),item('wax-candle')];
    const check=await reserve(3,mixed,'novaposhta');
    assert.equal(check.amountKop,120001);
    assert.deepEqual(check.lines.map(x=>x.priceKop),[48001,29500,13000]);
    await settings("update medar_products set published=false where id='nuts-mix'");
    assert.deepEqual(await quote(mixed),{error:'unsupported_item'});
    assert.deepEqual(await reserve(4,[item('nuts-mix',1)]),{error:'unsupported_item'});
    assert.equal((await reserve(4,[item('wax-candle')])).amountKop,13000);
    assert.deepEqual(await reserve(1,[item('nuts-mix')]),{url:link});
  });
});
