begin;
create or replace function public.medar_cod_pickup_slot_v1(p_hash text,p_request_hash text,p_items jsonb,p_name text,p_phone text,p_promo text,p_discount integer,p_slot text,p_draft_hash text default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare result jsonb;
begin
 if p_slot is null or length(p_slot) not between 1 and 80 then return '{"error":"invalid"}'; end if;
 if p_draft_hash is null then
  result:=public.medar_cod_pickup_create_v1(p_hash,p_request_hash,p_items,p_name,p_phone,p_promo,p_discount);
 else
  result:=public.medar_cod_pickup_create_v2(p_hash,p_request_hash,p_items,p_name,p_phone,p_promo,p_discount,p_draft_hash);
 end if;
 if result->>'created'='true' then
  update public.medar_pickup_orders set delivery=jsonb_build_object('pickupSlot',p_slot) where receipt_hash=p_hash;
 end if;
 return result;
end $$;
revoke all on function public.medar_cod_pickup_slot_v1(text,text,jsonb,text,text,text,integer,text,text) from public,anon,authenticated;
grant execute on function public.medar_cod_pickup_slot_v1(text,text,jsonb,text,text,text,integer,text,text) to service_role;
update public.medar_products set description='Мед із софори, фасування 0,35 л.' where id='prom-1088870489' and description ilike '%тромбо%';
update public.medar_products set name_ru='Карпатский травяной чай',description_ru='Состав и способ приготовления указаны на упаковке.' where id='prom-1164504320' and name='Карпатський трав’яний чай';
update public.medar_products set name=replace(name,'Серцево судинний','Серцево-судинний'),description=replace(replace(description,'Серцево судинний','Серцево-судинний'),'Склад чая','Склад чаю') where id='prom-1163780887';
update public.medar_products set name=replace(name,' у ведмедику 0.3',' у ведмедику'),description=replace(description,' у ведмедику 0.3',' у ведмедику') where id='prom-1156322846' and name like '% у ведмедику 0.3';
create or replace function public.medar_pickup_staff_dto_v1(o public.medar_pickup_orders) returns jsonb language sql stable set search_path='' as $$
 select jsonb_build_object('id',o.id,'number','M-'||o.sequence_no,'sequence',o.sequence_no,'createdAt',o.created_at,
 'stockDebited',o.stock_debited,'carrier',o.carrier,'delivery',o.delivery,'state',o.state,'paymentState',o.payment_state,'mode',o.mode,'recipient',jsonb_build_object('name',o.recipient_name,'phone',o.phone),
 'lines',(select jsonb_agg(jsonb_build_object('productId',l.product_id,'name',l.name,'quantity',l.quantity,
 'unitPriceMinor',l.unit_price_minor,'salesUnit',l.sales_unit) order by l.product_id) from public.medar_pickup_lines l where l.order_id=o.id),
 'subtotalMinor',o.subtotal_minor,'discountMinor',o.discount_minor,'totalMinor',o.subtotal_minor-o.discount_minor,
 'revision',o.revision,'events',(select jsonb_agg(jsonb_build_object('type',e.kind,'at',e.at) order by e.revision) from public.medar_pickup_events e where e.order_id=o.id))
$$;
notify pgrst,'reload schema';
commit;
