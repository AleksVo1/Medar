-- LOCAL CANDIDATE ONLY, requires shared allocator (031) and exact Stage3 stock oracle.
-- No schedule, live email, frontend content, storefront enablement or existing data mutation.
begin;
create table public.medar_restock_health (
 profile text primary key check(profile~'^[a-f0-9]{64}$'), ready_until timestamptz not null
);
create table public.medar_restock_subscriptions (
 id uuid primary key default gen_random_uuid(),
 sku text not null check(sku~'^(nuts-mix|prom-[0-9]{1,24})$'), unit text not null check(unit in('piece','kilogram','100g')),
 product_name text not null check(length(product_name) between 1 and 200 and product_name !~ '[[:cntrl:]]'),
 pair_key text not null unique check(pair_key~'^[a-f0-9]{64}$'),
 profile text not null check(profile~'^[a-f0-9]{64}$'),
 envelope text check(envelope is null or (length(envelope)<=1800 and envelope~'^1\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$')),
 verify_hash text unique check(verify_hash~'^[a-f0-9]{64}$'),
 cancel_hash text unique check(cancel_hash~'^[a-f0-9]{64}$'),
 state text not null default 'pending' check(state in('pending','waiting','notified','cancelled','expired')),
 created_at timestamptz not null, expires_at timestamptz not null, verified_at timestamptz, purge_at timestamptz,
 check((state in('pending','waiting'))=(envelope is not null)),
 check((state='pending')=(verify_hash is not null)),
 check((state in('pending','waiting','notified'))=(cancel_hash is not null)),
 check(expires_at>created_at)
);
create index medar_restock_waiting on public.medar_restock_subscriptions(profile,created_at,id) where state='waiting';
create index medar_restock_expiry on public.medar_restock_subscriptions(expires_at);
create table public.medar_restock_outbox (
 id uuid primary key default gen_random_uuid(),
 subscription_id uuid not null references public.medar_restock_subscriptions(id) on delete cascade,
 kind text not null check(kind in('verify','restock')), unique(subscription_id,kind),
 state text not null default 'queued' check(state in('queued','leased','retry','ambiguous','accepted','review','suppressed')),
 created_at timestamptz not null, next_at timestamptz not null,
 first_attempt timestamptz, lease uuid, lease_until timestamptz, lease_started boolean not null default false,
 attempts integer not null default 0 check(attempts between 0 and 6),
 check((state='leased')=(lease is not null and lease_until is not null)),check(not lease_started or state='leased')
);
create index medar_restock_due on public.medar_restock_outbox(next_at,created_at,id) where state in('queued','retry','ambiguous','leased');
create table public.medar_restock_limits (
 scope text not null check(scope in('client','address','sku','burst','daily','dispatch')),
 key text not null,bucket timestamptz not null,n integer not null check(n>0 and n<=120),primary key(scope,key,bucket)
);
alter table public.medar_restock_health enable row level security;
alter table public.medar_restock_subscriptions enable row level security;
alter table public.medar_restock_outbox enable row level security;
alter table public.medar_restock_limits enable row level security;
revoke all on table public.medar_restock_health,public.medar_restock_subscriptions,public.medar_restock_outbox,
 public.medar_restock_limits from public,anon,authenticated,service_role;

create function public.medar_restock_is_ready_v1(p_profile text,p_time timestamptz) returns boolean language sql stable set search_path='' as $$
 select exists(select from public.medar_restock_health h where h.profile=p_profile and h.ready_until>p_time)
$$;
create function public.medar_restock_product_v1(p_sku text,p_time timestamptz)
returns table(unit text,product_name text,units bigint) language sql stable set search_path='' as $$
 select m.sales_unit,btrim(p.name),public.medar_gift_component_availability_v1(m.product_id,m.sales_unit,p_time)
 from public.medar_prom_catalog_products m join public.medar_products p on p.id=m.product_id
 where m.product_id=p_sku and p_sku~'^(nuts-mix|prom-[0-9]{1,24})$' and p.published and m.archived_at is null
  and p.price_kop between 1 and 1000000 and btrim(p.name) !~ '[[:cntrl:]]'
$$;

create function public.medar_restock_status_v1(p_sku text,p_profile text) returns jsonb
language sql stable security definer set search_path='' as $$
 select jsonb_build_object('availability',coalesce((select case
   when r.units=0 then 'out_of_stock' when r.units>0 then 'in_stock' else 'unknown' end
   from public.medar_restock_product_v1(p_sku,statement_timestamp()) r),'unknown'),
   'ready',public.medar_restock_is_ready_v1(p_profile,statement_timestamp()))
