// Public, read-only projection. Prom data never becomes Medar inventory or
// browser state. Keep source rows out of template objects and localStorage.
(() => {
  'use strict';
  const units = new Map([['piece','шт.'], ['kilogram','кг'], ['100g','100 г']]);
  const cdn = /^https:\/\/images\.prom\.ua\/[A-Za-z0-9_./%~-]+\.(?:jpg|jpeg|png|webp|gif|avif)$/;
  const escape = value => String(value ?? '').replace(/[&<>"']/g,
    c => ({'&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;'})[c]);
  const text = value => typeof value === 'string' ? value.trim() : '';
  let published = new Map();
  let snapshot = null, pending = null;
  const metadata = new WeakMap();
  let groups = [];
  const stockFree = id => published.has(id);
  function meta(product) {
    const base=metadata.get(product);
    const overlay=window.MedarSharedStock?.get(product?.id);
    if(!base||!overlay)return base;
    if(overlay.complete)return {...base,inStock:overlay.availableUnits>0,availableUnits:overlay.availableUnits};
    const n=base.availableUnits==null?overlay.availableUnits:Math.min(base.availableUnits,overlay.availableUnits);
    return {...base,inStock:base.inStock&&n>0,availableUnits:n};
  }
  // Reserved IDs never come from browser storage. An omitted row may have
  // been hidden or archived, so an absent/unreachable response is not a grant.
  const isCanonicalId = id => typeof id === 'string' && /^(?:prom-\d+|nuts-mix)$/.test(id);

  function isOwnedPhoto(url,id){
    if(!isCanonicalId(id)||typeof url!=='string')return false;
    const prefix='/api/medar-prom-catalog?photo='+id+'.';
    return url.startsWith(prefix)&&/^[0-9a-f]{64}\.jpg$/.test(url.slice(prefix.length));
  }

  // Match the site's existing shortcuts to the published category tree.
  const shortcuts = [
    ['honey', /^(?:мед натуральний|натуральн(?:ий|і) мед)/iu], ['cream', /^крем[- ]мед/iu],
    ['gifts', /^подарунков|^бокс/iu],
    ['apitherapy', /^настоянк|^апітерапі|^мазі|^фітосироп|^бджолиний підмор|^прополіс|^фітосвічк|^свічки ректальні/iu]
  ];
  const CATEGORY_FIXES = [
    [/^карпатські\s+трав['’ʼ]?яні\s+яні\s+чаї$/iu, 'Карпатські трав’яні чаї'],
    [/^прополіс\s+та\s+продукти\s+з\s+них$/iu, 'Прополіс та продукти з нього'],
    [/^маткові\s+та\s+трутневе\s+молочко$/iu, 'Маткове та трутневе молочко'],
    [/^свічки\s+ректальні$/iu, 'Фітосвічки апітерапевтичні'],
    [/^крем[- ]мед\s+молочний\s*\(натуральні медові десерти\)$/iu, 'Крем-мед молочний'],
    [/^крем[- ]мед\s+шоколадний\s*\(натуральні медові десерти\)$/iu, 'Крем-мед шоколадний'],
    [/^крем[- ]мед\s+з\s+ягодами\s*\(натуральні медові десерти\)$/iu, 'Крем-мед з ягодами'],
    [/^косметичні\s+засоби\s+натуральні,\s*на\s+основі\s+бджолопродуктів$/iu, 'Косметичні засоби з бджолопродуктів']
  ];
  function cleanCategoryDisplayName(raw) {
    let s = text(raw).replace(/\s+/g, ' ');
    if (!s) return '';
    for (const [re, replacement] of CATEGORY_FIXES) {
      if (re.test(s)) return replacement;
    }
    const letters = s.replace(/[^A-Za-zА-Яа-яІіЇїЄєҐґ]/g, '');
    const upper = letters.replace(/[^A-ZА-ЯІЇЄҐ]/g, '');
    if (letters.length >= 4 && upper.length / letters.length > 0.45) {
      s = s.replace(/[А-ЯІЇЄҐ]{3,}/gu, w => w.toLowerCase());
      s = s[0].toUpperCase() + s.slice(1);
    }
    return s;
  }
  function cleanProductDisplayName(raw) {
    return text(raw)
      .replace(/^([^(]+?)\s+у\s+рамці\)/iu, '$1 (у рамці)')
      .replace(/\s+/g, ' ');
  }
  function readCatalog(data) {
    if (!Array.isArray(data?.categories) || !Array.isArray(data?.products)) return false;
    const signature = JSON.stringify(data);
    if (signature === snapshot) return false;
    const nextGroups = [], nextProducts = new Map();
    const tree = new Map();
    for (const row of data.categories) {
      if (!row || typeof row !== 'object') return false;
      const {id, parentId, name}=row;
      if (typeof id === 'string' && /^\d+$/.test(id) && text(name))
        tree.set(id, {id, parentId, name: cleanCategoryDisplayName(name), rawName: text(name), children:[]});
    }
    const roots = [];
    for (const group of tree.values()) (tree.get(group.parentId)?.children || roots).push(group);
    const visited = new Set();
    function visit(group, path = [], aliases = []) {
      if (visited.has(group.id)) return;
      visited.add(group.id);
      const categories = [...path, group.id];
      if (!path.length) aliases = shortcuts.filter(([,pattern]) => pattern.test(group.rawName) || pattern.test(group.name)).map(([id]) => id);
      group.filterIds = [...categories, ...aliases];
      nextGroups.push({id:group.id, label:escape(group.name), depth:path.length});
      for (const child of group.children) visit(child, categories, aliases);
    }
    for (const root of roots) visit(root);

    for (const row of data.products) {
      const group = tree.get(row?.categoryId);
      if (!group?.filterIds || !isCanonicalId(row.id)
        || !text(row.name) || !Number.isSafeInteger(row.priceMinor) || row.priceMinor < 1 || !units.has(row.salesUnit)) continue;
      const gallery = Array.isArray(row.imageUrls) ? row.imageUrls.filter(url => typeof url === 'string' && ((cdn.test(url) && !url.includes('..')) || isOwnedPhoto(url,row.id))) : [];
      const features = Array.isArray(row.characteristics) ? row.characteristics
        .filter(entry => text(entry?.name) && text(entry.value))
        .map(entry => escape(entry.name + ': ' + entry.value + (text(entry.unit) ? ' ' + entry.unit : ''))) : [];
      const name = cleanProductDisplayName(row.name), sku = text(row.sku), description = text(row.description);
      const product = {
        id:row.id, name:escape(name), sku:escape(sku), desc:escape(description), sub:'',
        cat:group.id, catName:escape(group.name), ch:{site:true}, reviews:[],
        img:gallery[0] || '/assets/logo_medar.webp', gallery, pairings:features,
        variants:[{label:units.get(row.salesUnit), price:row.priceMinor / 100, stock:0}]
      };
      metadata.set(product, {
        name, sku, description, title:text(row.seoTitleUk) || name,
        summary:text(row.seoDescriptionUk) || (description || name).slice(0,160),
        availableUnits:Number.isSafeInteger(row.availableUnits) && row.availableUnits>=0 ? row.availableUnits : null,
        inStock:row.inStock===true, categories:group.filterIds, search:[name, sku, group.name, group.rawName].join(' ').toLowerCase()
      });
      nextProducts.set(row.id, product);
    }
    if (nextProducts.size !== data.products.length || tree.size !== data.categories.length ||
        visited.size !== tree.size) return false;
    const affectsProducts = published.size>0 || nextProducts.size>0;
    published=nextProducts;groups=nextGroups;snapshot=signature;
    return affectsProducts;
  }

  async function fetchCatalog() {
    if (/(^|\.)github\.io$/.test(location.hostname)) return false;
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 12000);
    try {
      const response = await fetch('/api/medar-prom-catalog', {
        credentials:'omit', cache:'no-store', redirect:'error', signal:controller.signal
      });
      if (!response.ok) return false;
      return readCatalog(await response.json());
    } catch { return false; }
    finally { clearTimeout(timeout); }
  }

  function load(){
    if (!pending) pending=fetchCatalog().finally(()=>{pending=null;});
    return pending;
  }

  function merge(localProducts) {
    // The older /medar-catalog overlay can change a local name and price. Give
    // it copies, not the records persisted when saving a cart or an inquiry.
    const local = localProducts.filter(p => !isCanonicalId(p.id)).map(p => ({
      ...p, variants:p.variants?.map(v => ({...v}))
    }));
    window.MedarComments?.applyProducts(local);
    return [...published.values(), ...local];
  }

  function categories(products) {
    const legacy = window.MedarStore.CATEGORIES || [];
    if (!published.size) return legacy;
    const local = new Set(products.filter(p => p.ch?.site && !published.has(p.id)).map(p => p.cat));
    return [...groups, ...legacy.filter(group => local.has(group.id))];
  }
  function maxPrice(products) {
    const limit = products.reduce((max,p) => !p.ch?.site ? max :
      (p.variants || []).reduce((n,v) => Math.max(n, Number(v.price) || 0),max),800);
    return Math.ceil(limit / 10) * 10;
  }
  if (typeof window === 'undefined' && typeof module !== 'undefined') {
    module.exports = {cleanCategoryDisplayName};
    return;
  }
  window.MedarPublished = Object.freeze({
    load, merge, categories, maxPrice, has:stockFree, isCanonicalId, isOwnedPhoto,
    availabilityLabel(product) {
      const stock=meta(product);
      if(!stock?.inStock)return 'Немає в наявності';
      if(stock.availableUnits==null)return 'В наявності';
      const unit=product.variants[0].label, qty=stock.availableUnits;
      return 'В наявності ('+(unit==='100 г' ? (qty*100)+' г' : qty+' '+unit)+')';
    },
    meta,
    matches:(product,id) => product.cat === id || !!metadata.get(product)?.categories.includes(id)
  });
})();
