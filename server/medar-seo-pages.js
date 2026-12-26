'use strict';

const {product, projectList, productId, match} = require('./medar-prom-catalog-projection');
const {renderHomeRu, renderCatalog, renderProduct, renderNotFound, getOrigin} = require('./medar-product-view');

async function fetchPublishedCatalog(env, request = fetch) {
  const url = env.SUPABASE_URL?.replace(/\/$/, '');
  const secret = env.MEDAR_DB_SECRET_KEY;
  if (!/^https:\/\/[a-z0-9-]+\.supabase\.co$/.test(url) || !secret?.startsWith('sb_secret_')) {
    return null;
  }
  const response = await request(url + '/rest/v1/rpc/medar_prom_catalog_v1', {
    method: 'POST',
    headers: {apikey: secret, Accept: 'application/json', 'Content-Type': 'application/json'},
    body: '{}',
    redirect: 'error',
    signal: AbortSignal.timeout(6500)
  });
  if (!response.ok) return null;
  const data = await response.json();
  return projectList(data, row => {
    const count = row.availableUnits;
    return {
      ...product(row),
      inStock: Number.isSafeInteger(count) && count >= 0 ? count > 0 : row.inStock === true,
      ...(Number.isSafeInteger(count) && count >= 0 ? {availableUnits: count} : {})
    };
  });
}

async function attachRuTranslations(catalog, env, request = fetch) {
  const url = env.SUPABASE_URL?.replace(/\/$/, '');
  const secret = env.MEDAR_DB_SECRET_KEY;
  if (!catalog || !/^https:\/\/[a-z0-9-]+\.supabase\.co$/.test(url) || !secret?.startsWith('sb_secret_')) {
    return catalog;
  }
  const headers = {apikey: secret, Accept: 'application/json'};
  const [prodRes, catRes] = await Promise.all([
    request(url + '/rest/v1/medar_products?select=id,name_ru,description_ru&published=eq.true&limit=500', {
      method: 'GET', headers, redirect: 'error', signal: AbortSignal.timeout(4000)
    }).catch(() => null),
    request(url + '/rest/v1/medar_prom_catalog_categories?select=id,name_ru&limit=500', {
      method: 'GET', headers, redirect: 'error', signal: AbortSignal.timeout(4000)
    }).catch(() => null)
  ]);

  const prodMap = new Map();
  if (prodRes?.ok) {
    const rows = await prodRes.json().catch(() => null);
    if (Array.isArray(rows)) {
      for (const r of rows) {
        if (r && typeof r.id === 'string') prodMap.set(r.id, r);
      }
    }
  }
  const catMap = new Map();
  if (catRes?.ok) {
    const rows = await catRes.json().catch(() => null);
    if (Array.isArray(rows)) {
      for (const r of rows) {
        if (r && typeof r.id === 'string') catMap.set(r.id, r);
      }
    }
  }

  return {
    categories: catalog.categories.map(c => {
      const tr = catMap.get(String(c.id));
      return tr?.name_ru ? {...c, nameRu: tr.name_ru} : c;
    }),
    products: catalog.products.map(p => {
      const tr = prodMap.get(p.id);
      if (!tr) return p;
      return {
        ...p,
        ...(tr.name_ru ? {nameRu: tr.name_ru} : {}),
        ...(tr.description_ru ? {descriptionRu: tr.description_ru} : {})
      };
    })
  };
}

const DEFAULT_SETTINGS = Object.freeze({
  freeShippingUah: 1000,
  productDiscounts: {},
  delivery: {novaposhta: true, ukrposhta: true, pickup: true}
});