$$;
create function public.medar_restock_heartbeat_v1(p_profile text,p_ready boolean) returns boolean
language plpgsql volatile security definer set search_path='' as $$
begin
 if p_profile is null or p_profile!~'^[a-f0-9]{64}$' or p_ready is null then return false; end if;
 perform pg_advisory_xact_lock(686432110145);
 insert into public.medar_restock_health(profile,ready_until)
 values(p_profile,case when p_ready then clock_timestamp()+interval '6 minutes' else clock_timestamp() end)
 on conflict(profile) do update set ready_until=excluded.ready_until;
 return true;
end $$;

create function public.medar_restock_intake_v1(p_profile text,p_sku text,p_client text,p_address text,p_pair text,
  p_envelope text,p_verify text,p_cancel text) returns text
language plpgsql volatile security definer set search_path='' as $$
declare t timestamptz; sku_row record; b record; count_out integer; sid uuid;
begin
 if p_sku is null or p_sku!~'^(nuts-mix|prom-[0-9]{1,24})$'
 or exists(select from unnest(array[p_profile,p_client,p_address,p_pair,p_verify,p_cancel]) a(k) where k is null or k!~'^[a-f0-9]{64}$')
 or p_verify=p_cancel or p_envelope is null or length(p_envelope)>1800
 or p_envelope!~'^1\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$' then return 'unavailable'; end if;
 -- Share existing stock lock ordering then own state locks; public intake never modifies stock.
 perform pg_advisory_xact_lock(686432110008);
 perform pg_advisory_xact_lock(686432110145);
 t:=clock_timestamp();
 if not public.medar_restock_is_ready_v1(p_profile,t) then return 'unavailable'; end if;
 perform 1 from public.medar_prom_catalog_products where product_id=p_sku and archived_at is null for share;
 if not found then return 'stock_changed'; end if;
 perform 1 from public.medar_products where id=p_sku and published for share;
 if not found then return 'stock_changed'; end if;
 select * into sku_row from public.medar_restock_product_v1(p_sku,t);
 if not found or sku_row.units is distinct from 0 then return 'stock_changed'; end if;
 -- Every syntactically valid request, including duplicates, pays a budget. No duplicate gets another confirmation.
 begin
  for b in select * from (values ('client',p_client,date_trunc('hour',t,'UTC'),5),
    ('address',p_address,date_trunc('hour',t,'UTC'),3),
    ('sku',p_sku,date_trunc('hour',t,'UTC'),20),('burst','all',date_trunc('minute',t,'UTC'),8),
    ('daily','all',date_trunc('day',t,'UTC'),60)) as budgets(scope,k,at,max_n) loop
   insert into public.medar_restock_limits as l(scope,key,bucket,n) values(b.scope,b.k,b.at,1)
   on conflict(scope,key,bucket) do update set n=l.n+1 where l.n<b.max_n returning n into count_out;
   if count_out is null then raise sqlstate 'P1441' using message='limit'; end if;
  end loop;
 exception when sqlstate 'P1441' then return 'rate_limited';
 end;
 if exists(select from public.medar_restock_subscriptions where pair_key=p_pair) then return 'repeat'; end if;
 if (select count(*)>=4000 from public.medar_restock_subscriptions where state in('pending','waiting') and expires_at>t) then return 'rate_limited'; end if;
 insert into public.medar_restock_subscriptions(sku,unit,product_name,pair_key,profile,envelope,verify_hash,cancel_hash,created_at,expires_at)
 values(p_sku,sku_row.unit,sku_row.product_name,p_pair,p_profile,p_envelope,p_verify,p_cancel,t,t+interval '24 hours') returning id into sid;
 insert into public.medar_restock_outbox(subscription_id,kind,created_at,next_at) values(sid,'verify',t,t);
 return 'accepted';
end $$;

