import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
export default async ({a,b,test,seed,reset,items,hash,run,get,move,name,phone})=>{
 await test('all six COD methods: durable CRM address, fresh next lease, replay, one allocation, cancel',async()=>{
  await reset();await a.query('truncate medar_cart_draft_lines,medar_cart_drafts');
  await a.query('update medar_store_settings set novaposhta=true,ukrposhta=true,pickup=true where id=1');
  const p=await seed(10),client=hash(randomUUID());
  const methods=[['pickup',{}],...['branch','postomat','courier'].map(type=>['novaposhta',{city:'Одеса',cityRef:'city',type,point:'QA',...(type==='courier'?{building:'12'}:{})}]),...['express','standard'].map(tariff=>['ukrposhta',{city:'Одеса',cityRef:'123',tariff,point:'QA',postcode:'65123'}])];
  for(const [carrier,delivery] of methods){
   const d=hash(randomUUID()),h=hash(randomUUID());
   const lease=await run(a,'select medar_cod_draft_reserve_v1($1,$2,$3)',[d,client,items(p,1)]);
   assert.equal(lease.created,true);assert.equal(Date.parse(lease.expiresAt)-Date.parse(lease.serverNow),900000);
   const query=carrier==='pickup'?'select medar_cod_pickup_create_v2($1,$1,$2,$3,$4,null,0,$5)':'select medar_cod_delivery_create_v2($1,$1,$2,$3,$4,null,0,$5,$6,$7)';
   const args=[h,items(p,1),name,phone,d,...(carrier==='pickup'?[]:[carrier,delivery])];
   const first=await run(a,query,args),again=await run(b,query,args);
   assert.equal(first.created,true);assert.match(first.orderNumber,/^M-/);assert.equal(again.created,false);assert.equal(again.orderNumber,first.orderNumber);
   const o=(await get()).orders.find(o=>o.number===first.orderNumber);
   assert.equal(o.carrier,carrier);assert.deepEqual(o.delivery,delivery);assert.equal(o.recipient.phone,phone);
  }
  assert.equal((await get()).orders.length,6);
  const allocation=await run(a,'select medar_cod_pickup_stock_v2()');
  assert.equal(allocation.adjustments.find(x=>x.productId===p).availableUnits,4);
  const o=(await get()).orders[0];assert.equal((await move(o.id,1,'cancel')).order.state,'cancelled');
  assert.equal((await run(a,'select medar_cod_pickup_stock_v2()')).adjustments.find(x=>x.productId===p).availableUnits,5);
 });
};
