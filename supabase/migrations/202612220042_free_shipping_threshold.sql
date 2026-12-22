-- Configurable free shipping threshold (kopecks) in medar_store_settings.
begin;

alter table public.medar_store_settings
  add column if not exists free_shipping_kop integer not null default 110000
  check (free_shipping_kop between 0 and 10000000);

grant select, update(free_shipping_kop) on public.medar_store_settings to service_role;

create or replace function public.medar_test_delivery(p_carrier text, p_subtotal integer) returns integer
language sql stable security invoker set search_path = '' as $$
  select case when p_subtotal not between 1 and 1000000 or p_subtotal is null then null
    when p_carrier = 'pickup' and pickup then 0
    when p_carrier = 'novaposhta' and novaposhta then case when p_subtotal >= free_shipping_kop then 0 else 7000 end
    when p_carrier = 'ukrposhta' and ukrposhta then case when p_subtotal >= free_shipping_kop then 0 else 4500 end
    else null end
    from public.medar_store_settings where id = 1;
$$;

commit;
