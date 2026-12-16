import {createHash} from 'node:crypto';
import {lstatSync, mkdirSync, readdirSync, readFileSync, writeFileSync} from 'node:fs';
import {dirname, join, resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {BASE, address, customerPaths, files, groups, images, products} from './pages-preview-spec.mjs';

const ROOT = fileURLToPath(new URL('../', import.meta.url));
if (process.argv.length !== 3) {
  throw new Error('Usage: node scripts/build-pages.mjs <empty-destination>');
}
const out = resolve(process.argv[2]);
mkdirSync(out,{recursive:true});
if (!lstatSync(out).isDirectory() || readdirSync(out).length) {
  throw new Error('Choose a new, empty output directory.');
}
const put = (name, contents) => {
  if (!files.includes(name)) throw new Error('Unexpected public artifact path: '+name);
  const file = join(out,name);
  mkdirSync(dirname(file),{recursive:true});
  writeFileSync(file,contents,{flag:'wx'});
};
const esc = value => String(value).replace(/[&<>"']/g, char => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]));
const url = (s='') => BASE+s;
const media = name => url('assets/'+name);
const productUrl = p => url('product/'+p.slug+'/');
const mark = '<span class="mark" aria-hidden="true"><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6"><path d="M12 3 20 7.5v9L12 21l-8-4.5v-9L12 3Z"/><path d="M12 7c-1.3 1.9-3.2 3.6-3.2 5.4a3.2 3.2 0 0 0 6.4 0c0-1.8-1.9-3.5-3.2-5.4Z"/></svg></span>';
const basketIcon = '<svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7"><path d="M4.5 8h15l1 12a2 2 0 0 1-2 2h-13a2 2 0 0 1-2-2Z"/><path d="M8 10V6a4 4 0 0 1 8 0v4"/></svg>';
const placeholder = '<div class="placeholder" aria-hidden="true"><svg width="52" height="52" viewBox="0 0 40 40" fill="none" stroke="currentColor" stroke-width="1.2"><path d="m20 3 14 8v18l-14 8-14-8V11Z"/><path d="M20 11c-3 4-6 8-6 12a6 6 0 0 0 12 0c0-4-3-8-6-12Z"/></svg></div>';
function document(title, content, {active='', home=false, team=false} = {}) {
  const brand = `<a class="brand" href="${url()}"${home?' aria-current="page"':''}>${mark}<span><strong>МЕДАР</strong><small><span class="brand-type">Медова крамничка · </span>Одеса</small></span></a>`;
  const link = (path,label) => `<a href="${url(path)}"${active===path?' aria-current="page"':''}>${label}</a>`;
  return `<!doctype html>
<html lang="uk">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex,nofollow,noarchive">
<meta name="referrer" content="no-referrer">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'self'; img-src 'self'; script-src ${home?"'self'":"'none'"}; connect-src 'none'; form-action 'none'; object-src 'none'; base-uri 'none'">
<title>${esc(title)} | Медар</title>
<link rel="stylesheet" href="${url('pages.css')}">
${home ? `<script src="${url('legacy.js')}" defer></script>` : ''}
</head>
<body>
<a class="skip" href="#main">До вмісту</a>
<header class="shell top">
${team ? `<div class="nav">${brand}</div>` : `<nav class="nav" aria-label="Головна навігація">
  ${brand}
  <div class="nav-links">
  ${link('catalog/','Каталог')}
  ${link('contacts/','Контакти')}
  <a class="basket" href="${url('cart/')}" aria-label="Кошик"${active==='cart/'?' aria-current="page"':''}>${basketIcon}<span>Кошик</span></a>
  </div>
</nav>`}
</header>
<main class="shell" id="main">${content}</main>
<footer class="shell footer"><strong>Медар · Одеса</strong>${team?'':`<nav aria-label="Посилання у футері">
  ${link('catalog/','Каталог')}${link('contacts/','Контакти')}${link('cart/','Кошик')}${link('checkout/','Оформлення')}
</nav>`}</footer>
</body>
</html>
`;
}
function card(p) {
  const art = p.image ? `<img src="${media(p.image)}" alt="" width="198" height="120" loading="lazy">` : placeholder;
  return `<article class="card panel">
  ${art}
  <h3>${esc(p.title)}</h3><p>${esc(p.flavor??p.detail)}</p>
  <a href="${productUrl(p)}" aria-label="Переглянути: ${esc(p.title)}">Переглянути <span aria-hidden="true">→</span></a>
</article>`;
}
function cards(list) {return `<div class="cards-wrap"><div class="cards">${list.map(card).join('\n')}</div></div>`;}
const home = `<section class="hero">
  <div class="panel hero-copy copy">
    <p class="label">Медова крамничка · Одеса</p>
    <h1>Знайдіть свій смак меду</h1>
    <p class="lede">Від світлої акації до насиченої гречки. Порівняйте сорти, відкрийте ягідні смаки та перегляньте ідеї для подарунка.</p>
    <a href="${url('catalog/')}" class="cta">Переглянути каталог <span aria-hidden="true">→</span></a>
  </div>
  <figure class="panel illustration">
    <img src="${media('hero_tabletop.webp')}" alt="Ілюстрація: банки меду та подарунковий бокс" width="422" height="284" fetchpriority="high">
  </figure>
</section>
<section class="section" aria-labelledby="featured">
  <header class="section-head"><h2 id="featured">Різні смаки</h2><p class="note">Сортовий мед, крем-мед та подарункові ідеї.</p></header>
  ${cards([products[0],products[2],products.find(p=>p.slug==='set-family')])}
</section>`;
const catalog = `<section class="panel intro">
  <h1>Каталог</h1>
  <p class="lede">Порівняйте смаки й текстури. Ціни та онлайн-замовлення поки недоступні.</p>
  <nav class="catalog-nav" aria-label="Розділи каталогу">${groups.map(g=>`<a href="#${g.id}">${esc(g.title)}</a>`).join('')}</nav>
</section>
${groups.map(g=>`<section class="section" id="${g.id}" aria-labelledby="heading-${g.id}">
  <header class="section-head"><h2 id="heading-${g.id}">${esc(g.title)}</h2></header>
  ${cards(products.filter(p=>p.group===g.id))}
</section>`).join('\n')}`;
function details(p) {
  const group = groups.find(g=>g.id===p.group);
  const art = p.image ? `<img src="${media(p.image)}" alt="Ілюстрація: ${esc(p.title)}" width="198" height="120">` : placeholder;
  return `<nav class="breadcrumb" aria-label="Шлях до сторінки"><a href="${url('catalog/')}#${group.id}">← ${esc(group.title)}</a></nav>
<section class="detail">
  <figure class="panel">${art}</figure>
  <div class="panel copy">
    <p class="label">${esc(group.title)}</p><h1>${esc(p.title)}</h1>
    ${p.flavor?`<p><strong>${esc(p.flavor)}</strong></p>`:''}<p class="lede">${esc(p.detail)}</p>
    <a href="${url('catalog/')}" class="cta">До каталогу</a>
  </div>
</section>`;
}

const contacts = `<section class="panel intro utility">
  <h1>Контакти</h1>
  <p><strong>Медова крамничка «Медар»</strong></p>
  <address>Одеса, ${esc(address)}</address>
  <a href="${url('catalog/')}" class="cta">Переглянути каталог</a>
</section>`;
const inactive = (title, copy, more='') => `<section class="panel intro utility">
  <h1>${esc(title)}</h1><p class="lede">${esc(copy)}</p>
  <a href="${url('catalog/')}" class="cta">До каталогу</a>${more}
</section>`;
const checkoutLink = `<p class="after-link"><a href="${url('checkout/')}" class="text-link">Про оформлення</a></p>`;
const statusLink = `<p class="after-link"><a href="${url('order-success/')}" class="text-link">Статус замовлення</a></p>`;
const admin = `<section class="panel intro utility">
  <h1 id="access-required">Потрібен захищений доступ</h1>
  <p id="access-status" class="lede">Вхід для команди ще недоступний.</p>
  <a href="${url()}" class="cta">До вітрини</a>
</section>`;

const permittedLegacy = Object.fromEntries([
  ...customerPaths.filter(Boolean).map(p=>['/'+p.slice(0,-1),url(p)]),
  ...products.map(p=>['/product/'+p.slug,productUrl(p)])
]);
const legacy = `"use strict";
(() => {
  const paths = ${JSON.stringify(permittedLegacy)};
  const sections = new Set(${JSON.stringify(groups.map(g=>g.id))});
  function restore() {
    if (!["${BASE}","${BASE}index.html"].includes(location.pathname) || !location.hash.startsWith("#/")) return;
    const [path, query=""] = location.hash.slice(1).split("?",2);
    const key = path.replace(/\\/$/,"");
    if (!Object.hasOwn(paths,key)) return;
    const counts = new URLSearchParams(query).getAll("cat");
    const section = key === "/catalog" && counts.length === 1 && sections.has(counts[0]) ? "#"+counts[0] : "";
    location.replace(paths[key]+section);
  }
  restore();
  window.addEventListener("hashchange",restore);
})();
`;

// Use only reviewed binary assets. Hash and chunk checks fail closed.
for (const [name, digest] of Object.entries(images)) {
  const filename = join(ROOT,'assets',name);
  if (!lstatSync(filename).isFile()) throw new Error('Not a regular asset: '+name);
  const data = readFileSync(filename);
  if (createHash('sha256').update(data).digest('hex')!==digest) throw new Error('Asset changed; review before exporting: '+name);
  const container = data.toString('ascii',0,4)==='RIFF' && data.toString('ascii',8,12)==='WEBP';
  const payload = data.toString('ascii',12,16)==='VP8 ' && data.readUInt32LE(4)+8===data.length;
  const size = data.readUInt32LE(16);
  if (!container || !payload || 20+size+(size%2)!==data.length) throw new Error('Unexpected WebP metadata or chunks: '+name);
  put('assets/'+name,data);
}
put('index.html',document('Медова крамничка в Одесі',home,{home:true}));
put('catalog/index.html',document('Каталог',catalog,{active:'catalog/'}));
put('contacts/index.html',document('Контакти',contacts,{active:'contacts/'}));
put('cart/index.html',document('Кошик',inactive('Кошик порожній','Додавати товари через сайт поки не можна.',checkoutLink),{active:'cart/'}));
put('checkout/index.html',document('Оформлення замовлення',inactive('Оформлення замовлення','Онлайн-замовлення наразі недоступні.',statusLink),{active:'checkout/'}));
put('order-success/index.html',document('Статус замовлення',inactive('Підтвердженого замовлення немає','На цій сторінці немає результату оформлення.')));
put('admin.html',document('Доступ для команди',admin,{team:true}));
for (const p of products) put('product/'+p.slug+'/index.html',document(p.title,details(p)));
put('404.html',document('Сторінку не знайдено',`<section class="panel missing"><p class="label">404</p><h1>Сторінку не знайдено</h1><p>Перевірте адресу або поверніться до каталогу.</p><a href="${url('catalog/')}" class="cta">До каталогу</a></section>`));
put('pages.css',readFileSync(join(ROOT,'scripts/pages-preview.css')));
put('legacy.js',legacy);
put('robots.txt','User-agent: *\nDisallow: /Medar/\n');
console.log('Built '+files.length+' allowlisted public preview files in '+out+' for '+BASE);

