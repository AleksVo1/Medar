-- Read-only owner inventory projection. Requires 018 and 031; independent of 036/037.
-- API authenticates the owner before calling this RPC. It is never granted to a browser role.
begin;
create function public.medar_products_stock_snapshot_v1(p_ids text[])
returns jsonb language sql stable security definer set search_path='' as $$
 with input_ok as (
   select cardinality(p_ids) between 1 and 50 and array_ndims(p_ids)=1
     and count(distinct product_id)=cardinality(p_ids)
     and bool_and(coalesce(product_id ~ '^(nuts-mix|prom-[0-9]{1,24})$',false)) as ok
   from unnest(p_ids) requested(product_id)
 ), ready as (
   select exists(select from public.medar_payment_settings where id=1 and mode='sandbox')
    and exists(select from public.medar_store_settings where id=1 and (pickup or novaposhta or ukrposhta)) as ok
 ), selected as materialized (
   select m.product_id,m.revision,m.stock_quantity_milli,m.sales_unit,p.published
   from public.medar_prom_catalog_products m join public.medar_products p on p.id=m.product_id
   where (select ok from input_ok) and (select ok from ready)
     and m.archived_at is null and m.product_id=any(p_ids)
 ), rows as (
   select m.product_id,jsonb_build_object(
     'productId',m.product_id,'revision',m.revision,'published',m.published,
     'salesUnit',m.sales_unit,'stockQuantityMilli',m.stock_quantity_milli,
     'availableUnits',case when m.published and m.stock_quantity_milli is not null
          and (m.sales_unit<>'piece' or m.stock_quantity_milli%1000=0) then a.available else null end,
     'reservedUnits',a.reserved,'issuedUnits',a.issued) as row
   from selected m cross join lateral public.medar_sandbox_allocation_v1(
     m.product_id,m.stock_quantity_milli,statement_timestamp()) a
 )
 select case
   when not coalesce((select ok from input_ok),false) then '{"error":"invalid"}'::jsonb
   when not (select ok from ready) then '{"error":"unavailable"}'::jsonb
   else jsonb_build_object('snapshotAt',statement_timestamp(),'mode','sandbox','rows',
     coalesce((select jsonb_agg(row order by product_id collate "C") from rows),'[]'::jsonb)) end;
$$;
revoke all on function public.medar_products_stock_snapshot_v1(text[]) from public,anon,authenticated,service_role;
grant execute on function public.medar_products_stock_snapshot_v1(text[]) to service_role;
notify pgrst,'reload schema';
commit;
