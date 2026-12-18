-- Read-only reorder preview. No order number, customer identifier or contact lookup.
-- Depends on 031. The lookup hashes passed by the server use the checkout's existing HMAC domains.
begin;
create or replace function public.medar_repeat_quote_v1(p_kind text,p_hash text,p_items jsonb)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare items jsonb; one jsonb; p record; out_lines jsonb:='[]'; ids text[]:='{}'; qty int; gross bigint:=0;
begin
 if p_kind='items' then
   if p_hash is not null then return null; end if;
   items:=p_items;
 elsif p_kind in ('cod','card') and p_hash ~ '^[0-9a-f]{64}$' and p_items is null then
   if p_kind='cod' then
     select jsonb_agg(jsonb_build_object('productId',l.product_id,'variantIndex',0,'quantity',l.quantity,'salesUnit',l.sales_unit) order by l.product_id)
     into items from public.medar_pickup_orders o join public.medar_pickup_lines l on l.order_id=o.id where o.receipt_hash=p_hash and o.mode='sandbox';
     if items is null then
       select t.lines into items from public.medar_cod_tests t join public.medar_cod_receipt_details d using(token_hash)
        where t.token_hash=p_hash and d.shared and t.status='unpaid';
     end if;
   else
     select t.items into items from public.medar_card_tests t join public.medar_catalog_card_receipts r using(reference)
       where t.token_hash=p_hash and t.state='paid' and not exists(select from public.medar_crm_card_windows w
         where w.reference=t.reference and w.late_paid_at is not null);
   end if;
 else return null; end if;
 if items is null or jsonb_typeof(items)<>'array' then return null; end if;
 if jsonb_array_length(items) not between 1 and 20 then return '{"error":"unavailable_items"}'; end if;
 for one in select value from jsonb_array_elements(items) loop
   if jsonb_typeof(one)<>'object' or not (one ?& array['productId','variantIndex','quantity'])
    or one->'variantIndex' <> '0'::jsonb or jsonb_typeof(one->'quantity')<>'number' or one->>'quantity' !~ '^[1-9][0-9]?$'
    or jsonb_typeof(one->'productId')<>'string' or one->>'productId' !~ '^(nuts-mix|prom-[0-9]{1,24})$'
    or one->>'productId'=any(ids) then return '{"error":"unavailable_items"}'; end if;
   select a.id,a.name,a.price_kop,m.sales_unit,s.available into p
    from public.medar_products a join public.medar_prom_catalog_products m on m.product_id=a.id
    cross join lateral public.medar_sandbox_allocation_v1(m.product_id,m.stock_quantity_milli,statement_timestamp()) s
    where a.id=one->>'productId' and a.published and m.archived_at is null and a.price_kop between 1 and 1000000;
   qty:=(one->>'quantity')::int;
   if not found or p.available<qty or (one ? 'salesUnit' and one->>'salesUnit' is distinct from p.sales_unit)
    then return '{"error":"unavailable_items"}'; end if;
   ids:=array_append(ids,p.id); gross:=gross+qty::bigint*p.price_kop;
   out_lines:=out_lines||jsonb_build_array(jsonb_build_object('productId',p.id,'variantIndex',0,'quantity',qty,
     'unitPriceMinor',p.price_kop,'salesUnit',p.sales_unit,'name',p.name));
 end loop;
 if gross not between 1 and 1000000 then return '{"error":"unavailable_items"}'; end if;
 return jsonb_build_object('lines',out_lines);
end $$;
revoke all on function public.medar_repeat_quote_v1(text,text,jsonb) from public,anon,authenticated,service_role;
grant execute on function public.medar_repeat_quote_v1(text,text,jsonb) to service_role;
notify pgrst,'reload schema';
commit;
