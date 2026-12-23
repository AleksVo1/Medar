-- Group customers strictly by phone number instead of (phone, normalized name).
-- Keeps the earliest order ID per phone as the stable anchor reference while
-- displaying the latest recipient_name used with that phone number.
begin;

create index if not exists medar_pickup_phone_history
  on public.medar_pickup_orders(phone, sequence_no)
  where mode = 'sandbox';

create or replace function public.medar_cod_customers_v1(p_before bigint)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  with firsts as materialized (
    select o.id, o.phone, o.sequence_no
    from public.medar_pickup_orders o
    where o.mode = 'sandbox'
      and (p_before is null or o.sequence_no < p_before)
      and not exists (
        select 1
        from public.medar_pickup_orders p
        where p.mode = 'sandbox'
          and p.phone = o.phone
          and p.sequence_no < o.sequence_no
      )
    order by o.sequence_no desc
    limit 26
  ),
  shown as (
    select * from firsts order by sequence_no desc limit 25
  )
  select jsonb_build_object(
    'customers', coalesce(
      jsonb_agg(
        jsonb_build_object(
          'id', f.id,
          'name', coalesce(s.latest_name, ''),
          'phone', f.phone,
          'mode', 'sandbox',
          'orderCount', s.n,
          'lastOrderAt', s.latest
        )
        order by f.sequence_no desc
      ),
      '[]'::jsonb
    ),
    'nextBefore', case when (select count(*) from firsts) > 25 then min(f.sequence_no) end
  )
  from shown f
  cross join lateral (
    select
      count(*) as n,
      max(o.created_at) as latest,
      (array_agg(o.recipient_name order by o.sequence_no desc))[1] as latest_name
    from public.medar_pickup_orders o
    where o.mode = 'sandbox'
      and o.phone = f.phone
  ) s;
$$;

create or replace function public.medar_cod_customer_history_v1(p_id uuid, p_before bigint)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  with anchor as (
    select a.phone
    from public.medar_pickup_orders a
    where a.mode = 'sandbox'
      and a.id = p_id
      and not exists (
        select 1
        from public.medar_pickup_orders p
        where p.mode = 'sandbox'
          and p.phone = a.phone
          and p.sequence_no < a.sequence_no
      )
  ),
  page as materialized (
    select o.*
    from anchor a
    join public.medar_pickup_orders o
      on o.mode = 'sandbox'
     and o.phone = a.phone
    where p_before is null or o.sequence_no < p_before
    order by o.sequence_no desc
    limit 26
  ),
  shown as (
    select * from page order by sequence_no desc limit 25
  )
  select case
    when not exists (select 1 from anchor) then '{"error":"not_found"}'::jsonb
    else jsonb_build_object(
      'orders', coalesce(
        jsonb_agg(
          jsonb_build_object(
            'id', o.id,
            'number', 'M-' || o.sequence_no,
            'state', o.state,
            'mode', o.mode,
            'createdAt', o.created_at,
            'totalMinor', o.subtotal_minor - o.discount_minor,
            'lines', (
              select coalesce(
                jsonb_agg(
                  jsonb_build_object(
                    'productId', l.product_id,
                    'variantIndex', 0,
                    'name', l.name,
                    'quantity', l.quantity,
                    'salesUnit', l.sales_unit
                  )
                  order by l.product_id
                ),
                '[]'::jsonb
              )
              from public.medar_pickup_lines l
              where l.order_id = o.id
            )
          )
          order by o.sequence_no desc
        ),
        '[]'::jsonb
      ),
      'nextBefore', case when (select count(*) from page) > 25 then min(o.sequence_no) end
    )
  end
  from shown o;
$$;

revoke all on function public.medar_cod_customers_v1(bigint), public.medar_cod_customer_history_v1(uuid, bigint)
  from public, anon, authenticated, service_role;
grant execute on function public.medar_cod_customers_v1(bigint), public.medar_cod_customer_history_v1(uuid, bigint)
  to service_role;

notify pgrst, 'reload schema';
commit;
