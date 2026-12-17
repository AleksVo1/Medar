begin;

create table public.medar_products (
  id text primary key check (id ~ '^[a-zA-Z0-9][a-zA-Z0-9_-]{0,95}$'),
  sku text not null unique check (char_length(sku) between 1 and 64),
  name text not null check (char_length(btrim(name)) between 1 and 200),
  description text not null default '' check (char_length(description) <= 12000),
  price_kop integer not null check (price_kop between 0 and 100000000),
  published boolean not null default false
);

create table public.medar_product_comments (
  id uuid primary key default gen_random_uuid(),
  product_id text not null references public.medar_products(id) on delete restrict,
  display_name text check (char_length(display_name) between 1 and 80),
  body text not null check (char_length(btrim(body)) between 1 and 2000),
  status text not null default 'pending' check (status in ('pending','approved','rejected','hidden')),
  created_at timestamptz not null default now(),
  moderated_by uuid,
  moderated_at timestamptz
);
create index medar_comment_product_status on public.medar_product_comments (product_id,status,created_at desc,id);
create index medar_comment_queue on public.medar_product_comments (status,created_at desc,id);

create table public.medar_comment_limits (
  actor text not null check (actor ~ '^[0-9a-f]{64}$'),
  bucket timestamptz not null,
  count integer not null check (count between 1 and 6),
  primary key (actor,bucket)
);

alter table public.medar_products enable row level security;
alter table public.medar_product_comments enable row level security;
alter table public.medar_comment_limits enable row level security;
revoke all on public.medar_products, public.medar_product_comments, public.medar_comment_limits from public, anon, authenticated;
grant select on public.medar_products to service_role;
grant select, insert, update on public.medar_product_comments to service_role;
grant select, insert, update, delete on public.medar_comment_limits to service_role;

create function public.medar_submit_comment(p_product text,p_name text,p_body text,p_actor text)
returns setof public.medar_product_comments
language plpgsql security invoker set search_path = ''
as $$
declare
  allowed integer;
  bucket_at timestamptz := date_trunc('hour',now());
begin
  perform 1 from public.medar_products where id=p_product and published;
  if not found then return; end if;
  delete from public.medar_comment_limits where bucket < bucket_at - interval '1 hour';
  insert into public.medar_comment_limits as limits (actor,bucket,count)
    values (p_actor,bucket_at,1)
    on conflict (actor,bucket) do update set count=limits.count+1 where limits.count < 6
    returning count into allowed;
  if allowed is null then raise sqlstate 'PT429' using message='comment limit'; end if;
  return query insert into public.medar_product_comments (product_id,display_name,body)
    values (p_product,p_name,p_body) returning *;
end
$$;
revoke all on function public.medar_submit_comment(text,text,text,text) from public, anon, authenticated;
grant execute on function public.medar_submit_comment(text,text,text,text) to service_role;

-- Only the already visible test product; do not import Prom or seed stock/comments.
insert into public.medar_products (id,sku,name,price_kop,published)
values ('nuts-mix','NUT-MIX','Горіхи в меді акації',48000,true)
on conflict (id) do nothing;
commit;
