'use strict';
// Run with PGlite resolvable on NODE_PATH. Synthetic database only, no credentials.
const {PGlite}=require('@electric-sql/pglite'),assert=require('node:assert/strict'),fs=require('node:fs');
(async()=>{
  const db=new PGlite();
  try {
    await db.exec(`create role anon;create role authenticated;create role service_role;
      create table medar_pickup_orders(id int primary key,mode text,created_at timestamptz,receipt_hash text);
      create table medar_cod_tests(token_hash text primary key,created_at timestamptz,carrier text);
      create table medar_cod_receipt_details(token_hash text primary key references medar_cod_tests,shared boolean);
      create table medar_card_tests(reference int primary key,created_at timestamptz,state text);
      create table medar_catalog_card_receipts(reference int primary key references medar_card_tests);
      set timezone='America/Los_Angeles';`);
    const ddl=fs.readFileSync(require.resolve('../supabase/migrations/202612180034_order_metrics.sql'),'utf8');
    await db.exec(ddl);
    const run=async()=> (await db.query('select public.medar_cod_order_metrics_v1() as m')).rows[0].m;
    const base=await run();
    assert.equal(base.orderCount,0);assert.equal(base.realRevenueMinor,null);
    // Execute unchanged production function for the current Kyiv day.
    await db.exec(`insert into medar_pickup_orders(id,mode,created_at) values (1,'sandbox',statement_timestamp()),(2,'sandbox',statement_timestamp()-interval '2 days');
      update medar_pickup_orders set receipt_hash='same' where id=1;
      insert into medar_cod_tests values ('a',statement_timestamp(),'novaposhta'),('b',statement_timestamp(),'ukrposhta'),
        ('legacy',statement_timestamp(),'pickup'),('same',statement_timestamp(),'pickup'),
        ('private',statement_timestamp(),'novaposhta'),('untracked',statement_timestamp(),'ukrposhta');
      insert into medar_cod_receipt_details values ('a',true),('b',true),('legacy',true),('same',true),('private',false);
      insert into medar_card_tests values(1,statement_timestamp(),'reversed'),(2,statement_timestamp(),'paid');insert into medar_catalog_card_receipts values(1)`);
    assert.deepEqual(await run(),{...base,pickupCount:2,cardCount:1,deliveryCount:2,orderCount:5});
    for(const role of ['anon','authenticated','service_role']){
      const {rows}=await db.query("select has_function_privilege($1,'public.medar_cod_order_metrics_v1()','execute') as ok",[role]);
      assert.equal(rows[0].ok,role==='service_role');
    }
    // Freeze only the clock expression in a disposable function. DST Kyiv days
    // last 23/25 hours: yesterday and tomorrow boundaries never leak in.
    for(const [instant,start,end] of [
      ['2026-03-29T12:00:00Z','2026-03-28T22:00:00Z','2026-03-29T21:00:00Z'],
      ['2026-10-25T12:00:00Z','2026-10-24T21:00:00Z','2026-10-25T22:00:00Z']
    ]){
      await db.exec(ddl.replace('statement_timestamp()',"'"+instant+"'::timestamptz"));
      await db.exec("truncate medar_pickup_orders,medar_cod_tests,medar_cod_receipt_details, medar_catalog_card_receipts, medar_card_tests;");
      await db.query(`insert into medar_pickup_orders(id,mode,created_at) values (1,'sandbox',$1::timestamptz-interval '1 microsecond'),
        (2,'sandbox',$1::timestamptz),(3,'sandbox',$2::timestamptz-interval '1 microsecond'),(4,'sandbox',$2::timestamptz)`,[start,end]);
      const m=await run();assert.equal(m.orderCount,2);assert.equal(m.day,instant.slice(0,10));assert.equal(m.realRevenueMinor,null);
    }
    console.log('PASS PostgreSQL aggregate, source exclusions, roles, Kyiv 23/25-hour days and unknown revenue');
  }finally{await db.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
