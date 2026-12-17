begin;

alter table public.medar_product_comments
  add column rating smallint,
  add column city text,
  add constraint medar_review_rating_check
    check (rating is null or (rating between 1 and 5 and display_name is not null)),
  add constraint medar_review_city_check
    check (city is null or char_length(btrim(city)) between 1 and 100);

-- Delegate to the existing submit function so moderation and rate limits
-- remain identical. The fields are updated in the same transaction.
create function public.medar_submit_review(
  p_product text,p_name text,p_body text,p_actor text,p_rating integer,p_city text
) returns setof public.medar_product_comments
language plpgsql security invoker set search_path = ''
as $$
declare
  new_id uuid;
begin
  if p_name is null or char_length(btrim(p_name)) not between 1 and 80
       or p_rating is null or p_rating not between 1 and 5 then
    raise sqlstate 'PT400' using message='invalid review';
  end if;
  select comments.id into new_id
    from public.medar_submit_comment(p_product,btrim(p_name),p_body,p_actor) as comments;
  if new_id is null then return; end if;
  return query update public.medar_product_comments as comments
    set rating=p_rating,city=p_city
    where comments.id=new_id returning comments.*;
end
$$;
revoke all on function public.medar_submit_review(text,text,text,text,integer,text) from public, anon, authenticated;
grant execute on function public.medar_submit_review(text,text,text,text,integer,text) to service_role;
commit;
