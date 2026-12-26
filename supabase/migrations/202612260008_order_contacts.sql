begin;
create function public.medar_cod_pickup_receiver_v1(p_hash text,p_request_hash text,p_items jsonb,p_name text,p_phone text,p_promo text,p_discount integer,p_delivery jsonb,p_draft_hash text default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare r jsonb;
begin
 if p_draft_hash is null then
  r:=public.medar_cod_pickup_create_v1(p_hash,p_request_hash,p_items,p_name,p_phone,p_promo,p_discount);
 else
  r:=public.medar_cod_pickup_create_v2(p_hash,p_request_hash,p_items,p_name,p_phone,p_promo,p_discount,p_draft_hash);
 end if;
 if r->>'created'='true' then update public.medar_pickup_orders set delivery=p_delivery where receipt_hash=p_hash; end if;
 return r;
end $$;
revoke all on function public.medar_cod_pickup_receiver_v1(text,text,jsonb,text,text,text,integer,jsonb,text) from public,anon,authenticated;
grant execute on function public.medar_cod_pickup_receiver_v1(text,text,jsonb,text,text,text,integer,jsonb,text) to service_role;
create table public.medar_card_order_contacts(token_hash text primary key references public.medar_card_tests(token_hash),buyer jsonb not null,receiver jsonb not null);
alter table public.medar_card_order_contacts enable row level security;
revoke all on public.medar_card_order_contacts from public,anon,authenticated,service_role;
create function public.medar_card_rozetka_reserve_contacts_v1(p_variant text,p_args jsonb,p_account text,p_buyer jsonb,p_receiver jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare r jsonb;
begin
 r:=public.medar_card_rozetka_reserve_v1(p_variant,p_args,p_account);
 if not (r ? 'error') and (r ? 'reference' or r ? 'url') then
 insert into public.medar_card_order_contacts values(p_args->>'p_hash',p_buyer,p_receiver) on conflict do nothing;
 end if;
 return r;
end $$;
revoke all on function public.medar_card_rozetka_reserve_contacts_v1(text,jsonb,text,jsonb,jsonb) from public,anon,authenticated;
grant execute on function public.medar_card_rozetka_reserve_contacts_v1(text,jsonb,text,jsonb,jsonb) to service_role;
update public.medar_prom_catalog_products m set characteristics=(select jsonb_agg(case when x->>'name'='Вид меду' and x->>'value'='Ріпаковий' then x||'{"value":"Із софори"}'::jsonb else x end order by n) from jsonb_array_elements(m.characteristics) with ordinality t(x,n)) where product_id in ('prom-1088870489','prom-1088870771') and characteristics @> '[{"value":"Ріпаковий"}]'::jsonb;
update public.medar_products set name_ru=replace(name,'Мед з софори','Мёд из софоры'),description_ru=replace(name,'Мед з софори','Мёд из софоры')||'.' where id in ('prom-1088870489','prom-1088870771');
notify pgrst,'reload schema';
commit;