create function public.medar_restock_consume_v1(p_profile text,p_verb text,p_token text) returns boolean
language plpgsql volatile security definer set search_path='' as $$
declare r public.medar_restock_subscriptions; t timestamptz;
begin
 if p_verb is null or p_verb not in('verify','cancel') or p_token is null or p_token!~'^[a-f0-9]{64}$' then return false; end if;
 perform pg_advisory_xact_lock(686432110145);
 t:=clock_timestamp();
 if p_verb='verify' then
  if not public.medar_restock_is_ready_v1(p_profile,t) then return false; end if;
  update public.medar_restock_subscriptions set state='waiting',verified_at=t,expires_at=t+interval '30 days',verify_hash=null
   where verify_hash=p_token and profile=p_profile and state='pending' and expires_at>t returning * into r;
  if not found then return false; end if;
  update public.medar_restock_outbox set state='suppressed',lease=null,lease_until=null,lease_started=false where subscription_id=r.id
   and kind='verify' and state in('queued','leased','retry','ambiguous');
 else
  -- Retained cancellation tokens remain usable even with sender disabled or profile rotated.
  update public.medar_restock_subscriptions set state='cancelled',envelope=null,verify_hash=null,cancel_hash=null,purge_at=t+interval '1 day'
   where cancel_hash=p_token and state in('pending','waiting','notified') and expires_at>t returning * into r;
  if not found then return false; end if;
  update public.medar_restock_outbox set state='suppressed',lease=null,lease_until=null,lease_started=false where subscription_id=r.id
   and state in('queued','leased','retry','ambiguous');
 end if;
 return true;
end $$;

create function public.medar_restock_eligible_v1(p_sku text,p_unit text,p_now timestamptz) returns boolean language sql stable set search_path='' as $$
 select exists(select from public.medar_restock_product_v1(p_sku,p_now) r where r.unit=p_unit and r.units>0)
$$;

create function public.medar_restock_cleanup_v1() returns boolean
language plpgsql volatile security definer set search_path='' as $$
declare t timestamptz;
begin
 perform pg_advisory_xact_lock(686432110145);
 t:=clock_timestamp();
 -- Expire capabilities and immediately erase address. Maintenance is bounded to active TTL, private.
 update public.medar_restock_subscriptions set state='expired',envelope=null,verify_hash=null,cancel_hash=null,purge_at=t+interval '1 day'
  where state in('pending','waiting','notified') and expires_at<=t;
 delete from public.medar_restock_subscriptions where purge_at<=t;
 delete from public.medar_restock_limits where bucket<t-interval '2 days';
 delete from public.medar_restock_health where ready_until<t-interval '2 days';
 return true;
end $$;

create function public.medar_restock_claim_v1(p_profile text) returns jsonb
language plpgsql volatile security definer set search_path='' as $$
declare t timestamptz; row_id uuid; o public.medar_restock_outbox; r public.medar_restock_subscriptions;
begin
 perform pg_advisory_xact_lock(686432110008);
 perform pg_advisory_xact_lock(686432110145);
 t:=clock_timestamp();
 if not public.medar_restock_is_ready_v1(p_profile,t) then return null; end if;
 perform public.medar_restock_cleanup_v1();
 update public.medar_restock_outbox q set state=case when s.state in('cancelled','expired','notified') then 'suppressed' else 'review' end,
  lease=null,lease_until=null,lease_started=false from public.medar_restock_subscriptions s where s.id=q.subscription_id
   and q.state in('queued','retry','ambiguous','leased') and (q.state<>'leased' or q.lease_until<=t)
   and (s.state in('cancelled','expired','notified') or q.attempts>=6 or q.first_attempt<=t-interval '23 hours');
 -- All waiting rows came from a proven exact zero intake. Queue only after confirmed consent and a new known positive state.
 insert into public.medar_restock_outbox(subscription_id,kind,created_at,next_at)
 select s.id,'restock',t,t from public.medar_restock_subscriptions s
 where s.profile=p_profile and s.state='waiting' and s.expires_at>t
  and not exists(select from public.medar_restock_outbox q where q.subscription_id=s.id and q.kind='restock')
  and public.medar_restock_eligible_v1(s.sku,s.unit,t)
 order by s.created_at,s.id limit 12 on conflict(subscription_id,kind) do nothing;
 select q.id into row_id from public.medar_restock_outbox q join public.medar_restock_subscriptions s on s.id=q.subscription_id
 where s.profile=p_profile and s.expires_at>t and s.envelope is not null and q.next_at<=t
  and (q.state in('queued','retry','ambiguous') or (q.state='leased' and q.lease_until<=t))
  and q.attempts<6 and (q.first_attempt is null or q.first_attempt>t-interval '23 hours')
  and ((q.kind='verify' and s.state='pending') or (q.kind='restock' and s.state='waiting' and public.medar_restock_eligible_v1(s.sku,s.unit,t)))
 order by q.next_at,q.created_at,q.id limit 1;
 if not found then return null; end if;
 update public.medar_restock_outbox set state='leased',lease=gen_random_uuid(),lease_until=t+interval '2 minutes',lease_started=false,
   first_attempt=coalesce(first_attempt,t) where id=row_id returning * into o;
 select * into strict r from public.medar_restock_subscriptions where id=o.subscription_id;
 return jsonb_build_object('eventId',o.id,'kind',o.kind,'lease',o.lease,
   'firstAttemptMs',floor(extract(epoch from o.first_attempt)*1000)::bigint,'sku',r.sku,'envelope',r.envelope,'productName',r.product_name);
