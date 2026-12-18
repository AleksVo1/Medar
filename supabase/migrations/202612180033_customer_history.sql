-- Staff-only contact history; no contact import, no inferred link to invoice holders or browser records.
-- Migration 028 accepts variant 0 only; 031 delegates to that same function.
-- Uses the original recipient row as a stable, opaque reference (not the public receipt capability).
begin;
create function public.medar_contact_name_v1(p_name text) returns text language sql immutable strict parallel safe set search_path='' as $$
 select translate(trim(regexp_replace(normalize(p_name,NFC),'[[:space:]]+',' ','g')),
   'ABCDEFGHIJKLMNOPQRSTUVWXYZАБВГҐДЕЄЖЗИІЇЙКЛМНОПРСТУФХЦЧШЩЬЮЯЁЫЪЭ',
   'abcdefghijklmnopqrstuvwxyzабвгґдеєжзиіїйклмнопрстуфхцчшщьюяёыъэ')
$$;
revoke all on function public.medar_contact_name_v1(text) from public,anon,authenticated,service_role;
create index medar_pickup_contact_history on public.medar_pickup_orders(phone,public.medar_contact_name_v1(recipient_name),sequence_no) where mode='sandbox';

create function public.medar_cod_customers_v1(p_before bigint) returns jsonb language sql stable security definer set search_path='' as $$
 with firsts as materialized (
   select o.id,o.phone,o.recipient_name,o.sequence_no,public.medar_contact_name_v1(o.recipient_name) key
   from public.medar_pickup_orders o where o.mode='sandbox' and (p_before is null or o.sequence_no<p_before)
     and not exists (select from public.medar_pickup_orders p where p.mode='sandbox' and p.phone=o.phone
       and public.medar_contact_name_v1(p.recipient_name)=public.medar_contact_name_v1(o.recipient_name) and p.sequence_no<o.sequence_no)
   order by o.sequence_no desc limit 26
 ), shown as (select * from firsts order by sequence_no desc limit 25)
 select jsonb_build_object('customers',coalesce(jsonb_agg(jsonb_build_object(
   'id',f.id,'name',f.recipient_name,'phone',f.phone,'mode','sandbox','orderCount',s.n,'lastOrderAt',s.latest)
   order by f.sequence_no desc),'[]'::jsonb),
   'nextBefore',case when (select count(*) from firsts)>25 then min(f.sequence_no) end)
 from shown f cross join lateral (select count(*) n,max(o.created_at) latest from public.medar_pickup_orders o
   where o.mode='sandbox' and o.phone=f.phone and public.medar_contact_name_v1(o.recipient_name)=f.key) s
$$;

create function public.medar_cod_customer_history_v1(p_id uuid,p_before bigint) returns jsonb language sql stable security definer set search_path='' as $$
 with anchor as (select a.phone,public.medar_contact_name_v1(a.recipient_name) key from public.medar_pickup_orders a
   where a.mode='sandbox' and a.id=p_id and not exists(select from public.medar_pickup_orders p where p.mode='sandbox'
     and p.phone=a.phone and public.medar_contact_name_v1(p.recipient_name)=public.medar_contact_name_v1(a.recipient_name) and p.sequence_no<a.sequence_no)),
 page as materialized (select o.* from anchor a join public.medar_pickup_orders o on o.mode='sandbox' and o.phone=a.phone and public.medar_contact_name_v1(o.recipient_name)=a.key
   where p_before is null or o.sequence_no<p_before order by o.sequence_no desc limit 26),
 shown as (select * from page order by sequence_no desc limit 25)
 select case when not exists(select from anchor) then '{"error":"not_found"}'::jsonb else
 jsonb_build_object('orders',coalesce(jsonb_agg(jsonb_build_object(
   'id',o.id,'number','M-'||o.sequence_no,'state',o.state,'mode',o.mode,'createdAt',o.created_at,'totalMinor',o.subtotal_minor-o.discount_minor,
   'lines',(select coalesce(jsonb_agg(jsonb_build_object('productId',l.product_id,'variantIndex',0,'name',l.name,'quantity',l.quantity,'salesUnit',l.sales_unit)
              order by l.product_id),'[]'::jsonb) from public.medar_pickup_lines l where l.order_id=o.id))
   order by o.sequence_no desc),'[]'::jsonb),
   'nextBefore',case when (select count(*) from page)>25 then min(o.sequence_no) end) end from shown o
$$;
revoke all on function public.medar_cod_customers_v1(bigint),public.medar_cod_customer_history_v1(uuid,bigint) from public,anon,authenticated,service_role;
grant execute on function public.medar_cod_customers_v1(bigint),public.medar_cod_customer_history_v1(uuid,bigint) to service_role;
notify pgrst,'reload schema';
commit;
