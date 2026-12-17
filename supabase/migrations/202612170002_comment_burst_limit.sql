begin;

create table public.medar_comment_bursts (
  bucket timestamptz primary key,
  count integer not null check (count between 1 and 12)
);
alter table public.medar_comment_bursts enable row level security;
revoke all on public.medar_comment_bursts from public, anon, authenticated;
grant select, insert, update, delete on public.medar_comment_bursts to service_role;

create or replace function public.medar_submit_comment(p_product text,p_name text,p_body text,p_actor text)
returns setof public.medar_product_comments
language plpgsql security invoker set search_path = ''
as $$
declare
  allowed integer;
  bucket_at timestamptz := date_trunc('hour',now());
  minute_at timestamptz := date_trunc('minute',now());
begin
  perform 1 from public.medar_products where id=p_product and published;
  if not found then return; end if;

  delete from public.medar_comment_limits where bucket < bucket_at - interval '1 hour';
  insert into public.medar_comment_limits as limits (actor,bucket,count)
    values (p_actor,bucket_at,1)
    on conflict (actor,bucket) do update set count=limits.count+1 where limits.count < 6
    returning count into allowed;
  if allowed is null then raise sqlstate 'PT429' using message='comment limit'; end if;

  delete from public.medar_comment_bursts where bucket < minute_at - interval '2 minutes';
  insert into public.medar_comment_bursts as bursts (bucket,count)
    values (minute_at,1)
    on conflict (bucket) do update set count=bursts.count+1 where bursts.count < 12
    returning count into allowed;
  if allowed is null then raise sqlstate 'PT429' using message='comment burst'; end if;

  return query insert into public.medar_product_comments (product_id,display_name,body)
    values (p_product,p_name,p_body) returning *;
end
$$;

revoke all on function public.medar_submit_comment(text,text,text,text) from public, anon, authenticated;
grant execute on function public.medar_submit_comment(text,text,text,text) to service_role;
commit;
