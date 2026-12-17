-- No seeded coupon, no customer data; does not change existing orders.
begin;
create table if not exists public.medar_promo_settings (
  id smallint primary key check(id=1),
  revision integer not null default 1 check(revision>0),
  enabled boolean not null default false,
  code text not null default '' check(code='' or code ~ '^[A-Z0-9_-]{3,32}$'),
  percent integer not null default 10 check(percent between 1 and 99),
  check(not enabled or code<>'')
);
insert into public.medar_promo_settings(id) values(1) on conflict(id) do nothing;
alter table public.medar_promo_settings enable row level security;
revoke all on public.medar_promo_settings from public,anon,authenticated,service_role;
grant select, update(enabled,code,percent,revision) on public.medar_promo_settings to service_role;

create or replace function public.medar_promo_percent(p_code text) returns integer
language sql stable security definer set search_path='' as $$
  select percent from public.medar_promo_settings where id=1 and enabled
    and upper(btrim(p_code))=code and code<>'';
$$;
create or replace function public.medar_promo_discount_minor(p_code text,p_subtotal_minor integer) returns integer
language sql stable security definer set search_path='' as $$
  select case when p_subtotal_minor<1 or p_subtotal_minor is null then null
    when coalesce(btrim(p_code),'')='' then 0
    when pct is null then null
    else least(p_subtotal_minor-1,round(p_subtotal_minor::numeric*pct/100)::integer) end
  from (select public.medar_promo_percent(p_code) as pct) as q;
$$;
revoke all on function public.medar_promo_percent(text),public.medar_promo_discount_minor(text,integer) from public,anon,authenticated,service_role;
grant execute on function public.medar_promo_percent(text),public.medar_promo_discount_minor(text,integer) to service_role;
notify pgrst,'reload schema';
commit;
