import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {lstatSync, readdirSync, readFileSync} from 'node:fs';
import {join, resolve} from 'node:path';
import {BASE, files, htmlPaths, images} from './pages-preview-spec.mjs';

assert.equal(process.argv.length,3,'Usage: node scripts/verify-pages.mjs <artifact>');
const root = resolve(process.argv[2]);
assert(lstatSync(root).isDirectory(),'Artifact root must be a regular directory');
function walk(path='') {
  return readdirSync(join(root,path)).flatMap(name => {
    const rel = path ? path+'/'+name : name;
    assert(!name.startsWith('.'),'Unexpected hidden file: '+rel);
    const info = lstatSync(join(root,rel));
    if (info.isDirectory()) return walk(rel);
    assert(info.isFile() && info.nlink===1, 'Links or special files are forbidden: '+rel);
    assert(info.size>0 && info.size<90000,'Unexpected asset size: '+rel);
    return [rel];
  });
}
assert.deepEqual(walk().sort(),files,'The artifact must contain only its reviewed files');
const read = file => readFileSync(join(root,file),'utf8');
for (const file of htmlPaths) {
  const html = read(file);
  assert(/<html lang="uk">/.test(html),'Missing Ukrainian lang: '+file);
  assert(/<meta name="robots" content="noindex,nofollow,noarchive">/.test(html),'Missing indexing directive: '+file);
  assert(html.includes("connect-src 'none'; form-action 'none'"),'Unexpected submission or network policy: '+file);
  assert.equal((html.match(/<h1\b/g)||[]).length,1,'Expected one main heading: '+file);
  assert.equal((html.match(/<script\b/g)||[]).length,file==='index.html'?1:0,'Unexpected script: '+file);
  assert(!/<(?:form|input|button|textarea|iframe|object|embed)\b|\son[a-z]+\s*=|tel:|mailto:|\+380\b|₴|MEDAR10|ПРРО|LiqPay|гіпоалерген|для\s+імунітет|лікувальн|\b★★★★★\b|\b4\.9\b|\b5\.0\b/iu.test(html),'Unexpected transactional or promotional content: '+file);
  const attributes = [...html.matchAll(/\b(?:href|src)="([^"]+)"/g)];
  for (const [, value] of attributes) {
    if (value.startsWith('#')) {
      assert(html.includes('id="'+value.slice(1)+'"'),'Broken fragment in '+file+': '+value);
      continue;
    }
    assert(value.startsWith(BASE), 'Link is not mounted at '+BASE+': '+value);
    const [path, anchor] = value.slice(BASE.length).split('#');
    assert(!path.includes('..')&&!path.includes('%')&&!path.includes('?'),'Unsupported link: '+value);
    const target = !path || path.endsWith('/') ? path+'index.html' : path;
    assert(files.includes(target),'Link leaves the allowlist: '+value);
    if (anchor) assert(read(target).includes('id="'+anchor+'"'),'Broken cross-page anchor: '+value);
  }
}
for (const [name,hash] of Object.entries(images)) {
  assert.equal(createHash('sha256').update(readFileSync(join(root,'assets',name))).digest('hex'),hash,'Unexpected imagery');
}
assert(!/@import\b|\burl\s*\(/i.test(read('pages.css')),'Preview CSS must be self-contained');
const legacy = read('legacy.js');
assert(!/fetch\s*\(|XMLHttpRequest|cookie|WebSocket|storage|\/api\/|checkout|https?:\/\//i.test(legacy),'Unexpected behavior in the legacy-link shim');
assert.equal(read('robots.txt'),'User-agent: *\nDisallow: /Medar/\n');
console.log('Verified '+files.length+' public files: allowlist, noindex, no contact/checkout, no external assets, working project-relative links.');

