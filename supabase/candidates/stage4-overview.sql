-- LOCAL CANDIDATE ONLY. Requires prior confirmed shared POS schema; no migration ledger is inferred.
-- Read-only staff counters. No buyer contact/PII, live financial totals, payout, or stock changes.
begin;
create index medar_overview_pos_stamp on public.medar_pos_receipts(created_at,id);
create index medar_overview_pickup_issue_stamp on public.medar_pickup_events(at,order_id) where kind='issued';

create function public.medar_overview_bounds_v1(p_days int,p_as_of timestamptz)
returns table(start_day date,end_day date,start_at timestamptz,end_at timestamptz)
language sql stable strict set search_path='' as $$
 with day as (select (p_as_of at time zone 'Europe/Kyiv')::date as d where p_days in(1,7,30))
 select d-(p_days-1),d,(d-(p_days-1))::timestamp at time zone 'Europe/Kyiv',
   (d+1)::timestamp at time zone 'Europe/Kyiv' from day
$$;

create function public.medar_overview_model_v1(p_days int,p_owner boolean,p_as_of timestamptz)
returns jsonb language sql stable set search_path='' as $$
 with bounds as materialized (select * from public.medar_overview_bounds_v1(p_days,p_as_of)),
 -- Preserve 034 semantics: every newly created sandbox web record within the civil window, all lifecycle states.
 -- Shared legacy COD pickup is counted only if it has no canonical pickup record. Draft holds and orphan invoices aren't orders.
 cod as (
  select count(*) filter(where c.carrier='pickup') as pickups,count(*) filter(where c.carrier in('novaposhta','ukrposhta')) as deliveries
  from bounds b join public.medar_cod_tests c on c.created_at>=b.start_at and c.created_at<b.end_at
  join public.medar_cod_receipt_details r on r.token_hash=c.token_hash and r.shared
  where not exists(select from public.medar_pickup_orders o where o.receipt_hash=c.token_hash)
 ), web as (
  select (select count(*) from public.medar_pickup_orders o where mode='sandbox' and o.created_at>=b.start_at and o.created_at<b.end_at)
    +cod.pickups as pickup_count,cod.deliveries as delivery_count,
   (select count(*) from public.medar_card_tests c join public.medar_catalog_card_receipts r using(reference)
     where c.created_at>=b.start_at and c.created_at<b.end_at) as card_count
  from bounds b cross join cod
 ), issued as materialized (
  -- An order with a missing action isn't imputed from created_at. Deduplicate and use earliest real issue event.
  select e.order_id,min(e.at) as at from bounds b
  join public.medar_pickup_events e on e.kind='issued' and e.at>=b.start_at and e.at<b.end_at
  join public.medar_pickup_orders o on o.id=e.order_id and o.mode='sandbox' and o.state='issued'
  where not exists(select from public.medar_pickup_events earlier
   where earlier.order_id=e.order_id and earlier.kind='issued' and earlier.at<b.start_at)
  group by e.order_id
 ), pos as materialized (
  select o.id,o.created_at,o.lines from bounds b join public.medar_pos_receipts o
    on o.created_at>=b.start_at and o.created_at<b.end_at
 ), atoms as (
  select 'pickup:'||i.order_id::text as receipt,i.at,l.product_id,l.name,l.sales_unit,l.quantity::bigint as quantity
   from issued i join public.medar_pickup_lines l on l.order_id=i.order_id
  union all
  select 'pos:'||p.id::text,p.created_at,l.product_id,l.name,l.sales_unit,l.quantity
   from pos p cross join lateral jsonb_to_recordset(p.lines)
    x("productId" text,name text,"salesUnit" text,quantity bigint)
   cross join lateral (select x."productId" as product_id,x.name,x."salesUnit" as sales_unit,x.quantity) l
 ), ranked as (
  -- Rank comparable events (receipt count), not kilogram versus piece totals; sum units only within exact SKU+unit.
  select product_id,sales_unit,count(distinct receipt) as hits,sum(quantity)::bigint as quantity,
    (array_agg(btrim(name) order by at desc,receipt collate "C" asc,name collate "C"))[1] as name
  from atoms where product_id~'^[A-Za-z0-9][A-Za-z0-9_-]{0,95}$' and sales_unit in('piece','kilogram','100g')
    and length(btrim(name)) between 1 and 200 and name !~ '[[:cntrl:]]' and quantity between 1 and 99
  group by product_id,sales_unit
  order by hits desc,product_id collate "C",sales_unit collate "C" limit 8
 ), attention as (
  select count(*) filter(where state='new') as new_pickup,count(*) filter(where state='ready') as ready_pickup
  from public.medar_pickup_orders where mode='sandbox' and state in('new','ready')
 )
 select jsonb_build_object(
   'mode','sandbox','range',jsonb_build_object('days',p_days,'startDay',b.start_day,'endDay',b.end_day,
     'startsAt',b.start_at,'endsBefore',b.end_at,'timeZone','Europe/Kyiv'),
   'webCreated',jsonb_build_object('pickupCount',w.pickup_count,'cardCount',w.card_count,
     'deliveryCount',w.delivery_count,'orderCount',w.pickup_count+w.card_count+w.delivery_count),
   'channels',jsonb_build_object('issuedPickupCount',(select count(*) from issued),'recordedPosCount',(select count(*) from pos)),
   'attention',jsonb_build_object('newPickupCount',a.new_pickup,'readyPickupCount',a.ready_pickup,
     'pendingReviewCount',case when p_owner is true then (select count(*) from public.medar_product_comments where status='pending') end),
   'popular',coalesce((select jsonb_agg(jsonb_build_object('productId',product_id,'salesUnit',sales_unit,'name',name,
      'receiptCount',hits,'quantity',quantity) order by hits desc,product_id collate "C",sales_unit collate "C") from ranked),'[]'),
   'realRevenueMinor',null,'realProfitMinor',null)
 from bounds b cross join web w cross join attention a
$$;

create function public.medar_cod_overview_v1(p_days int,p_owner boolean) returns jsonb
language sql stable security definer set search_path='' as $$
 select case when p_days in(1,7,30) and p_owner is not null
 then public.medar_overview_model_v1(p_days,p_owner,statement_timestamp()) else '{"error":"invalid"}'::jsonb end
$$;

revoke all on function public.medar_overview_bounds_v1(int,timestamptz),public.medar_overview_model_v1(int,boolean,timestamptz),
 public.medar_cod_overview_v1(int,boolean) from public,anon,authenticated,service_role;
grant execute on function public.medar_cod_overview_v1(int,boolean) to service_role;
notify pgrst,'reload schema';
commit;
