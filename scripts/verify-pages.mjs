import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {lstatSync,readdirSync,readFileSync} from 'node:fs';
import {join,resolve} from 'node:path';
import {BASE,address,customerPaths,files,groups,htmlPaths,images,products} from './pages-preview-spec.mjs';

assert.equal(process.argv.length,3,'Usage: node scripts/verify-pages.mjs <artifact>');
const root = resolve(process.argv[2]);
assert(lstatSync(root).isDirectory(),'Artifact root must be a regular directory');
function walk(path='') {
  return readdirSync(join(root,path)).flatMap(name => {
    const rel = path ? path+'/'+name : name;
    assert(!name.startsWith('.'),'Unexpected hidden file: '+rel);
    const info = lstatSync(join(root,rel));
    if (info.isDirectory()) return walk(rel);
    assert(info.isFile() && info.nlink===1,'Links or special files are forbidden: '+rel);
    assert(info.size>0 && info.size<90000,'Unexpected asset size: '+rel);
    return [rel];
  });
}
assert.deepEqual(walk().sort(),files,'The artifact must contain only its reviewed files');
const read = file => readFileSync(join(root,file),'utf8');
const links = html => [...html.matchAll(/\b(?:href|src)="([^"]+)"/g)].map(match=>match[1]);
const visible = html => html.replace(/<[^>]*>/g,' ').replace(/\s+/g,' ').trim();
const forbidden = /<(?:form|input|button|textarea|iframe|object|embed)\b|\son[a-z]+\s*=|tel:|mailto:|\+380\b|₴|MEDAR10|ПРРО|LiqPay|\bUAH\b|\b4\.9\b|\b5\.0\b|★★★★★/iu;
const forbiddenCopy = /демо|лікув|профілакт|імунітет|суглоб|гіпоалерг|без\s+алерген|купити|оплатити|підтверджено успішно|грн/iu;
for (const file of htmlPaths) {
  const html = read(file);
  assert(/<html lang="uk">/.test(html),'Missing Ukrainian lang: '+file);
  assert(/<meta name="robots" content="noindex,nofollow,noarchive">/.test(html),'Missing indexing directive: '+file);
  assert(html.includes("connect-src 'none'; form-action 'none'"),'Unexpected submission or network policy: '+file);
  assert(html.includes(file==='index.html'?"script-src 'self'":"script-src 'none'"),'Unexpected script policy: '+file);
  assert.equal((html.match(/<h1\b/g)||[]).length,1,'Expected one main heading: '+file);
  assert.equal((html.match(/<script\b/g)||[]).length,file==='index.html'?1:0,'Unexpected script: '+file);
  assert(!forbidden.test(html) && !forbiddenCopy.test(visible(html)),'Unexpected transactional, medical, demo or promotional content: '+file);
  assert.equal(visible(html).includes(address),file==='contacts/index.html','Store address must be isolated to contacts');
  assert(!links(html).includes(BASE+'admin.html'),'Administration must not be discoverable in customer navigation');
  for (const value of links(html)) {
    if (value.startsWith('#')) {
      assert(html.includes('id="'+value.slice(1)+'"'),'Broken fragment in '+file+': '+value);
      continue;
    }
    assert(value.startsWith(BASE),'Link is not mounted at '+BASE+': '+value);
    const [path,anchor] = value.slice(BASE.length).split('#');
    assert(!path.includes('..')&&!path.includes('%')&&!path.includes('?'),'Unsupported link: '+value);
    const target = !path || path.endsWith('/') ? path+'index.html' : path;
    assert(files.includes(target),'Link leaves the allowlist: '+value);
    if (anchor) assert(read(target).includes('id="'+anchor+'"'),'Broken cross-page anchor: '+value);
  }
}

const admin = read('admin.html');
assert(admin.includes('<h1 id="access-required">Потрібен захищений доступ</h1>'));
assert(admin.includes('<p id="access-status" class="lede">Вхід для команди ще недоступний.</p>'));
assert.deepEqual(links(admin),[BASE+'pages.css','#main',BASE,BASE]);
assert(!/<(?:nav|table|img|script)\b|password|sessionStorage|localStorage|auth|\/admin\/|\/api\/|checkout/iu.test(admin));
const checkout = read('checkout/index.html');
assert(visible(checkout).includes('Онлайн-замовлення наразі недоступні.'));
const status = read('order-success/index.html');
assert(visible(status).includes('Підтвердженого замовлення немає'));
assert(!visible(status).includes('Замовлення підтверджено'));
for (const product of products.filter(p=>!p.image)) {
  const html = read('product/'+product.slug+'/index.html');
  assert(visible(html).includes('Опис і характеристики ще не додано.'));
  assert(!/<img\b/i.test(html),'No photo for unreviewed item: '+product.slug);
}

for (const [name,hash] of Object.entries(images)) {
  assert.equal(createHash('sha256').update(readFileSync(join(root,'assets',name))).digest('hex'),hash,'Unexpected imagery');
}
assert(!/@import\b|\burl\s*\(/i.test(read('pages.css')),'Preview CSS must be self-contained');
const legacy = read('legacy.js');
assert(!/fetch\s*\(|XMLHttpRequest|cookie|WebSocket|storage|sendBeacon|\/api\/|admin\.html|https?:\/\//i.test(legacy),'Unexpected behavior in the legacy-link shim');
const expectedRoutes = Object.fromEntries([
  ...customerPaths.filter(Boolean).map(path=>['/'+path.slice(0,-1),BASE+path]),
  ...products.map(p=>['/product/'+p.slug,BASE+'product/'+p.slug+'/'])
]);
assert.deepEqual(JSON.parse(legacy.match(/^ *const paths = (.+);$/m)?.[1]),expectedRoutes,'Only expected legacy customer destinations allowed');
assert.deepEqual(JSON.parse(legacy.match(/^ *const sections = new Set\((.+)\);$/m)?.[1]),groups.map(g=>g.id));
assert.equal(read('robots.txt'),'User-agent: *\nDisallow: /Medar/\n');
console.log('Verified '+files.length+' public files: safe customer routes, signed-out access stub, no transaction controls, verified assets, noindex and project links.');

