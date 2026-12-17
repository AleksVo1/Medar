"""Generate the additive blog SQL migration from the approved static pages."""
import html, json, re, uuid
from pathlib import Path
from urllib.parse import urljoin
root=Path(__file__).resolve().parent.parent
blog=(root/'blog/index.html').read_text()
def plain(s):
    s=re.sub(r'</?strong>', '**',s)
    return ' '.join(html.unescape(re.sub(r'<[^>]+>','',s)).split())
def match(pattern,s):
    return re.search(pattern,s,re.S).group(1)
def links(s):
    return [{'url':html.unescape(u),'title':plain(re.sub(r'<span[^>]*>.*?</span>','',t,flags=re.S))}
        for u,t in re.findall(r'<a href="([^"]+)"[^>]*>(.*?)</a>',s,re.S)]
def image(s,base):
    src,alt=re.search(r'<img src="([^"]+)" alt="([^"]*)"',s).groups()
    return (urljoin(base,html.unescape(src)),html.unescape(alt))
ordered=[]
for i,card in enumerate(re.findall(r'<article class="card .*?</article>',blog,re.S)):
    slug=match(r'articles/([a-z0-9-]+)/index.html',card)
    page=(root/f'blog/articles/{slug}/index.html').read_text()
    lead=plain(match(r'<p class="lead">(.*?)</p>',page))
    title=plain(match(r'<h1 class="display-title">(.*?)</h1>',page))
    category=plain(match(r'<p class="eyebrow">(.*?)</p>',page))
    hero=match(r'<figure class="hero-image[^"]*">(.*?)</figure>',page)
    img,alt=image(hero,f'/blog/articles/{slug}/')
    thumb,thumb_alt=image(card,'/blog/')
    prose=match(r'<div class="prose">(.*?)<section class="sources',page)
    blocks=[('## ' if tag=='h2' else '')+plain(block)
      for tag,block in re.findall(r'<(h2|p)(?: [^>]*)?>(.*?)</\1>',prose,re.S)]
    assert len(blocks)>=6 and blocks[0].startswith('## '),slug
    data=dict(title=title,category=category,image=img,alt=alt,cardImage=thumb,cardAlt=thumb_alt,
      description=lead,body='\n\n'.join(blocks),sources=links(match(r'<section class="sources.*?>(.*?)</section>',page)),
      credits=links(hero),crop='Кадровано для макета' if 'Кадровано для макета' in hero else '')
    assert data['sources'] and len(data['body'])<=60000
    ordered.append((str(uuid.uuid5(uuid.NAMESPACE_URL,'https://medarstore.vercel.app/blog/articles/'+slug+'/')),slug,data,i+1))
assert len(ordered)==4
prefix="""begin;

create table public.medar_blog_articles (
  id uuid primary key default gen_random_uuid(),
  slug text not null unique check (char_length(slug) <= 96 and slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
  draft jsonb not null check (jsonb_typeof(draft) = 'object'),
  published jsonb check (published is null or jsonb_typeof(published) = 'object'),
  version integer not null default 1 check (version > 0),
  position integer not null default 100,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  published_at timestamptz,
  published_updated_at timestamptz,
  check ((published is null and published_at is null and published_updated_at is null)
    or (published is not null and published_at is not null and published_updated_at is not null))
);
create index medar_blog_public_order on public.medar_blog_articles (position, published_at desc, id) where published is not null;
alter table public.medar_blog_articles enable row level security;
revoke all on public.medar_blog_articles from public, anon, authenticated;
grant select, insert, update on public.medar_blog_articles to service_role;

-- Exact approved text, links and image credits from the existing Blog.
with seed(id,slug,content,position) as (values
"""
values=[]
for id,slug,d,pos in ordered:
    data=json.dumps(d,ensure_ascii=False,separators=(',',':'))
    assert '$article$' not in data
    values.append(f"  ('{id}'::uuid,'{slug}',$article${data}$article$::jsonb,{pos})")
suffix="""
)
insert into public.medar_blog_articles (id,slug,draft,published,position,created_at,updated_at,published_at,published_updated_at)
select id,slug,content,content,position,'2026-12-16T00:00:00Z','2026-12-16T00:00:00Z','2026-12-16T00:00:00Z','2026-12-16T00:00:00Z'
from seed on conflict (slug) do nothing;
commit;
"""
(root/'supabase/migrations/202612170004_blog_articles.sql').write_text(prefix+',\n'.join(values)+suffix)
