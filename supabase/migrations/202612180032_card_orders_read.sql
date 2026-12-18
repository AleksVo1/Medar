-- Staff-only read of sandbox catalog purchases. Does not initiate or reconcile
-- payments, touch stock, or return a provider/receipt capability, URL or contact.
-- Prerequisites: 024 catalog receipts and 029 late-payment windows (031 optional).
begin;
create index if not exists medar_card_receipts_staff_cursor
 on public.medar_catalog_card_receipts ((left(encode(sha256(decode(substr(reference,3),'hex')),'hex'),32)));

create or replace function public.medar_cod_card_orders_v1(p_before text)
returns jsonb language sql stable security definer set search_path='' as $$
 with boundary as (
   select c.created_at,c.reference from public.medar_catalog_card_receipts r
   join public.medar_card_tests c using(reference)
   where left(encode(sha256(decode(substr(r.reference,3),'hex')),'hex'),32)=p_before
 ), page as materialized (
   select c.reference,c.created_at,c.carrier,
     -- Effective checkout state only. An elapsed known checkout deadline is not a
     -- gateway rejection. Preserve verified terminal states and don't guess for older invoices.
     case when c.state in ('creating','pending') and w.deadline<=statement_timestamp()
       then 'expired' else c.state end as state,c.amount_kop,c.lines,
     w.late_paid_at is not null as review_required,
     left(encode(sha256(decode(substr(c.reference,3),'hex')),'hex'),32) as id
   from public.medar_card_tests c
   join public.medar_catalog_card_receipts r using(reference)
   left join public.medar_crm_card_windows w using(reference)
   where p_before is null or (c.created_at,c.reference)<(select created_at,reference from boundary)
   order by c.created_at desc,c.reference desc limit 51
 ), visible as (
   select * from page order by created_at desc,reference desc limit 50
 )
 select jsonb_build_object('orders',coalesce(jsonb_agg(jsonb_build_object(
   'id',id,'mode','sandbox','carrier',carrier,'createdAt',created_at,'state',state,
   'reviewRequired',review_required,'totalMinor',amount_kop,'lines',(
      select jsonb_agg(jsonb_build_object('name',l->'name','quantity',l->'quantity','unitPriceMinor',l->'priceKop') order by ord)
       from jsonb_array_elements(lines) with ordinality as x(l,ord)))
   order by created_at desc,reference desc),'[]'::jsonb),
   'nextBefore',case when (select count(*) from page)>50 then
     (select id from visible order by created_at,reference limit 1) end)
 from visible;
$$;
revoke all on function public.medar_cod_card_orders_v1(text) from public,anon,authenticated,service_role;
grant execute on function public.medar_cod_card_orders_v1(text) to service_role;
notify pgrst,'reload schema';
commit;
