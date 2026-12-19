-- Private metrics tested on an isolated, synthetic SQL database.
set plpgsql.check_asserts=on;
do $$
declare owner_id uuid:='10000000-1111-4111-8111-100000000001';
 requested timestamptz:='2026-03-29 13:00:00+00';
 t0 timestamptz:='2026-03-28 22:00:00+00'; t1 timestamptz:='2026-03-29 21:00:00+00';
 r0 uuid;r1 uuid;r2 uuid;r3 uuid;r4 uuid;r5 uuid;r6 uuid;
 card_ref text; o jsonb; seller jsonb; today jsonb; legacy jsonb;
 old_new bigint; old_ready bigint; old_reviews bigint;
begin
 assert has_function_privilege('service_role','medar_cod_overview_v1(int,boolean)','execute');
 assert not has_function_privilege('anon','medar_cod_overview_v1(int,boolean)','execute');
 assert not has_function_privilege('authenticated','medar_cod_overview_v1(int,boolean)','execute');
 assert not has_function_privilege('service_role','medar_overview_model_v1(int,boolean,timestamptz)','execute');
 assert medar_cod_overview_v1(31,true)->>'error'='invalid';
 assert medar_cod_overview_v1(1,null)->>'error'='invalid';
 assert (select end_at-start_at=interval '23 hours' from medar_overview_bounds_v1(1,requested));
 assert (select end_at-start_at=interval '25 hours' from medar_overview_bounds_v1(1,'2026-10-25 12:00:00+00'));
 assert (select start_day='2026-03-23' and end_day='2026-03-29' and end_at-start_at=interval '167 hours' from medar_overview_bounds_v1(7,requested));
 assert (select end_day-start_day=29 from medar_overview_bounds_v1(30,requested));
 select count(*) filter(where state='new'),count(*) filter(where state='ready') into old_new,old_ready
 from medar_pickup_orders where mode='sandbox';
 select count(*) into old_reviews from medar_product_comments where status='pending';

 insert into medar_pickup_orders(receipt_hash,request_hash,recipient_name,phone,created_at,subtotal_minor,discount_minor,state)
 values(repeat('b1',32),repeat('b2',32),'QA_PRIVATE recovery 0','+380500000801',t0-interval '1 day',1200,0,'issued') returning id into r0;
 insert into medar_pickup_orders(receipt_hash,request_hash,recipient_name,phone,created_at,subtotal_minor,discount_minor,state)
 values(repeat('b3',32),repeat('b4',32),'QA_PRIVATE recovery 1','+380500000802',t0+interval '1 hour',1200,0,'issued') returning id into r1;
 insert into medar_pickup_orders(receipt_hash,request_hash,recipient_name,phone,created_at,subtotal_minor,discount_minor,state)
 values(repeat('b5',32),repeat('b6',32),'QA_PRIVATE recovery 2','+380500000803',t0+interval '2 hours',1200,0,'issued') returning id into r2;
 insert into medar_pickup_orders(receipt_hash,request_hash,recipient_name,phone,created_at,subtotal_minor,discount_minor,state)
 values(repeat('b7',32),repeat('b8',32),'QA_PRIVATE recovery 3','+380500000804',t0+interval '3 hours',1200,0,'issued') returning id into r3;
 insert into medar_pickup_orders(receipt_hash,request_hash,recipient_name,phone,created_at,subtotal_minor,discount_minor,state)
 values(repeat('b9',32),repeat('ba',32),'QA_PRIVATE recovery 4','+380500000805',t0-interval '5 days',1200,0,'issued') returning id into r4;
 insert into medar_pickup_orders(receipt_hash,request_hash,recipient_name,phone,created_at,subtotal_minor,discount_minor,state)
 values(repeat('bb',32),repeat('bc',32),'QA_PRIVATE recovery 5','+380500000806',t0-interval '6 days',1200,0,'new') returning id into r5;
 insert into medar_pickup_orders(receipt_hash,request_hash,recipient_name,phone,created_at,subtotal_minor,discount_minor,state)
 values(repeat('bd',32),repeat('be',32),'QA_PRIVATE recovery 6','+380500000807',t0+interval '6 hours',1200,0,'ready') returning id into r6;

 insert into medar_pickup_events(order_id,revision,kind,at,staff_id) values
    (r0,2,'issued',t0,owner_id),(r0,3,'issued',t0,owner_id),
    (r1,2,'issued',t0+interval '10 hours',owner_id),(r2,2,'issued',t1,owner_id),
    (r4,2,'issued',t0-interval '2 days',owner_id),(r4,3,'issued',t0+interval '8 hours',owner_id);
 insert into medar_pickup_lines(order_id,product_id,name,quantity,unit_price_minor,sales_unit) values
    (r0,'prom-930002','Older snapshot',2,1200,'piece'),(r0,'prom-930003','Fixture Y',1,1200,'piece'),
    (r1,'prom-930002','Newer snapshot',1,1200,'piece'),(r2,'prom-930004','Outside boundary',3,1200,'piece'),
    (r3,'prom-930005','No issue event',3,1200,'piece'),(r4,'prom-930006','Old actual issue',3,1200,'piece'),
    (r5,'prom-930007','Order not issued',3,1200,'piece');
 insert into medar_pos_receipts(staff_id,request_id,request_items,lines,payment_method,total_minor,created_at)
 values(owner_id,'40000000-0000-4000-8000-000000000001','[{}]',
  '[{"productId":"prom-930002","name":"Current snapshot","salesUnit":"piece","quantity":2}]','cash',5000,t0+interval '13 hours'),
  (owner_id,'40000000-0000-4000-8000-000000000002','[{}]',
  '[{"productId":"prom-930002","name":"Other sale unit","salesUnit":"100g","quantity":1}]','card',6000,t0),
  (owner_id,'40000000-0000-4000-8000-000000000003','[{}]',
  '[{"productId":"prom-930009","name":"Outside POS","salesUnit":"piece","quantity":3}]','cash',6000,t1);

 -- Matching receipt hash must not double-count; unshared COD and orphan card must not enter created web count.
 insert into medar_cod_tests(token_hash,carrier,items,lines,subtotal_kop,delivery_kop,created_at)
 values(repeat('b3',32),'pickup','[{}]','[{}]',1200,0,t0),
       (repeat('c1',32),'ukrposhta','[{}]','[{}]',1200,4500,t0+interval '1 minute'),
       (repeat('c2',32),'novaposhta','[{}]','[{}]',1200,7000,t0+interval '1 minute'),
       (repeat('c3',32),'pickup','[{}]','[{}]',1200,0,t0+interval '1 minute'),
       (repeat('c4',32),'ukrposhta','[{}]','[{}]',1200,4500,t1);
 insert into medar_cod_receipt_details(token_hash,details_hash,shared,promo_code,subtotal_minor,discount_minor)
 select repeat(n,32),repeat('d1',32),n<>'c2','',1200,0 from unnest(array['b3','c1','c2','c3','c4']) a(n);
 insert into medar_card_tests(token_hash,items,lines,amount_kop,state,created_at)
 values(repeat('c5',32),'[]','[]',1200,'creating',t0+interval '1 hour') returning reference into card_ref;
 insert into medar_catalog_card_receipts(reference,details_hash,promo_code,discount_minor,delivery_minor,subtotal_minor)
 values(card_ref,repeat('d2',32),'',0,0,1200);
 insert into medar_card_tests(token_hash,items,lines,amount_kop,state,created_at)
 values(repeat('c6',32),'[]','[]',1200,'paid',t0+interval '2 hours');

 insert into medar_products(id,sku,name,price_kop,published) values('prom-930010','QA-930010','Review fixture',500,true);
 insert into medar_product_comments(product_id,display_name,body,status)
 values('prom-930010','QA_PRIVATE name','QA_PRIVATE pending body','pending'),
       ('prom-930010','QA_PRIVATE name','QA_PRIVATE approved body','approved');

 o:=medar_overview_model_v1(1,true,requested);
 seller:=medar_overview_model_v1(1,false,requested);
 assert o->'range'->>'startDay'='2026-03-29' and o->'range'->>'endDay'='2026-03-29';
 assert (o->'range'->>'startsAt')::timestamptz=t0 and (o->'range'->>'endsBefore')::timestamptz=t1;
 assert o->'webCreated'='{"pickupCount":5,"cardCount":1,"deliveryCount":1,"orderCount":7}'::jsonb,o::text;
 assert o->'channels'='{"issuedPickupCount":2,"recordedPosCount":2}'::jsonb,o::text;
 assert (o->'attention'->>'newPickupCount')::bigint=old_new+1 and (o->'attention'->>'readyPickupCount')::bigint=old_ready+1;
 assert (o->'attention'->>'pendingReviewCount')::bigint=old_reviews+1 and seller->'attention'->'pendingReviewCount'='null';
 assert o#-'{attention,pendingReviewCount}'=seller#-'{attention,pendingReviewCount}';
 assert o->'realRevenueMinor'='null' and o->'realProfitMinor'='null';
 assert (o->'popular')::text !~ 'QA_PRIVATE|staff|phone|reference|cost|93000[45679]';
 assert o->'popular'->0='{"productId":"prom-930002","name":"Current snapshot","salesUnit":"piece","receiptCount":3,"quantity":5}';
 assert o->'popular'->1='{"productId":"prom-930002","name":"Other sale unit","salesUnit":"100g","receiptCount":1,"quantity":1}';
 assert o->'popular'->2='{"productId":"prom-930003","name":"Fixture Y","salesUnit":"piece","receiptCount":1,"quantity":1}';
 assert jsonb_array_length(o->'popular')=3;
 assert medar_overview_model_v1(7,true,requested)->'channels'->>'issuedPickupCount'='3';
 assert medar_overview_model_v1(30,true,requested)->'channels'->>'issuedPickupCount'='3';
 assert medar_overview_model_v1(7,true,requested)->'attention'=o->'attention';
 today:=medar_cod_overview_v1(1,true);legacy:=medar_cod_order_metrics_v1();
 assert today->'range'->>'endDay'=legacy->>'day';
 assert today->'webCreated'=legacy-ARRAY['day','mode','realRevenueMinor'];
 assert medar_overview_model_v1(1,true,'2026-01-01 12:00+00')->'popular'='[]';
 -- Product catalogue constraints bound trimmed length, not raw name. The exact 200-character
 -- canonical name must stay visible when a historic authoritative POS or pickup snapshot has padding.
 update medar_pos_receipts
   set lines=jsonb_set(lines,'{0,name}',to_jsonb('  '||repeat('Ї',200)||'   '))
   where request_id='40000000-0000-4000-8000-000000000001';
 o:=medar_overview_model_v1(1,true,requested);
 assert o->'popular'->0->>'name'=repeat('Ї',200) and length(o->'popular'->0->>'name')=200;
 assert o->'popular'->0->>'quantity'='5' and o->'popular'->0->>'receiptCount'='3';
 raise notice 'overview checks: civil DST boundaries and 034 parity; exact issued versus shared POS, separate units, attention roles, zero, no PII PASS';
end $$;
