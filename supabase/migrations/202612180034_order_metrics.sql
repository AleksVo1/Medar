-- Counts created sandbox CRM orders, not sales, across the complete Kyiv civil day.
-- All lifecycle states count once; draft holds, legacy test invoices without a
-- catalog receipt and browser POS records are not CRM orders. No live ledger exists.
-- Requires 024, 025 and 028. Read-only; no customer fields or checkout mutations.
begin;
create or replace function public.medar_cod_order_metrics_v1()
returns jsonb language sql stable security definer set search_path='' as $$
 with local_day as (
   select (statement_timestamp() at time zone 'Europe/Kyiv')::date as d
 ), bounds as (
   select d, d::timestamp at time zone 'Europe/Kyiv' as start_at,
          (d+1)::timestamp at time zone 'Europe/Kyiv' as end_at from local_day
 ), cod as (
   select count(*) filter(where c.carrier='pickup') as pickups,
          count(*) filter(where c.carrier in ('novaposhta','ukrposhta')) as deliveries
   from bounds b join public.medar_cod_tests c on c.created_at>=b.start_at and c.created_at<b.end_at
   join public.medar_cod_receipt_details r on r.token_hash=c.token_hash and r.shared
   where not exists(select 1 from public.medar_pickup_orders p where p.receipt_hash=c.token_hash)
 ), counts as (
   select d,
     (select count(*) from public.medar_pickup_orders o where o.mode='sandbox'
       and o.created_at>=b.start_at and o.created_at<b.end_at)+cod.pickups as pickups, cod.deliveries,
     (select count(*) from public.medar_card_tests c join public.medar_catalog_card_receipts r using(reference)
       where c.created_at>=b.start_at and c.created_at<b.end_at) as cards
   from bounds b cross join cod
 )
 select jsonb_build_object('day',to_char(d,'YYYY-MM-DD'),'mode','sandbox',
   'pickupCount',pickups,'cardCount',cards,'deliveryCount',deliveries,'orderCount',pickups+cards+deliveries,'realRevenueMinor',null) from counts;
$$;
revoke all on function public.medar_cod_order_metrics_v1() from public,anon,authenticated,service_role;
grant execute on function public.medar_cod_order_metrics_v1() to service_role;
notify pgrst,'reload schema';
commit;
