// Optional independent integration test. Creates a fresh local PostgreSQL instance only.
// With embedded-postgres (17.12.0-beta.19) installed locally, run: node scripts/check-pickup-crm-isolated.mjs
// QA_EMBEDDED_PG_MODULE may point to a local module entry; no database URL or account is accepted.
import assert from 'node:assert/strict';
import {mkdtemp,readdir,readFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {randomUUID,randomBytes,createHash} from 'node:crypto';
import net from 'node:net';
const {default:Postgres}=await import(process.env.QA_EMBEDDED_PG_MODULE || 'embedded-postgres');
const root=fileURLToPath(new URL('../',import.meta.url));
const f=await mkdtemp(path.join(tmpdir(),'medar-pickup-pg-'));
const probe=net.createServer();await new Promise(done=>probe.listen(0,'127.0.0.1',done));const port=probe.address().port;await new Promise(done=>probe.close(done));
const db=new Postgres({databaseDir:f,port,password:randomBytes(24).toString('hex'),persistent:false,autoRehydrateSymlinks:true,postgresFlags:['-h','127.0.0.1','-c','unix_socket_directories='],onLog:m=>{if(process.env.QA_PG_DEBUG)console.error(String(m).trim())},onError:e=>console.error(String(e).trim())});
let clients=[],success=0,failures=[];
async function test(name,body){try{await body();console.log('PASS',name);success++}catch(e){failures.push(name);console.error('FAIL',name,e.message);}}
async function add(){const c=db.getPgClient('postgres','127.0.0.1');await c.connect();clients.push(c);return c;}
const hash=s=>createHash('sha256').update(s).digest('hex');
const items=(p,n=1)=>JSON.stringify([{productId:p,variantIndex:0,quantity:n}]);
const staff=randomUUID(),name='Тест Покупець',phone='+380500000000';
const run=async(c,q,args=[])=>{const res=await c.query(q,args);return res.rows?.[0]&&Object.values(res.rows[0])[0];};
let serial=0;
try{
 await db.initialise();await db.start();const a=await add(),b=await add();
 await a.query('create role anon;create role authenticated;create role service_role bypassrls');
 await a.query(`create schema storage; create table storage.buckets(id text primary key,name text,public boolean,file_size_limit bigint,allowed_mime_types text[]); create table storage.objects(id uuid,bucket_id text,name text);`);
 const dir=path.join(root,'supabase/migrations'),migrations=(await readdir(dir)).filter(x=>x.endsWith('.sql')).sort();
 for(const m of migrations.filter(m=>!m.includes('confirmed_stock'))){try{await a.query(await readFile(path.join(dir,m),'utf8'));}catch(e){throw new Error(m+': '+e.message,{cause:e});}}
 console.log('PASS fresh migration chain',migrations.length,'on',await run(a,'show server_version'));
 for(const fixture of ['checkout-order-v2.sql','shared-card.sql','catalog-sandbox-cart.sql','card-orders-read.sql','customer-history.sql','repeat-quote.sql','owner-stock-snapshot.sql','shared-contact-inbox.sql']){
  await test('prior contract: '+fixture,async()=>{try{await a.query(await readFile(path.join(root,'test/sql',fixture),'utf8'));}finally{await a.query('rollback');}});
 }
 async function seed(n=10){const numeric=String(912000+(++serial)),id='prom-'+numeric;
  await a.query('insert into medar_prom_catalog_categories(id,name) values ($1,$2)',[numeric,id]);
  await a.query("insert into medar_products(id,sku,name,price_kop,published) values ($1,$1,$1,48000,true)",[id]);
  await a.query("insert into medar_prom_catalog_products(prom_id,product_id,category_id,sales_unit,declared_sales_unit,image_urls,characteristics,stock_quantity_milli,purchase_cost_minor) values($1,$2,$1,'piece','шт','[]','[]',$3,20000)",[numeric,id,n*1000]);return id;}
 async function reset(){ // resets only the isolated, synthetic ledger in the ephemeral database
  await a.query('truncate medar_pickup_events,medar_pickup_lines,medar_pickup_orders,medar_catalog_test_holds,medar_cod_receipt_details,medar_cod_tests,medar_catalog_card_holds,medar_catalog_card_receipts,medar_card_tests cascade');
 }
 await a.query("update medar_payment_settings set mode='sandbox' where id=1;update medar_store_settings set pickup=true,novaposhta=true where id=1");
 const create=(c,p,n,h=hash(randomUUID()),digest=h)=>run(c,'select medar_cod_pickup_create_v1($1,$2,$3,$4,$5,null,0)',[h,digest,items(p,n),name,phone]);
 const cod=(c,p,n,h=hash(randomUUID()))=>run(c,"select medar_cod_order_v3($1,$2,'novaposhta',$1,true,null,0)",[h,items(p,n)]);
 const card=(c,p,n,h=hash(randomUUID()))=>run(c,"select medar_card_catalog_reserve_v2($1,$2,'pickup',$1,'',0)",[h,items(p,n)]);
 const get=()=>run(a,'select medar_cod_pickup_list_v1(null)');
 const move=(id,rev,act)=>run(a,'select medar_cod_pickup_transition_v1($1,$2,$3,$4)',[id,rev,act,staff]);
 const available=(id)=>run(a,"select medar_pickup_units_v1(product_id,stock_quantity_milli) from medar_prom_catalog_products where product_id=$1",[id]);
 await test('independent sessions, immutable snapshot, exact retry and release',async()=>{await reset();const p=await seed();const h=hash('first');
  const t=await create(a,p,2,h);assert.equal(t.created,true);assert.equal((await create(b,p,2,h)).created,false);
  assert.equal((await create(b,p,1,h,hash('changed'))).error,'conflict');
  const {orders}=await run(b,'select medar_cod_pickup_list_v1(null)');
  assert.equal(orders.length,1);const [o]=orders;assert.equal(o.number,t.orderNumber);assert.equal(o.totalMinor,96000);assert.equal(o.recipient.phone,phone);assert.equal(o.lines[0].quantity,2);
  assert.equal(o.paymentState,'unpaid');assert.equal(o.mode,'sandbox');assert.equal(o.lines[0].costMinor,undefined);assert.equal(await available(p),8);
  await a.query('update medar_products set price_kop=12999 where id=$1',[p]);assert.equal((await get()).orders[0].totalMinor,96000);
  assert.equal((await move(o.id,1,'cancel')).order.state,'cancelled');assert.equal((await move(o.id,1,'cancel')).order.events.length,2);
  assert.equal(await available(p),10);assert.equal((await create(b,p,2,h)).created,false);assert.equal(await available(p),10);
 });
 await test('ready → issue exactly once, independent payment, no stock mutation in sandbox',async()=>{await reset();const p=await seed();
  await create(a,p,2);const o=(await get()).orders[0];assert.equal((await move(o.id,1,'issue')).error,'conflict');
  assert.equal((await move(o.id,1,'ready')).order.state,'ready');assert.equal((await move(o.id,1,'cancel')).error,'conflict');
  const v=await move(o.id,2,'issue');assert.equal(v.order.state,'issued');assert.equal(v.order.paymentState,'unpaid');
  assert.equal((await move(o.id,2,'issue')).order.events.length,3);assert.equal(await available(p),8);
  assert.equal(await run(a,'select stock_quantity_milli from medar_prom_catalog_products where product_id=$1',[p]),10000);
 });
 await test('two concurrent buyers for last jar in distinct PostgreSQL sessions',async()=>{await reset();const p=await seed(1);
  const results=await Promise.all([create(a,p,1),create(b,p,1)]);
  assert.equal(results.filter(x=>x.created).length,1);assert.equal(results.filter(x=>x.error==='insufficient_stock').length,1);assert.equal(await available(p),0);
 });
 for(const [label,other] of [['card',card],['delivery',cod]]){
  await test('pickup first blocks '+label+' for last jar',async()=>{await reset();const p=await seed(1);assert.equal((await create(a,p,1)).created,true);assert.equal((await other(b,p,1)).error,'insufficient_stock')});
  await test(label+' first blocks pickup for last jar',async()=>{await reset();const p=await seed(1);const reserve=await other(a,p,1);assert.ok(reserve.created||reserve.reference);assert.equal((await create(b,p,1)).error,'insufficient_stock')});
 }
 await test('uncompleted card checkout: at most 15m, no refresh on retry, expiry releases without browser',async()=>{await reset();const p=await seed(1),h=hash('hold');
  const res=await card(a,p,1,h);assert.ok(res.reference);
  const meta=await a.query('select h.expires_at,t.created_at from medar_catalog_card_holds h join medar_card_tests t using(reference) where h.product_id=$1',[p]);const {expires_at,created_at}=meta.rows[0];
  // Timestamps are generated independently within the same transaction; allow 1s of clock skew.
  assert.ok(expires_at-created_at<=901000 && expires_at-created_at>0,'hold duration_ms='+String(expires_at-created_at));
  await card(b,p,1,h);assert.deepEqual(await run(a,'select expires_at from medar_catalog_card_holds where product_id=$1',[p]),expires_at);
  await a.query("update medar_catalog_card_holds set expires_at=clock_timestamp()-interval '1 second' where product_id=$1",[p]);
  assert.equal(await available(p),1);assert.equal((await create(b,p,1)).created,true);
 });
 await test('030 returns only the owned original pending deadline, no legacy, no grant to browsers',async()=>{
  await reset();const p=await seed(2), h=hash('clock'), other=hash('different'), q=await card(a,p,1,h);
  const receipt=key=>run(a,'select medar_card_receipt_window_v1($1)',[key]);
  assert.equal(await receipt(h),null);assert.equal(await receipt(other),null);
  assert.equal(await run(a,"select medar_card_move_v2($1,$2,'pending','https://example.invalid/test')",[q.reference,q.amountKop]),'pending');
  assert.equal((await receipt(h)).toISOString(),new Date(q.deadline).toISOString());
  await card(b,p,1,h);assert.equal((await receipt(h)).toISOString(),new Date(q.deadline).toISOString());
  for(const role of ['anon','authenticated','service_role'])assert.equal(await run(a,"select has_function_privilege($1,'medar_card_receipt_window_v1(text)','execute')",[role]),role==='service_role');
  assert.equal(await run(a,"select medar_card_move_v2($1,$2,'paid',null)",[q.reference,q.amountKop]),'paid');assert.equal(await receipt(h),null);
 });
 await test('expired checkout stays closed, late verified payment creates one review, no fulfillment',async()=>{await reset();const p=await seed(1),h=hash('late-card');const q=await card(a,p,1,h);assert.ok(q.reference);
  const amount=await run(a,'select amount_kop from medar_card_tests where reference=$1',[q.reference]);
  await a.query("update medar_crm_card_windows set deadline=clock_timestamp()-interval '1 second' where reference=$1",[q.reference]);
  await a.query("update medar_catalog_card_holds set expires_at=clock_timestamp()-interval '1 second' where reference=$1",[q.reference]);
  assert.equal((await card(b,p,1,h)).error,'conflict');assert.equal(await available(p),1);
  assert.equal(await run(a,"select medar_card_move_v2($1,$2,'paid',null)",[q.reference,amount+1]),null);
  assert.equal((await run(a,'select medar_cod_pickup_payment_review_v1()')).cases.length,0);
  for(let i=0;i<2;i++)assert.equal(await run(a,"select medar_card_move_v2($1,$2,'paid',null)",[q.reference,amount]),'paid');
  const review=await run(a,'select medar_cod_pickup_payment_review_v1()');assert.equal(review.cases.length,1);assert.equal(review.cases[0].amountMinor,amount);assert.equal(review.cases[0].reference,q.reference);
  assert.equal((await get()).orders.length,0);assert.equal(await available(p),1);
 });
 await test('public catalog has no customer fields, anon cannot read staff orders',async()=>{const grants=await run(a,"select has_function_privilege('anon','public.medar_cod_pickup_list_v1(bigint)','execute')");
 assert.equal(grants,false);
 const dto=JSON.stringify(await run(a,'select medar_cod_pickup_stock_v1()'));assert.ok(!dto.includes(phone)&&!dto.includes('costMinor')&&!dto.includes(name));
 });
 const {default:deliveryTests}=await import('./check-delivery-crm.mjs');await deliveryTests({a,b,test,seed,reset,items,hash,run,get,move,name,phone});
 if(process.env.QA_DRAFT_SQL==='1'){const {default:draftTests}=await import('./check-drafts-independent.mjs');await draftTests({a,b,test,seed,reset,items,hash,run,get,move,name,phone});}
 if(process.env.QA_PICKUP_BROWSER==='1'){await test('independent Chromium customer + seller / actual JS routes / actual SQL RPCs',async()=>{await reset();const p=await seed(2);const {default:browserTest}=await import('./check-pickup-browser-bridge.mjs');await browserTest(a,p,staff);});}
 await a.query(await readFile(path.join(dir,'202612260003_confirmed_stock.sql'),'utf8'));
 await test('confirmed order debits physical stock once; cancel restores and issue does not debit twice',async()=>{
  await reset();await a.query('truncate medar_cart_draft_lines,medar_cart_drafts');
  const p=await seed(3),h=hash(randomUUID()),d=hash(randomUUID()),client=hash(randomUUID());
  const physical=()=>run(a,'select stock_quantity_milli from medar_prom_catalog_products where product_id=$1',[p]);
  const held=await run(a,'select medar_cod_draft_reserve_v1($1,$2,$3)',[d,client,items(p,2)]);
  assert.equal(held.created,true);assert.equal(await physical(),3000);assert.equal(await available(p),1);
  const q='select medar_cod_pickup_create_v2($1,$1,$2,$3,$4,null,0,$5)',args=[h,items(p,2),name,phone,d];
  const first=await run(a,q,args);assert.equal(first.created,true);assert.equal(await physical(),1000);assert.equal(await available(p),1);
  assert.equal((await run(b,q,args)).created,false);assert.equal(await physical(),1000);
  const o=(await get()).orders[0];await move(o.id,1,'cancel');assert.equal(await physical(),3000);
  await move(o.id,1,'cancel');assert.equal(await physical(),3000);
  await create(a,p,1);const next=(await get()).orders[0];await move(next.id,1,'ready');await move(next.id,2,'issue');
  assert.equal(await physical(),2000);assert.equal(await available(p),2);
 });
 console.log('Independent cases:',success,'passed;',failures.length,'failed');if(failures.length)process.exitCode=1;
} catch(e){console.error('Harness error:',e??'unable to start PostgreSQL');process.exitCode=1;} finally {for(const c of clients)await c.end().catch(()=>{});if(db.process && db.process.exitCode===null)await db.stop();}
