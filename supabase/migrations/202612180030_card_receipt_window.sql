-- Only the server can resolve the original hold from one existing guest receipt.
-- Keep legacy invoices (no CRM hold) and all payment/stock state unchanged.
begin;
create or replace function public.medar_card_receipt_window_v1(p_hash text)
returns timestamptz language sql stable security definer set search_path='' as $$
 select w.deadline
 from public.medar_card_tests t
 join public.medar_crm_card_windows w on t.reference=w.reference
 where t.token_hash=p_hash and t.state='pending'
$$;
revoke all on function public.medar_card_receipt_window_v1(text) from public,anon,authenticated;
grant execute on function public.medar_card_receipt_window_v1(text) to service_role;
notify pgrst,'reload schema';
commit;