end $$;

create function public.medar_restock_may_send_v1(p_event uuid,p_lease uuid,p_profile text) returns boolean
language plpgsql volatile security definer set search_path='' as $$
declare t timestamptz; count_out integer;
begin
 perform pg_advisory_xact_lock(686432110008);
 perform pg_advisory_xact_lock(686432110145);
 t:=clock_timestamp();
 if not public.medar_restock_is_ready_v1(p_profile,t) then return false; end if;
 begin
  update public.medar_restock_outbox q set attempts=q.attempts+1,lease_started=true
   from public.medar_restock_subscriptions s where q.id=p_event and q.lease=p_lease and q.lease_until>t and q.state='leased' and not q.lease_started
   and q.attempts<6 and q.first_attempt>t-interval '23 hours' and s.id=q.subscription_id
   and s.profile=p_profile and s.expires_at>t and s.envelope is not null
   and ((q.kind='verify' and s.state='pending') or (q.kind='restock' and s.state='waiting' and public.medar_restock_eligible_v1(s.sku,s.unit,t)));
  if not found then return false; end if;
  insert into public.medar_restock_limits as l(scope,key,bucket,n) values('dispatch','all',date_trunc('day',t,'UTC'),1)
  on conflict(scope,key,bucket) do update set n=l.n+1 where l.n<120 returning n into count_out;
  if count_out is null then raise sqlstate 'P1442' using message='limit'; end if;
 exception when sqlstate 'P1442' then return false;
 end;
 return true;
end $$;

create function public.medar_restock_finish_v1(p_event uuid,p_lease uuid,p_state text,p_profile text) returns boolean
language plpgsql volatile security definer set search_path='' as $$
declare t timestamptz; o public.medar_restock_outbox;
begin
 if p_state is null or p_state not in('provider_accepted','review','ambiguous','retry','release') then return false; end if;
 perform pg_advisory_xact_lock(686432110145);
 t:=clock_timestamp();
 update public.medar_restock_outbox q set
  state=case p_state when 'provider_accepted' then 'accepted' when 'release' then 'queued' else p_state end,
  lease=null,lease_until=null,lease_started=false,
  first_attempt=case when p_state='release' and q.attempts=0 then null else q.first_attempt end,
  next_at=case p_state when 'release' then t+interval '5 minutes'
   when 'ambiguous' then t+(interval '2 minutes'*greatest(1,q.attempts))
   when 'retry' then t+(interval '3 minutes'*greatest(1,q.attempts)) else t end
 from public.medar_restock_subscriptions s where q.id=p_event and q.lease=p_lease and q.state='leased'
    and q.lease_until>t and s.id=q.subscription_id and s.profile=p_profile
    and (p_state not in('provider_accepted','ambiguous','retry') or q.lease_started)
 returning q.* into o;
 if not found then return false; end if;
 if o.kind='restock' and p_state='provider_accepted' then
  update public.medar_restock_subscriptions set state='notified',envelope=null,verify_hash=null,
    expires_at=t+interval '7 days' where id=o.subscription_id and state='waiting';
 end if;
 return true;
end $$;

revoke all on function public.medar_restock_is_ready_v1(text,timestamptz),public.medar_restock_product_v1(text,timestamptz),
 public.medar_restock_eligible_v1(text,text,timestamptz),public.medar_restock_status_v1(text,text),public.medar_restock_heartbeat_v1(text,boolean),
 public.medar_restock_intake_v1(text,text,text,text,text,text,text,text),public.medar_restock_consume_v1(text,text,text),
 public.medar_restock_cleanup_v1(),public.medar_restock_claim_v1(text),public.medar_restock_may_send_v1(uuid,uuid,text),
 public.medar_restock_finish_v1(uuid,uuid,text,text) from public,anon,authenticated,service_role;
grant execute on function public.medar_restock_status_v1(text,text),public.medar_restock_heartbeat_v1(text,boolean),
 public.medar_restock_intake_v1(text,text,text,text,text,text,text,text),public.medar_restock_consume_v1(text,text,text),
 public.medar_restock_cleanup_v1(),public.medar_restock_claim_v1(text),public.medar_restock_may_send_v1(uuid,uuid,text),
 public.medar_restock_finish_v1(uuid,uuid,text,text) to service_role;
notify pgrst,'reload schema';
commit;
