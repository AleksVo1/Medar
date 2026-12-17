-- Keep the current Medar demo in sandbox when installed. Owner changes are
-- retained on repeat execution. No live mode or provider credentials exist here.
begin;
create table if not exists public.medar_payment_settings (
  id smallint primary key default 1 check (id = 1),
  mode text not null check (mode in ('off','sandbox')),
  revision integer not null default 1 check (revision > 0)
);
alter table public.medar_payment_settings enable row level security;
revoke all on public.medar_payment_settings from public, anon, authenticated, service_role;
grant select, update (mode, revision) on public.medar_payment_settings to service_role;
insert into public.medar_payment_settings (id, mode) values (1, 'sandbox')
  on conflict (id) do nothing;
commit;
