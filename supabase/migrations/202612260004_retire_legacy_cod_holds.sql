-- Release legacy COD holds that have no active or issued CRM order.
-- Preserve receipts, active carts, card holds and linked CRM orders.
begin;
select pg_advisory_xact_lock(686432110008);

create or replace function public.medar_cod_catalog_create_v1(p_hash text,p_carrier text,p_items jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
begin
 return '{"error":"unavailable"}'::jsonb;
end $$;

-- Committed holds use infinity and require both commitment fields to be set.
-- Clear those fields in the same update that expires the orphaned hold.
update public.medar_catalog_test_holds h
set expires_at=least(h.expires_at,statement_timestamp()),
    committed_at=null,
    lease_deadline_at=null
where h.expires_at>statement_timestamp()
  and not exists (
    select 1 from public.medar_pickup_orders o
    where o.receipt_hash=h.token_hash and o.state in ('new','ready','issued')
  );

notify pgrst,'reload schema';
commit;
