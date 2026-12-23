-- Allow service_role to delete blog articles from the admin panel.
begin;
grant delete on public.medar_blog_articles to service_role;
notify pgrst, 'reload schema';
commit;
