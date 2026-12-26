-- Legacy COD sandbox receipts have no CRM order or cancellation workflow.
-- Release their temporary holds while preserving the receipts and all active carts.
begin;
select pg_advisory_xact_lock(686432110008);

create or replace function public.medar_cod_catalog_create_v1(p_hash text,p_carrier text,p_items jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
begin
 return '{"error":"unavailable"}'::jsonb;
end $$;

update public.medar_catalog_test_holds
set expires_at=statement_timestamp()
where expires_at>statement_timestamp();

notify pgrst,'reload schema';
commit;
