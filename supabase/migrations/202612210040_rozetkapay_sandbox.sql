-- Additive, service-only sandbox checkout. Does not reclassify/update existing orders.
begin;
-- Retire the previous card provider. No previous order or stock row is rewritten.
delete from public.medar_payment_credentials where provider='wayforpay';
alter table public.medar_payment_credentials drop constraint medar_payment_credentials_provider_check;
alter table public.medar_payment_credentials add constraint medar_payment_credentials_provider_check
 check (provider in ('hutko','rozetkapay'));
insert into public.medar_payment_credentials(provider) values ('rozetkapay') on conflict do nothing;

create table public.medar_rozetka_test_attempts (
 reference text primary key references public.medar_card_tests(reference),
 account_tag text not null check(account_tag ~ '^[0-9a-f]{64}$'),
 payment_id text unique check(payment_id ~ '^[A-Za-z0-9_-]{1,128}$'),
 state text not null default 'pending' check(state in ('pending','paid','failed','expired','reversed')),
 checked_at timestamptz
);
alter table public.medar_rozetka_test_attempts enable row level security;
revoke all on public.medar_rozetka_test_attempts from public,anon,authenticated,service_role;

create function public.medar_card_rozetka_ready_v1() returns boolean
language sql stable security definer set search_path='' as $$
 select exists(select from public.medar_payment_credentials where provider='rozetkapay')
$$;
-- The same transaction and same cart/idempotency/stock allocator as the existing catalog.
-- The association is inserted only for this caller's freshly-created reservation.
create function public.medar_card_rozetka_reserve_v1(p_variant text,p_args jsonb,p_account text) returns jsonb
language plpgsql security definer set search_path='' as $$
declare r jsonb; h text:=p_args->>'p_hash'; i jsonb:=p_args->'p_items'; c text:=p_args->>'p_carrier';
 d text:=p_args->>'p_details_hash'; k text:=p_args->>'p_code'; v int:=(p_args->>'p_expected_discount')::int;
begin
 if p_account is null or p_account !~ '^[0-9a-f]{64}$' then return '{"error":"invalid"}'; end if;
 case p_variant
 when 'legacy_reserve_v3' then r:=public.medar_card_legacy_reserve_v3(h,i,c,d);
 when 'catalog_reserve_v1' then r:=public.medar_card_catalog_reserve_v1(h,i,c,d,k,v);
 when 'catalog_reserve_v2' then r:=public.medar_card_catalog_reserve_v2(h,i,c,d,k,v);
 when 'catalog_reserve_v3' then r:=public.medar_card_catalog_reserve_v3(h,i,c,d,k,v,p_args->>'p_draft_hash');
 else return '{"error":"invalid"}';
 end case;
 if r ? 'reference' and not (r ? 'url') then
   insert into public.medar_rozetka_test_attempts(reference,account_tag) values(r->>'reference',p_account);
 elsif r ? 'url' and not exists(select from public.medar_card_tests b join public.medar_rozetka_test_attempts a using(reference)
     where b.token_hash=h and a.account_tag=p_account and a.payment_id is not null and a.state='pending') then
   return '{"error":"conflict"}';
 end if;
 return r;
end $$;

create function public.medar_card_rozetka_open_v1(p_reference text,p_amount integer,p_account text,p_id text,p_url text)
returns boolean language plpgsql security definer set search_path='' as $$
declare b public.medar_card_tests; a public.medar_rozetka_test_attempts;
begin
 select * into b from public.medar_card_tests where reference=p_reference and amount_kop=p_amount for update;
 select * into a from public.medar_rozetka_test_attempts where reference=p_reference and account_tag=p_account for update;
 if b.reference is null or a.reference is null or b.state<>'creating' or a.payment_id is not null or
    p_id is null or p_url is null or p_url !~ '^https://pay[.]rozetkapay[.]com/[^[:space:]]+$' or length(p_url)>1024 then return false; end if;
 update public.medar_rozetka_test_attempts set payment_id=p_id where reference=p_reference;
 update public.medar_card_tests set state='pending',invoice_url=p_url where reference=p_reference;
 return true;
end $$;

create function public.medar_card_rozetka_probe_v1(p_hash text,p_reference text) returns jsonb
language plpgsql security definer set search_path='' as $$
declare b public.medar_card_tests; a public.medar_rozetka_test_attempts; refresh boolean;
begin
 if (p_hash is null)=(p_reference is null) then return null; end if;
 select * into b from public.medar_card_tests where token_hash=p_hash or reference=p_reference;
 select * into a from public.medar_rozetka_test_attempts where reference=b.reference for update;
 if a.payment_id is null then return null; end if;
 refresh:=a.state<>'reversed' and (p_reference is not null or
   ((a.state='pending' or (a.state='paid' and b.created_at>now()-interval '1 day')) and
    (a.checked_at is null or a.checked_at<now()-interval '10 seconds')));
 if refresh then update public.medar_rozetka_test_attempts set checked_at=now() where reference=b.reference; end if;
 return jsonb_build_object('reference',b.reference,'amountKop',b.amount_kop,'paymentId',a.payment_id,
                           'accountTag',a.account_tag,'status',a.state,'check',refresh);
end $$;

-- A test card approval is NOT a business payment. Record the test result separately;
-- end the temporary cart hold using the existing terminal-release trigger. Never
-- write paid to the shared commercial row or call fulfilment/settlement functions.
create function public.medar_card_rozetka_result_v1(p_reference text,p_id text,p_amount integer,p_account text,p_state text) returns text
language plpgsql security definer set search_path='' as $$
declare b public.medar_card_tests; a public.medar_rozetka_test_attempts;
begin
 select * into b from public.medar_card_tests where reference=p_reference and amount_kop=p_amount for update;
 select * into a from public.medar_rozetka_test_attempts where reference=p_reference and account_tag=p_account and payment_id=p_id for update;
 if b.reference is null or a.reference is null or p_state is null or p_state not in ('paid','failed','expired','reversed','pending') then return null; end if;
 if a.state='reversed' or a.state=p_state or p_state='pending' or (a.state='paid' and p_state<>'reversed') then return a.state; end if;
 update public.medar_rozetka_test_attempts set state=p_state where reference=p_reference;
 if b.state='pending' then update public.medar_card_tests set state='expired',invoice_url=null where reference=p_reference; end if;
 return p_state;
end $$;

-- Even a stale deployment must not call retired payment or settlement RPCs.
revoke execute on function public.medar_card_probe(text,text,integer),public.medar_card_move(text,integer,text,text),
 public.medar_card_move_v2(text,integer,text,text) from public,anon,authenticated,service_role;
revoke all on function public.medar_card_rozetka_ready_v1(),
 public.medar_card_rozetka_reserve_v1(text,jsonb,text),public.medar_card_rozetka_open_v1(text,integer,text,text,text),
 public.medar_card_rozetka_probe_v1(text,text),public.medar_card_rozetka_result_v1(text,text,integer,text,text)
 from public,anon,authenticated;
grant execute on function public.medar_card_rozetka_ready_v1(),
 public.medar_card_rozetka_reserve_v1(text,jsonb,text),public.medar_card_rozetka_open_v1(text,integer,text,text,text),
 public.medar_card_rozetka_probe_v1(text,text),public.medar_card_rozetka_result_v1(text,text,integer,text,text)
 to service_role;
notify pgrst,'reload schema';
commit;
