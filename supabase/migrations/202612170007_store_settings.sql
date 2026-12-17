-- One set of storefront delivery options. Re-running this migration keeps owner edits.
begin;
create table if not exists public.medar_store_settings (
  id smallint primary key default 1 check (id = 1),
  revision integer not null default 1 check (revision > 0),
  novaposhta boolean not null default true,
  ukrposhta boolean not null default true,
  pickup boolean not null default true,
  constraint medar_store_has_delivery check (novaposhta or ukrposhta or pickup)
);
alter table public.medar_store_settings enable row level security;
revoke all on public.medar_store_settings from public, anon, authenticated, service_role;
grant select, update(revision, novaposhta, ukrposhta, pickup) on public.medar_store_settings to service_role;
insert into public.medar_store_settings (id) values (1) on conflict (id) do nothing;
commit;
