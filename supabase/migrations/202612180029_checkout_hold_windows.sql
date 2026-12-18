-- Active only through the opt-in sandbox CRM handlers. Old invoices retain their original terms.
begin;
create table public.medar_crm_card_windows(
 reference text primary key references public.medar_card_tests(reference),
 deadline timestamptz not null, late_paid_at timestamptz
);
alter table public.medar_crm_card_windows enable row level security;
revoke all on public.medar_crm_card_windows from public,anon,authenticated,service_role;

-- Lock ordering matches catalog card reserve v1, then COD/pickup. All callers of
-- this helper run inside a transaction holding the common allocation lock.
create function public.medar_sandbox_allocation_guard_v1(p_items jsonb) returns jsonb
language plpgsql volatile set search_path='' as $$
declare cart jsonb; x jsonb; m public.medar_prom_catalog_products;
begin
 cart:=public.medar_test_cart(p_items); if cart ? 'error' then return cart; end if;
 for x in select value from jsonb_array_elements(cart->'items') loop
  if x->>'variantIndex'<>'0' then return '{"error":"unsupported_item"}'; end if;
  select * into m from public.medar_prom_catalog_products where product_id=x->>'productId' and archived_at is null for share;
  if not found then return '{"error":"unsupported_item"}'; end if;
  if public.medar_pickup_units_v1(m.product_id,m.stock_quantity_milli)<(x->>'quantity')::int then return '{"error":"insufficient_stock"}'; end if;
 end loop;
 return '{}';
end $$;

create function public.medar_card_catalog_reserve_v2(p_hash text,p_items jsonb,p_carrier text,p_details_hash text,
 p_code text,p_expected_discount integer) returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare ref text; deadline_at timestamptz; result jsonb; existing boolean;
begin
 perform pg_advisory_xact_lock(686432110006);
 perform pg_advisory_xact_lock(686432110008);
 select reference into ref from public.medar_card_tests where token_hash=p_hash;
 existing:=found;
 if existing then
  select deadline into deadline_at from public.medar_crm_card_windows where reference=ref;
  if deadline_at<=clock_timestamp() then return '{"error":"conflict"}'; end if;
 else
  result:=public.medar_sandbox_allocation_guard_v1(p_items); if result ? 'error' then return result; end if;
 end if;
 result:=public.medar_card_catalog_reserve_v1(p_hash,p_items,p_carrier,p_details_hash,p_code,p_expected_discount);
 if not existing and result ? 'reference' then
  ref:=result->>'reference';
  insert into public.medar_crm_card_windows(reference,deadline) select ref,created_at+interval '15 minutes'
  from public.medar_card_tests where reference=ref returning deadline into strict deadline_at;
  update public.medar_catalog_card_holds set expires_at=least(expires_at,deadline_at) where reference=ref;
  result:=result||jsonb_build_object('deadline',deadline_at);
 end if;
 return result;
end $$;

create function public.medar_cod_order_v3(p_hash text,p_items jsonb,p_carrier text,p_details_hash text,p_shared boolean,p_promo text,p_discount integer)
returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare result jsonb;
begin
 perform pg_advisory_xact_lock(686432110008);
 if exists(select from public.medar_pickup_orders where receipt_hash=p_hash) then return '{"error":"conflict"}'; end if;
 if p_shared and not exists(select from public.medar_cod_tests where token_hash=p_hash) then
  result:=public.medar_sandbox_allocation_guard_v1(p_items); if result ? 'error' then return result; end if;
 end if;
 return public.medar_cod_order_v2(p_hash,p_items,p_carrier,p_details_hash,p_shared,p_promo,p_discount);
end $$;

-- Never turn a provider-confirmed payment into an automatic fulfillment.
-- Only a server-attested move for the exact reference+amount can produce this audit entry.
create function public.medar_card_move_v2(p_reference text,p_amount integer,p_state text,p_url text)
returns text language plpgsql volatile security definer set search_path='' as $$
declare prior text; until_at timestamptz;
begin
 select state into prior from public.medar_card_tests where reference=p_reference and amount_kop=p_amount for update;
 if not found then return null; end if;
 select deadline into until_at from public.medar_crm_card_windows where reference=p_reference;
 if until_at is not null and p_state='paid' and p_url is null and prior in ('pending','expired','failed','creating') and clock_timestamp()>=until_at then
  update public.medar_crm_card_windows set late_paid_at=coalesce(late_paid_at,clock_timestamp()) where reference=p_reference;
  update public.medar_card_tests set state='paid',invoice_url=null where reference=p_reference;
  return 'paid';
 end if;
 return public.medar_card_move(p_reference,p_amount,p_state,p_url);
end $$;
-- No references, provider payloads or private customer attributes on public surfaces.
create function public.medar_cod_pickup_payment_review_v1() returns jsonb language sql stable security definer set search_path='' as $$
 select jsonb_build_object('cases',coalesce(jsonb_agg(jsonb_build_object('reference',w.reference,'verifiedAt',w.late_paid_at,'state',c.state,'amountMinor',c.amount_kop) order by w.late_paid_at desc),'[]'))
 from (select reference,late_paid_at from public.medar_crm_card_windows where late_paid_at is not null order by late_paid_at desc limit 50) w
 join public.medar_card_tests c on c.reference=w.reference
$$;
-- Combined readiness: never advertise an enabled pickup when only 028 was applied.
create function public.medar_cod_pickup_ready_v2() returns boolean language sql stable security definer set search_path='' as $$
 select public.medar_cod_pickup_ready_v1()
$$;
create function public.medar_card_catalog_ready_v2() returns boolean language sql stable security definer set search_path='' as $$
 select public.medar_card_catalog_ready_v1()
$$;
revoke all on function public.medar_card_catalog_ready_v2() from public,anon,authenticated,service_role;
grant execute on function public.medar_card_catalog_ready_v2() to service_role;
revoke all on function public.medar_sandbox_allocation_guard_v1(jsonb),public.medar_card_catalog_reserve_v2(text,jsonb,text,text,text,integer),
 public.medar_cod_order_v3(text,jsonb,text,text,boolean,text,integer),public.medar_card_move_v2(text,integer,text,text),
 public.medar_cod_pickup_payment_review_v1(),public.medar_cod_pickup_ready_v2() from public,anon,authenticated,service_role;
grant execute on function public.medar_card_catalog_reserve_v2(text,jsonb,text,text,text,integer),public.medar_cod_order_v3(text,jsonb,text,text,boolean,text,integer),
 public.medar_card_move_v2(text,integer,text,text),public.medar_cod_pickup_payment_review_v1(),public.medar_cod_pickup_ready_v2() to service_role;
notify pgrst,'reload schema';
commit;
