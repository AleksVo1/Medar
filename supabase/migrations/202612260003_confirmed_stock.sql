begin;
-- Existing orders retain their original allocation accounting.
alter table public.medar_pickup_orders add column stock_debited boolean not null default false;

create function public.medar_mark_order_stock_v1() returns trigger
language plpgsql security definer set search_path='' as $$
begin
 new.stock_debited:=true;
 return new;
end $$;
create trigger medar_mark_order_stock before insert on public.medar_pickup_orders
 for each row execute function public.medar_mark_order_stock_v1();

create function public.medar_debit_order_line_v1() returns trigger
language plpgsql security definer set search_path='' as $$
begin
 if (select stock_debited from public.medar_pickup_orders where id=new.order_id) then
  update public.medar_prom_catalog_products
    set stock_quantity_milli=stock_quantity_milli-new.quantity*1000, revision=revision+1
    where product_id=new.product_id and stock_quantity_milli>=new.quantity*1000;
  if not found then raise exception 'insufficient_stock'; end if;
 end if;
 return new;
end $$;
create trigger medar_debit_order_line after insert on public.medar_pickup_lines
 for each row execute function public.medar_debit_order_line_v1();

create function public.medar_restore_cancelled_stock_v1() returns trigger
language plpgsql security definer set search_path='' as $$
begin
 if old.stock_debited and old.state in ('new','ready') and new.state='cancelled' then
  update public.medar_prom_catalog_products m
   set stock_quantity_milli=m.stock_quantity_milli+l.quantity*1000,revision=m.revision+1
   from public.medar_pickup_lines l where l.order_id=new.id and l.product_id=m.product_id;
 end if;
 return new;
end $$;
create trigger medar_restore_cancelled_stock after update of state on public.medar_pickup_orders
 for each row execute function public.medar_restore_cancelled_stock_v1();

create or replace function public.medar_sandbox_allocation_v1(p_id text,p_milli integer,p_time timestamptz)
returns table(available bigint,reserved bigint,issued bigint) language sql stable set search_path='' as $$
 with buckets as (
  select coalesce((select sum(l.quantity) from public.medar_cart_draft_lines l join public.medar_cart_drafts d using(token_hash)
                    where l.product_id=p_id and d.state='held' and d.expires_at>p_time),0)
        +coalesce((select sum(h.quantity) from public.medar_catalog_card_holds h where h.product_id=p_id and h.expires_at>p_time),0)
        +coalesce((select sum(h.quantity) from public.medar_catalog_test_holds h where h.product_id=p_id and h.expires_at>p_time),0)
        +coalesce((select sum(l.quantity) from public.medar_pickup_lines l join public.medar_pickup_orders o on o.id=l.order_id
                    where l.product_id=p_id and not o.stock_debited and o.state in ('new','ready')),0) as r,
   coalesce((select sum(l.quantity) from public.medar_pickup_lines l join public.medar_pickup_orders o on o.id=l.order_id
             where l.product_id=p_id and not o.stock_debited and o.state='issued'),0) as i
 ) select greatest(0,coalesce(p_milli,0)/1000-r-i),r,i from buckets
$$;
revoke all on function public.medar_mark_order_stock_v1(),public.medar_debit_order_line_v1(),
 public.medar_restore_cancelled_stock_v1() from public,anon,authenticated,service_role;
notify pgrst,'reload schema';
commit;
