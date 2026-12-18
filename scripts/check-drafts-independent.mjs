// Independent feature coverage; all operations use the disposable PostgreSQL harness.
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
export default async ({a,b,test,seed,reset,items,hash,run,get,move,name,phone})=>{
 const begin=async(n=10)=>{await a.query('truncate medar_cart_draft_lines,medar_cart_drafts');await reset();return seed(n);};
 const key=()=>hash(randomUUID());
 const held=(c,p,n,k=key(),client=key())=>run(c,'select medar_cod_draft_reserve_v1($1,$2,$3)',[k,client,items(p,n)]);
 const read=(c,k)=>run(c,'select medar_cod_draft_status_v1($1)',[k]);
 const release=(c,k)=>run(c,'select medar_cod_draft_release_v1($1)',[k]);
 const pickup=(c,p,n,d,k=key(),promo=null)=>run(c,'select medar_cod_pickup_create_v2($1,$1,$2,$3,$4,$5,0,$6)',[k,items(p,n),name,phone,promo,d]);
 const card=(c,p,n,d,k=key())=>run(c,"select medar_card_catalog_reserve_v3($1,$2,'pickup',$1,'',0,$3)",[k,items(p,n),d]);
 const postal=(c,p,n,d,k=key())=>run(c,"select medar_cod_order_v4($1,$2,'novaposhta',$1,true,null,0,$3)",[k,items(p,n),d]);
 const stock=async id=>(await run(b,'select medar_cod_pickup_stock_v2()')).adjustments.find(row=>row.productId===id);
 const buckets=async(id,r,s,i)=>assert.deepEqual(await stock(id),{productId:id,reservedUnits:r,availableUnits:s,issuedUnits:i});
 const physical=id=>run(b,'select stock_quantity_milli from medar_prom_catalog_products where product_id=$1',[id]);
 const expire=k=>a.query("update medar_cart_drafts set created_at=statement_timestamp()-interval '16 minutes',expires_at=statement_timestamp()-interval '1 minute' where token_hash=$1",[k]);
 await test('draft: real 15min, second session sees reserved/available, replay keeps deadline, no order created',async()=>{
   const p=await begin(),k=key(),client=key(),h=await held(a,p,1,k,client);
   assert.equal(h.state,'held');assert.equal(h.created,true);assert.equal(Date.parse(h.expiresAt)-Date.parse(h.serverNow),900000);
   const retry=await held(b,p,1,k,client);assert.equal(retry.created,false);assert.equal(retry.expiresAt,h.expiresAt);
   assert.equal((await read(b,k)).expiresAt,h.expiresAt);
   await buckets(p,1,9,0);assert.equal(await physical(p),10000);assert.equal((await get()).orders.length,0);
 });
 await test('last unit: two independently connected buyers compete, exactly one draft is held',async()=>{
   const p=await begin(1),x=key(),y=key(),s=await Promise.all([held(a,p,1,x),held(b,p,1,y)]);
   assert.equal(s.filter(j=>j.created===true).length,1);assert.equal(s.filter(j=>j.error==='insufficient_stock').length,1);
   await buckets(p,1,0,0);assert.equal(await physical(p),1000);
   const winning=s[0].created?x:y,losing=winning===x?y:x;
   assert.equal((await release(a,winning)).state,'released');
   assert.equal((await held(b,p,1,losing)).created,true);
   await buckets(p,1,0,0);
 });
 await test('existing owner edits/replaces/releases within original deadline; failure preserves old hold',async()=>{
   const p=await begin(2),d=key(),client=key(),v=await held(a,p,1,d,client),q=key();
   assert.equal((await held(b,p,3,q,client)).error,'insufficient_stock');
   assert.equal((await read(a,d)).state,'held');
   assert.equal((await held(b,p,2,q,client)).expiresAt,v.expiresAt);
   assert.equal((await read(a,d)).state,'released');await buckets(p,2,0,0);
   assert.equal((await release(a,q)).state,'released');assert.equal(await stock(p),undefined);
   assert.equal((await held(a,p,1,key(),client)).expiresAt,v.expiresAt);assert.equal(await physical(p),2000);
 });
 await test('expired holding releases availability without UI or cron; cannot convert stale draft',async()=>{
   const p=await begin(1),d=key();assert.equal((await held(a,p,1,d)).state,'held');
   await expire(d); assert.equal((await read(b,d)).state,'expired');
   assert.equal((await pickup(b,p,1,d)).error,'conflict');assert.equal(await stock(p),undefined);
   assert.equal((await held(b,p,1)).state,'held');assert.equal((await get()).orders.length,0);assert.equal(await physical(p),1000);
 });
 await test('same held item converts to one pickup; bad cart/promo preserve hold; cancel releases availability',async()=>{
   const p=await begin(1),d=key(),k=key();assert.equal((await held(a,p,1,d)).state,'held');
   assert.equal((await pickup(b,p,2,d)).error,'conflict');
   assert.equal((await pickup(b,p,1,d,k,'NOTAPROMO')).error,'invalid_promo');
   assert.equal((await read(a,d)).state,'held');await buckets(p,1,0,0);
   const x=await pickup(a,p,1,d,k);assert.equal(x.created,true);
   assert.equal((await read(b,d)).state,'converted'); await buckets(p,1,0,0);
   const replay=await pickup(b,p,1,d,k);assert.equal(replay.created,false);assert.equal(replay.orderNumber,x.orderNumber);
   assert.equal((await pickup(b,p,1,d)).error,'conflict');assert.equal((await card(b,p,1,d)).error,'conflict');
   const rows=(await get()).orders;assert.equal(rows.length,1);assert.equal((await release(a,d)).state,'converted');
   assert.equal((await move(rows[0].id,1,'cancel')).order.state,'cancelled');assert.equal(await stock(p),undefined);assert.equal(await physical(p),1000);
 });
 await test('confirmed pickup survives draft deadline, issuance moves allocation bucket without physical deduction',async()=>{
   const p=await begin(10),d=key(); await held(a,p,2,d);
   await pickup(a,p,2,d);await expire(d); await buckets(p,2,8,0);
   const [o]=(await get()).orders;assert.ok(o);
   assert.equal((await move(o.id,1,'ready')).order.state,'ready');
   assert.equal((await move(o.id,2,'issue')).order.state,'issued');
   await buckets(p,0,8,2);assert.equal(await physical(p),10000);
 });
 for(const [kind,method] of [['card',card],['postal',postal]])await test(kind+' handoff inherits draft deadline and never duplicates a held unit',async()=>{
   const p=await begin(1),d=key(),k=key();
   await held(a,p,1,d);
   // Simulate 14 minutes passing without changing the original timer window.
   await a.query("update medar_cart_drafts set created_at=clock_timestamp()-interval '14 minutes',expires_at=clock_timestamp()+interval '50 seconds' where token_hash=$1",[d]);
   const start=await read(a,d),original=Date.parse(start.expiresAt);
   const result=await method(a,p,1,d,k);assert.ok(!result.error,JSON.stringify(result));
   const row=kind==='card'?await run(a,'select expires_at from medar_catalog_card_holds where product_id=$1',[p]):await run(a,'select expires_at from medar_catalog_test_holds where product_id=$1',[p]);
   assert.equal(+row,original);await buckets(p,1,0,0);
   if(kind==='card'){
    assert.equal((await method(b,p,1,d,k)).error,'pending');
    assert.equal(await run(a,"select medar_card_move_v2($1,$2,'pending','https://example.invalid/fixture')",[result.reference,result.amountKop]),'pending');
   }
   const retry=await method(b,p,1,d,k);assert.ok(!retry.error,JSON.stringify(retry));
   assert.equal((await pickup(b,p,1,d)).error,'conflict');assert.equal((await held(b,p,1)).error,'insufficient_stock');
   assert.equal(await physical(p),1000);
 });
 await test('read-only owner authority: a clamped sellable count cannot reconstruct the exact reserve or physical amount',async()=>{
   const p=await begin(3);await held(a,p,2);
   // A staff inventory correction made after the lease. No checkout changes here.
   await a.query('update medar_prom_catalog_products set stock_quantity_milli=1700 where product_id=$1',[p]);
   await buckets(p,2,0,0);assert.equal(await physical(p),1700);
   await a.query('update medar_products set published=false where id=$1',[p]);
   assert.equal(await stock(p),undefined);assert.equal(await physical(p),1700);
 });
 await test('issued-only published rows carry explicit zero reserved; untouched rows are absent, not assertions of zero',async()=>{
   const p=await begin(1),d=key();await held(a,p,1,d);await pickup(a,p,1,d);
   const [o]=(await get()).orders;await move(o.id,1,'ready');await move(o.id,2,'issue');
   await buckets(p,0,0,1);assert.equal(await physical(p),1000);
   const unreserved=await seed(2);assert.equal(await stock(unreserved),undefined);
   assert.equal(await physical(unreserved),2000);
 });
 await test('public stock projection contains inventory counters only',async()=>{
   const p=await begin();await held(a,p,3);
   const row=await stock(p);assert.deepEqual(Object.keys(row).sort(),['availableUnits','issuedUnits','productId','reservedUnits']);
 });
 await begin(1);
}
