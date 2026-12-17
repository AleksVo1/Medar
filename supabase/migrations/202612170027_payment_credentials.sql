-- A backend-only encrypted vault for the two fixed sandbox merchants.
-- Empty revision 1 allows the explicit administrator-managed environment
-- fallback. A cleared row advances its revision and blocks that fallback.
begin;
create table if not exists public.medar_payment_credentials (
 provider text primary key check (provider in ('hutko','wayforpay')),
 revision integer not null default 1 check (revision > 0),
 envelope text check (envelope is null or (
   length(envelope) between 40 and 260 and envelope ~ '^v1[.][A-Za-z0-9_-]{16}[.][A-Za-z0-9_-]{6,172}[.][A-Za-z0-9_-]{22}$')),
 check (revision > 1 or envelope is null)
);
insert into public.medar_payment_credentials(provider) values ('hutko'),('wayforpay')
 on conflict (provider) do nothing;
alter table public.medar_payment_credentials enable row level security;
revoke all on public.medar_payment_credentials from public,anon,authenticated,service_role;
grant select,update(revision,envelope) on public.medar_payment_credentials to service_role;
notify pgrst,'reload schema';
commit;