async function fetchStoreSettings(env, request = fetch) {
  const url = env.SUPABASE_URL?.replace(/\/$/, '');
  const secret = env.MEDAR_DB_SECRET_KEY;
  if (!/^https:\/\/[a-z0-9-]+\.supabase\.co$/.test(url) || !secret?.startsWith('sb_secret_')) {
    return DEFAULT_SETTINGS;
  }
  try {
    const response = await request(url + '/rest/v1/medar_store_settings?select=free_shipping_kop,product_discounts,novaposhta,ukrposhta,pickup&id=eq.1', {
      method: 'GET',
      headers: {apikey: secret, Accept: 'application/json'},
      redirect: 'error',
      signal: AbortSignal.timeout(4000)
    });
    if (!response?.ok) return DEFAULT_SETTINGS;
    const rows = await response.json().catch(() => null);
    if (!Array.isArray(rows) || rows.length !== 1 || !rows[0] || typeof rows[0] !== 'object' || Array.isArray(rows[0].products)) {
      return DEFAULT_SETTINGS;
    }
    const r = rows[0];
    const freeShippingUah = Number.isInteger(r.free_shipping_kop) && r.free_shipping_kop >= 0 && r.free_shipping_kop <= 10000000
      ? Math.round(r.free_shipping_kop / 100)
      : DEFAULT_SETTINGS.freeShippingUah;
    const productDiscounts = {};
    if (r.product_discounts && typeof r.product_discounts === 'object' && !Array.isArray(r.product_discounts)) {
      for (const [k, v] of Object.entries(r.product_discounts)) {
        const n = Number(v);
        if (/^[A-Za-z0-9_-]{1,64}$/.test(k) && Number.isInteger(n) && n >= 1 && n <= 99) productDiscounts[k] = n;
      }
    }
    const delivery = {
      novaposhta: typeof r.novaposhta === 'boolean' ? r.novaposhta : true,
      ukrposhta: typeof r.ukrposhta === 'boolean' ? r.ukrposhta : true,
      pickup: typeof r.pickup === 'boolean' ? r.pickup : true
    };
    return {freeShippingUah, productDiscounts, delivery};
  } catch {
    return DEFAULT_SETTINGS;
  }
}

function applyProductDiscounts(catalog, productDiscounts) {
  if (!catalog || !productDiscounts || !Object.keys(productDiscounts).length) return catalog;
  return {
    ...catalog,
    products: catalog.products.map(p => {
      const pct = Number(productDiscounts[p.id]);
      if (!Number.isInteger(pct) || pct < 1 || pct > 99 || !Number.isSafeInteger(p.priceMinor) || p.priceMinor < 1) return p;
      return {
        ...p,
        oldPriceMinor: p.priceMinor,
        discountPercent: pct,
        priceMinor: Math.max(1, Math.round(p.priceMinor * (100 - pct) / 100))
      };
    })
  };
}

