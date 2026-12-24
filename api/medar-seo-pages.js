'use strict';

const {product, projectList, productId, match} = require('../server/medar-prom-catalog-projection');
const {renderCatalog, renderProduct, renderNotFound} = require('../server/medar-product-view');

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

function handlerFactory(env = process.env, request = fetch) {
  return async (req, res) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'same-origin');
    res.setHeader('Content-Type', 'text/html; charset=utf-8');

    const method = req.method;
    if (!['GET', 'HEAD'].includes(method)) {
      res.setHeader('Allow', 'GET, HEAD');
      res.statusCode = 405;
      return res.end('Method Not Allowed');
    }

    const incoming = new URL(req.url, 'http://localhost');
    const query = incoming.searchParams;
    const productMatch = /^\/product\/([^/]+)(?:\/index\.html|\/)?$/.exec(incoming.pathname);
    const catalogMatch = /^\/catalog(?:\/index\.html|\/)?$/.test(incoming.pathname);
    const sitemapMatch = incoming.pathname === '/sitemap-products.xml';
    const view = sitemapMatch ? 'sitemap' : productMatch ? 'product' : catalogMatch ? 'catalog' : query.get('view');
    const id = productMatch?.[1] || query.get('id') || '';

    const send = (status, body, cache = 'public, s-maxage=300, stale-while-revalidate=600', type = 'text/html; charset=utf-8') => {
      res.setHeader('Content-Type', type);
      res.setHeader('Cache-Control', cache);
      res.statusCode = status;
      return res.end(method === 'HEAD' ? '' : body);
    };

    try {
      if (view === 'product' && !match(productId, id)) {
        return send(404, renderNotFound(env), 'no-store');
      }
      if (!['catalog', 'product', 'sitemap'].includes(view)) {
        return send(404, renderNotFound(env), 'no-store');
      }

      const catalog = await fetchPublishedCatalog(env, request);
      if (view === 'sitemap') {
        const {getOrigin} = require('../server/medar-product-view');
        const origin = getOrigin(env);
        const escXml = v => String(v ?? '').replace(/[&<>"']/g, c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'})[c]);
        const urls = ['/catalog/', ...(catalog?.products || []).map(p => `/product/${p.id}/`)];
        const xml = '<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">' +
          urls.map(u => `<url><loc>${escXml(origin + u)}</loc></url>`).join('') + '</urlset>';
        return send(200, xml, catalog ? undefined : 'no-store', 'application/xml; charset=utf-8');
      }
      if (!catalog) {
        if (view === 'catalog') {
          return send(200, renderCatalog({categories: [], products: []}, env), 'no-store');
        }
        return send(503, renderNotFound(env), 'no-store');
      }

      if (view === 'catalog') {
        return send(200, renderCatalog(catalog, env));
      }

      const found = catalog.products.find(p => p.id === id);
      if (!found) {
        return send(404, renderNotFound(env), 'no-store');
      }

      const related = catalog.products
        .filter(p => p.id !== found.id && p.inStock !== false)
        .sort((a, b) => Number(b.categoryId === found.categoryId) - Number(a.categoryId === found.categoryId))
        .slice(0, 4);

      return send(200, renderProduct(found, {categories: catalog.categories, related}, env));
    } catch {
      return send(503, renderNotFound(env), 'no-store');
    }
  };
}

module.exports = handlerFactory();
module.exports.handlerFactory = handlerFactory;
module.exports.fetchPublishedCatalog = fetchPublishedCatalog;
