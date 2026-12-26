'use strict';
const {readFileSync} = require('node:fs');
const {join} = require('node:path');
const {coverInfo}=require('./medar-blog-cover');
const root=join(__dirname,'..','blog');
const origin=(process.env.SITE_URL||'https://medarstore.vercel.app').trim().replace(/\/+$/,'');
const articlePath=slug=>'/blog/articles/'+slug+'/';
const seedSlugs=new Set(['chomu-med-krystalizuietsia','smak-i-kolir-medu','ivan-chai-na-hembi','stezhky-v-karpatakh']);
const read=slug=>readFileSync(slug?join(root,'articles',slug,'index.html'):join(root,'index.html'),'utf8');
const esc=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'})[c]);
const embedded=value=>JSON.stringify(value).replace(/</g,'\\u003c').replace(/>/g,'\\u003e').replace(/&/g,'\\u0026');
function safeUrl(value,local=false) {
  if (typeof value!=='string' || value.length>2048 || /[\s\\]/.test(value)) return '';
  if (local && coverInfo(value)) return value;
  if (local && /^\/(?:assets|blog\/assets)\/[a-z0-9_.-]+\.(?:avif|webp|png|jpe?g|gif)$/i.test(value)) return value;
  try {
    const url=new URL(value);
    return url.protocol==='https:' && !url.username && !url.password ? url.href : '';
  } catch {return '';}
}
function template(text,path) {
  // Relative shell links are independent of a trailing slash or legacy index.html.
  text=text.replace(/<span class="hidden sm:inline">Кошик<\/span>/g,
    '<span class="hidden sm:inline">Кошик</span><span data-blog-cart-count aria-label="Кількість товарів">0</span>');
  text=text.replace('<div class="flex items-center gap-1.5 sm:gap-2">',
    '<div class="flex items-center gap-1.5 sm:gap-2"><a href="/catalog?focus=search" aria-label="Пошук" class="w-9 h-9 flex items-center justify-center">⌕</a>');
  text=text.replace(/(<a href="(?:\.\.\/)+index\.html#\/catalog\?cat=gifts"[^>]*>Бокси<\/a>)/,
    '<a href="/bdzhilka/" class="nav-link px-3.5 py-1.5 rounded-full">Бджілка Медар</a>');
  text=text.replace('</head>', '<style>@media(max-width:374px){nav.liquid-glass-nav{gap:2px;padding:0 6px}nav.liquid-glass-nav img{max-width:96px}nav.liquid-glass-nav>div:last-child{flex-shrink:0;gap:2px}nav.liquid-glass-nav a.btn-ink{padding:8px}}</style><script defer src="/assets/blog-cart-count.js"></script></head>');
  return text.replace('<head>', '<head>\n<base href="'+esc(path)+'">')
    .replaceAll('https://aleksvo1.github.io/Medar',origin)
    .replace(/href="(?:\.\.\/)+index\.html#\/catalog"/g,'href="/catalog"')
    .replace(/href="(?:\.\.\/)+index\.html#\/"/g,'href="/"')
    .replace(/href="(?:\.\.\/)+index\.html#\//g,'href="/');
}
function date(value) {return typeof value==='string' && /^\d{4}-\d\d-\d\d/.test(value)?value.slice(0,10):'';}
const byline='Медова крамничка «Медар»';
const link=(item,external=false)=>{
  const url=safeUrl(item?.url);
  return url&&item.title?'<a href="'+esc(url)+'"'+(external?' target="_blank" rel="noopener noreferrer"':'')+'>'+esc(item.title)+'</a>':'';
};
function figure(data,hero) {
  const src=safeUrl(hero?data.image:(data.cardImage||data.image),true);
  if(!src) return '';
  const credits=(Array.isArray(data.credits)?data.credits:[]).map(item=>link(item)).filter(Boolean);
  if(hero&&data.crop&&credits.length) credits.push(esc(data.crop));
  const attr=hero?'hero-image bento-surface rounded-[28px] photo':data.category==='Мед'?'honey':'photo';
  return '<figure class="'+attr+'"><img src="'+esc(src)+'" alt="'+esc(hero?data.alt:(data.cardAlt||data.alt))+'"'+
    (hero?'':' loading="lazy"')+' referrerpolicy="no-referrer">'+(credits.length?'<figcaption>'+credits.join(' · ')+'</figcaption>':'')+'</figure>';
}
function prose(body) {
  const inline=line=>esc(line).replace(/\*\*([^*\n]+)\*\*/g,'<strong>$1</strong>');
  return String(body??'').trim().split(/\n[ \t]*\n/).filter(Boolean).map(block=>
    /^## [^\n]+$/.test(block)?'<h2 class="section-title">'+inline(block.slice(3))+'</h2>':'<p>'+inline(block).replace(/\n/g,'<br>')+'</p>'
  ).join('\n');
}
function meta(html,name,value) {
  const marker='content="';
  return html.replace(new RegExp('<meta (?:name|property)="'+name+'" content="[^"]*">'),match=>
    match.slice(0,match.indexOf(marker)+marker.length)+esc(value)+'">');
}
const dataScript=(html,value)=>html.replace(/<script type="application\/ld\+json">[\s\S]*?<\/script>/,
  ()=>'<script type="application/ld+json">'+embedded(value)+'</script>');
function list(articles) {
  const shell=template(read(),'/blog/');
  const cards=articles.map(({slug,published:d})=>{
    const url=articlePath(slug);
    return '<article class="card bento-surface rounded-[28px]">'+figure(d,false)+
      '<div class="copy"><p class="eyebrow">'+esc(d.category)+'</p><h2 class="section-title"><a href="'+url+'">'+esc(d.title)+'</a></h2>'+
      '<p class="desc">'+esc(d.description)+'</p><a class="btn-glass" href="'+url+'" aria-label="Читати: '+esc(d.title)+'">Читати статтю <span aria-hidden="true">→</span></a></div></article>';
  }).join('');
  return dataScript(shell.replace(/<div class="blog-grid">[\s\S]*?(?:<!-- \/blog-grid -->|<\/main>)/,(m)=>m.endsWith('<!-- /blog-grid -->')?'<div class="blog-grid">'+cards+'</div><!-- /blog-grid -->':'<div class="blog-grid">'+cards+'</div></main>'),
    {'@context':'https://schema.org','@graph':[
      {'@type':'Blog',name:'Блог медової крамнички «Медар»',url:origin+'/blog/',inLanguage:'uk-UA'},
      {'@type':'BreadcrumbList',itemListElement:[
        {'@type':'ListItem',position:1,name:'Головна',item:origin+'/'},
        {'@type':'ListItem',position:2,name:'Блог',item:origin+'/blog/'}
      ]},
      {'@type':'FAQPage',mainEntity:[
        {'@type':'Question',name:'Як відрізнити натуральний сирий мед від перегрітого?',acceptedAnswer:{'@type':'Answer',text:'Натуральний сирий мед з часом природно кристалізується, має виразний квітковий аромат без карамельної гіркоти й не розшаровується на рідку воду та осад.'}},
        {'@type':'Question',name:'Як правильно зберігати мед і карпатські трави вдома?',acceptedAnswer:{'@type':'Answer',text:'Мед зберігайте у щільно закритій скляній тарі за температури +10…+20 °C подалі від сонця, а карпатський іван-чай — у сухому темному місці без сторонніх запахів.'}}
      ]},
      {'@type':'ItemList',itemListElement:articles.map(({slug,published},i)=>({'@type':'ListItem',position:i+1,url:origin+articlePath(slug),name:published.title}))}
    ]});
}
function fitBlogTitle(raw, suffix=' | Блог Медар', max=60) {
  const clean=String(raw||'').replace(/\s+/g,' ').trim();
  const full=clean+suffix;
  if(full.length<=max) return full;
  if(clean.length<=max) return clean;
  return clean.slice(0,max-1).trimEnd()+'…';
}
function detail(row) {
  const {slug,published:d}=row;
  const pathname=articlePath(slug), url=origin+pathname, img=safeUrl(d.image,true);
  const title=fitBlogTitle(d.title);
  let shell=template(read('chomu-med-krystalizuietsia'),pathname)
    .replace(/<title>.*?<\/title>/,()=>'<title>'+esc(title)+'</title>')
    .replace(/<link rel="canonical" href="[^"]*">/,()=>'<link rel="canonical" href="'+url+'">');
  for(const name of ['description','og:description','twitter:description']) shell=meta(shell,name,d.description);
  for(const name of ['og:title','twitter:title']) shell=meta(shell,name,title);
  for(const name of ['og:image','twitter:image']) shell=meta(shell,name,img.startsWith('/')?origin+img:img);
  shell=meta(shell,'og:url',url);
  const sources=(Array.isArray(d.sources)?d.sources:[]).map(item=>link(item,true)).filter(Boolean);
  const content='<article><header class="article-head"><a class="back" href="/blog/"><span aria-hidden="true">←</span> До блогу</a>'+
    '<p class="eyebrow">'+esc(d.category)+'</p><h1 class="display-title">'+esc(d.title)+'</h1><p class="lead">'+esc(d.description)+'</p></header>'+
    figure(d,true)+'<div class="prose">'+prose(d.body)+(sources.length?'<section class="sources bento-surface rounded-2xl" aria-labelledby="sources-heading">'+
      '<h2 id="sources-heading">Першоджерело</h2><ul><li>'+sources.join('</li><li>')+'</li></ul></section>':'')+'</div></article>';
  shell=shell.replace(/(<main id="main"[^>]*>)[\s\S]*?<\/main>/,(_,main)=>main+content+'</main>');
  return dataScript(shell,{'@context':'https://schema.org','@graph':[
    {'@type':'BlogPosting',headline:d.title,
      description:d.description,image:img.startsWith('/')?origin+img:img,url,mainEntityOfPage:url,inLanguage:'uk-UA',
      articleSection:d.category,datePublished:date(row.published_at),dateModified:date(row.published_updated_at),
      author:{'@type':'Organization',name:byline,url:origin+'/'},publisher:{'@type':'Organization',name:byline,url:origin+'/'}},
    {'@type':'BreadcrumbList',itemListElement:[
      {'@type':'ListItem',position:1,name:'Головна',item:origin+'/'},
      {'@type':'ListItem',position:2,name:'Блог',item:origin+'/blog/'},
      {'@type':'ListItem',position:3,name:d.title,item:url}
    ]}
  ]});
}
function sitemap(articles) {
  const paths=[['/',null],['/catalog/',null],['/blog/',null],...articles.map(a=>[articlePath(a.slug),date(a.published_updated_at)])];
  return '<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">'+
    paths.map(([p,d])=>'<url><loc>'+esc(origin+p)+'</loc>'+(d?'<lastmod>'+esc(d)+'</lastmod>':'')+'</url>').join('')+'</urlset>';
}
function fallback(view,slug) {
  if(view==='list') return template(read(),'/blog/');
  if(view==='sitemap') return sitemap([...seedSlugs].map(slug=>({slug,published_updated_at:'2026-12-16'})));
  if(seedSlugs.has(slug)) return template(read(slug),articlePath(slug));
  return null;
}
module.exports={safeUrl,articlePath,list,detail,sitemap,fallback};