function handlerFactory(env = process.env, request = fetch) {
  return async (req, res) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'same-origin');
    res.setHeader('Vary', 'User-Agent');
    res.setHeader('Content-Type', 'text/html; charset=utf-8');

    const method = req.method;
    if (!['GET', 'HEAD'].includes(method)) {
      res.setHeader('Allow', 'GET, HEAD');
      res.statusCode = 405;
      return res.end('Method Not Allowed');
    }

    const incoming = new URL(req.url, 'http://localhost');
    const query = incoming.searchParams;
    const rawView = query.get('view') || '';

    const ruProductMatch = /^\/ru\/product\/([^/]+)(?:\/index\.html|\/)?$/.exec(incoming.pathname);
    const ruCatalogMatch = /^\/ru\/catalog(?:\/index\.html|\/)?$/.test(incoming.pathname);
    const ruHomeMatch = /^\/ru(?:\/index\.html|\/)?$/.test(incoming.pathname);
    const productMatch = /^\/product\/([^/]+)(?:\/index\.html|\/)?$/.exec(incoming.pathname);
    const catalogMatch = /^\/catalog(?:\/index\.html|\/)?$/.test(incoming.pathname);
    const sitemapMatch = incoming.pathname === '/sitemap-products.xml' || rawView === 'sitemap-products';

    let lang = query.get('lang') === 'ru' ? 'ru' : 'uk';
    let view = rawView;
    let id = query.get('id') || '';

    if (sitemapMatch) {
      view = 'sitemap';
    } else if (ruProductMatch) {
      view = 'product'; lang = 'ru'; id = ruProductMatch[1];
    } else if (ruCatalogMatch) {
      view = 'catalog'; lang = 'ru';
    } else if (ruHomeMatch || rawView === 'home-ru') {
      view = 'home'; lang = 'ru';
    } else if (productMatch) {
      view = 'product'; lang = 'uk'; id = productMatch[1];
    } else if (catalogMatch) {
      view = 'catalog'; lang = 'uk';
    }

    const send = (status, body, cache = 'public, s-maxage=300, stale-while-revalidate=600', type = 'text/html; charset=utf-8') => {
      res.setHeader('Content-Type', type);
      res.setHeader('Cache-Control', cache);
      res.statusCode = status;
      return res.end(method === 'HEAD' ? '' : body);
    };

    try {
      if (view === 'home' && lang === 'ru') {
        const settings = await fetchStoreSettings(env, request);
        const body = renderHomeRu(env).replaceAll('1 100', settings.freeShippingUah.toLocaleString('uk-UA'));
        return send(200, body);
      }
      if (view === 'product' && !match(productId, id)) {
        return send(404, renderNotFound(env, lang), 'no-store');
      }
      if (!['catalog', 'product', 'sitemap'].includes(view)) {
        return send(404, renderNotFound(env, lang), 'no-store');
      }

      const [rawCatalog, settings] = await Promise.all([
        fetchPublishedCatalog(env, request),
        view === 'sitemap' ? Promise.resolve(DEFAULT_SETTINGS) : fetchStoreSettings(env, request)
      ]);
      let catalog = rawCatalog;
      if (view === 'sitemap') {
        const origin = getOrigin(env);
        const escXml = v => String(v ?? '').replace(/[&<>"']/g, c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'})[c]);
        const productIds = (catalog?.products || []).map(p => p.id);
        const urls = [
          '/ru/',
          '/catalog/',
          '/ru/catalog/',
          ...productIds.flatMap(pid => [`/product/${pid}/`, `/ru/product/${pid}/`])
        ];
        const xml = '<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">' +
          urls.map(u => `<url><loc>${escXml(origin + u)}</loc></url>`).join('') + '</urlset>';
        return send(200, xml, catalog ? undefined : 'no-store', 'application/xml; charset=utf-8');
      }
      if (!catalog) {
        if (view === 'catalog') {
          const html = renderCatalog({categories: [], products: []}, env, lang).replaceAll('1 100', settings.freeShippingUah.toLocaleString('uk-UA'));
          return send(200, html, 'no-store');
        }
        return send(503, renderNotFound(env, lang), 'no-store');
      }

      catalog = applyProductDiscounts(catalog, settings.productDiscounts);
      if (lang === 'ru') {
        catalog = await attachRuTranslations(catalog, env, request);
      }

      const freeStr = settings.freeShippingUah.toLocaleString('uk-UA');
      if (view === 'catalog') {
        const category=query.get('cat');
        if(category==='gifts'){
          res.statusCode=302;res.setHeader('Location',(lang==='ru'?'/?lang=ru':'/')+'#/catalog?cat=gifts');
          return res.end();
        }
        if(category && category!=='all'){
          const patterns={honey:/^(?:мед натуральний|натуральн(?:ий|і) мед)/iu,cream:/^крем[- ]мед/iu,apitherapy:/^настоянк|^апітерапі/iu};
          const ids=new Set(catalog.categories.filter(c=>c.id===category||(Object.hasOwn(patterns,category)&&patterns[category].test(c.name))).map(c=>c.id));
          let size=-1;while(size!==ids.size){size=ids.size;for(const c of catalog.categories)if(ids.has(c.parentId))ids.add(c.id);}
          catalog={...catalog,products:catalog.products.filter(p=>ids.has(p.categoryId))};
        }
        return send(200, renderCatalog(catalog, env, lang).replaceAll('1 100', freeStr));
      }

      const found = catalog.products.find(p => p.id === id);
      if (!found) {
        return send(404, renderNotFound(env, lang), 'no-store');
      }

      const related = catalog.products
        .filter(p => p.id !== found.id && p.inStock !== false)
        .sort((a, b) => Number(b.categoryId === found.categoryId) - Number(a.categoryId === found.categoryId))
        .slice(0, 4);

      return send(200, renderProduct(found, {categories: catalog.categories, related}, env, lang).replaceAll('1 100', freeStr));
    } catch {
      return send(503, renderNotFound(env, lang), 'no-store');
    }
  };
}

module.exports = handlerFactory();
module.exports.handlerFactory = handlerFactory;
module.exports.fetchPublishedCatalog = fetchPublishedCatalog;
module.exports.attachRuTranslations = attachRuTranslations;
module.exports.fetchStoreSettings = fetchStoreSettings;
