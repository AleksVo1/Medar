'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {handlerFactory} = require('../server/medar-seo-pages');
const blogHandlerFactory = require('../api/medar-blog').handlerFactory;
const {sitemap} = require('../server/medar-blog-view');

const env = {
  SUPABASE_URL: 'https://demo.supabase.co',
  MEDAR_DB_SECRET_KEY: 'sb_secret_test',
  SITE_URL: 'https://medar.ua/'
};

const sampleCatalog = {
  categories: [{id: '10', parentId: null, name: 'Натуральний мед'}],
  products: [
    {
      id: 'prom-12345',
      sku: 'MED-001',
      categoryId: '10',
      name: 'Акацієвий мед <script>alert(1)</script>',
      description: 'Рідкий мед білої акації без цукру.',
      priceMinor: 31000,
      salesUnit: 'piece',
      declaredSalesUnit: '350 мл',
      imageUrls: ['https://images.prom.ua/example_acacia.webp'],
      characteristics: [{name: 'Вологість', unit: '%', value: '17.2'}],
      seoTitleUk: 'Акацієвий мед 350 мл | Медар',
      seoDescriptionUk: 'Купити сирий акацієвий мед 350 мл з доставкою по Україні.',
      availableUnits: 5
    },
    {
      id: 'nuts-mix',
      sku: 'MED-002',
      categoryId: '10',
      name: 'Горіхи в меді',
      description: 'Асорті горіхів у меді акації.',
      priceMinor: 42550,
      salesUnit: 'piece',
      declaredSalesUnit: 'шт.',
      imageUrls: [],
      characteristics: [],
      seoTitleUk: null,
      seoDescriptionUk: null,
      availableUnits: 0
    }
  ]
};

function mockRes() {
  const headers = new Map();
  let body = '';
  return {
    statusCode: 0,
    headers,
    setHeader(k, v) { headers.set(k.toLowerCase(), v); },
    end(chunk = '') { body += chunk; return body; },
    get body() { return body; }
  };
}

const mockFetch = () => Promise.resolve({
  ok: true,
  json: async () => sampleCatalog
});

test('catalog page renders SSR HTML with ItemList JSON-LD and normalized SITE_URL', async () => {
  const handler = handlerFactory(env, mockFetch);
  const res = mockRes();
  await handler({method: 'GET', url: '/catalog/'}, res);
  assert.equal(res.statusCode, 200);
  assert.match(res.body, /<link rel="canonical" href="https:\/\/medar\.ua\/catalog\/"/);
  assert.match(res.body, /"@type":"ItemList"/);
  assert.match(res.body, /href="\/product\/prom-12345\/"/);
  assert.match(res.body, /310 ₴/);
  assert.doesNotMatch(res.body, /<script>alert\(1\)<\/script>/);
});

test('product page renders Product + Offer JSON-LD, specs table, and XSS-safe output', async () => {
  const handler = handlerFactory(env, mockFetch);
  const res = mockRes();
  await handler({method: 'GET', url: '/product/prom-12345/'}, res);
  assert.equal(res.statusCode, 200);
  assert.match(res.body, /<title>Акацієвий мед 350 мл \| Медар<\/title>/);
  assert.match(res.body, /<link rel="canonical" href="https:\/\/medar\.ua\/product\/prom-12345\/"/);
  assert.match(res.body, /"priceCurrency":"UAH"/);
  assert.match(res.body, /"price":"310"/);
  assert.match(res.body, /"availability":"https:\/\/schema\.org\/InStock"/);
  assert.match(res.body, /Вологість/);
  assert.match(res.body, /17\.2 %/);
  assert.match(res.body, /href="\/#\/product\/prom-12345"/);
  assert.doesNotMatch(res.body, /<script>alert\(1\)<\/script>/);
});

test('out-of-stock product marks OutOfStock and formats fractional price', async () => {
  const handler = handlerFactory(env, mockFetch);
  const res = mockRes();
  await handler({method: 'GET', url: '/product/nuts-mix/'}, res);
  assert.equal(res.statusCode, 200);
  assert.match(res.body, /"price":"425\.50"/);
  assert.match(res.body, /"availability":"https:\/\/schema\.org\/OutOfStock"/);
});

test('invalid or unknown product id returns 404', async () => {
  const handler = handlerFactory(env, mockFetch);
  const bad = mockRes();
  await handler({method: 'GET', url: '/product/../../etc/passwd'}, bad);
  assert.equal(bad.statusCode, 404);

  const missing = mockRes();
  await handler({method: 'GET', url: '/product/prom-999999/'}, missing);
  assert.equal(missing.statusCode, 404);
});

test('sitemap-products.xml includes /catalog/ and valid product URLs', async () => {
  const handler = handlerFactory(env, mockFetch);
  const res = mockRes();
  await handler({method: 'GET', url: '/sitemap-products.xml'}, res);
  assert.equal(res.statusCode, 200);
  assert.equal(res.headers.get('vary'), 'User-Agent');
  assert.equal(res.headers.get('content-type'), 'application/xml; charset=utf-8');
  assert.match(res.body, /https:\/\/medar\.ua\/catalog\/<\/loc>/);
  assert.match(res.body, /https:\/\/medar\.ua\/product\/prom-12345\/<\/loc>/);
  assert.match(res.body, /https:\/\/medar\.ua\/product\/nuts-mix\/<\/loc>/);

  const blogXml = sitemap([{slug: 'chomu-med-krystalizuietsia', published_updated_at: '2026-12-24'}]);
  assert.match(blogXml, /\/catalog\/<\/loc>/);
  assert.doesNotMatch(blogXml, /\/bdzhilka\/<\/loc>/);
  assert.match(blogXml, /\/blog\/articles\/chomu-med-krystalizuietsia\/<\/loc>/);

  const delegated = mockRes();
  await blogHandlerFactory(env, mockFetch)({method: 'GET', url: '/api/medar-blog?view=sitemap-products'}, delegated);
  assert.equal(delegated.statusCode, 200);
  assert.match(delegated.body, /https:\/\/medar\.ua\/product\/prom-12345\/<\/loc>/);
  assert.match(delegated.body, /https:\/\/medar\.ua\/ru\/<\/loc>/);
  assert.match(delegated.body, /https:\/\/medar\.ua\/ru\/catalog\/<\/loc>/);
  assert.match(delegated.body, /https:\/\/medar\.ua\/ru\/product\/prom-12345\/<\/loc>/);
});

test('RU homepage, catalog, and product pages render Russian SEO, translations, and reciprocal hreflang', async () => {
  const ruFetch = url => {
    const s = String(url);
    if (s.includes('medar_prom_catalog_v1')) {
      return Promise.resolve({ok: true, json: async () => sampleCatalog});
    }
    if (s.includes('medar_products')) {
      return Promise.resolve({
        ok: true,
        json: async () => [{id: 'prom-12345', name_ru: 'Акациевый мед', description_ru: 'Жидкий мед белой акации без сахара.'}]
      });
    }
    if (s.includes('medar_prom_catalog_categories')) {
      return Promise.resolve({
        ok: true,
        json: async () => [{id: '10', name_ru: 'Натуральный мед'}]
      });
    }
    return Promise.resolve({ok: false, json: async () => null});
  };
  const handler = handlerFactory(env, ruFetch);

  const home = mockRes();
  await handler({method: 'GET', url: '/ru/'}, home);
  assert.equal(home.statusCode, 200);
  assert.match(home.body, /<html lang="ru">/);
  assert.match(home.body, /hreflang="uk-UA" href="https:\/\/medar\.ua\/"/);
  assert.match(home.body, /hreflang="ru-UA" href="https:\/\/medar\.ua\/ru\/"/);
  assert.match(home.body, /Натуральный сырой мед в Одессе/);

  const cat = mockRes();
  await handler({method: 'GET', url: '/ru/catalog/'}, cat);
  assert.equal(cat.statusCode, 200);
  assert.match(cat.body, /<link rel="canonical" href="https:\/\/medar\.ua\/ru\/catalog\/"/);
  assert.match(cat.body, /Акациевый мед/);
  assert.match(cat.body, /Натуральный мед/);

  const prod = mockRes();
  await handler({method: 'GET', url: '/ru/product/prom-12345/'}, prod);
  assert.equal(prod.statusCode, 200);
  assert.match(prod.body, /<link rel="canonical" href="https:\/\/medar\.ua\/ru\/product\/prom-12345\/"/);
  assert.match(prod.body, /hreflang="uk-UA" href="https:\/\/medar\.ua\/product\/prom-12345\/"/);
  assert.match(prod.body, /hreflang="ru-UA" href="https:\/\/medar\.ua\/ru\/product\/prom-12345\/"/);
  assert.match(prod.body, /"name":"Акациевый мед"/);
  assert.match(prod.body, /Жидкий мед белой акации без сахара\./);
  assert.match(prod.body, /Купить в лавке →/);
  assert.match(prod.body, /"@type":"FAQPage"/);
  assert.match(cat.body, /"@type":"FAQPage"/);
});

test('long product titles are cleanly capped to <= 60 chars', async () => {
  const longCatalog = {
    categories: sampleCatalog.categories,
    products: [{
      ...sampleCatalog.products[0],
      id: 'prom-77777',
      name: 'Крем під повіки "Волошка" з пептидами та гіалуроновою кислотою, 20мл',
      seoTitleUk: null
    }]
  };
  const handler = handlerFactory(env, () => Promise.resolve({ok: true, json: async () => longCatalog}));
  const res = mockRes();
  await handler({method: 'GET', url: '/product/prom-77777/'}, res);
  assert.equal(res.statusCode, 200);
  const m = /<title>(.*?)<\/title>/.exec(res.body);
  assert.ok(m && m[1].length <= 60, `Expected <=60 chars, got ${m?.[1]?.length}: ${m?.[1]}`);
  assert.match(m[1], /\| Медар$/);
});

test('SSR product page applies Admin free_shipping_kop and product_discounts from medar_store_settings', async () => {
  const settingsFetch = url => {
    const s = String(url);
    if (s.includes('medar_store_settings')) {
      return Promise.resolve({
        ok: true,
        json: async () => [{
          free_shipping_kop: 95000,
          product_discounts: {'prom-12345': 10},
          novaposhta: true,
          ukrposhta: true,
          pickup: true
        }]
      });
    }
    return Promise.resolve({ok: true, json: async () => sampleCatalog});
  };
  const handler = handlerFactory(env, settingsFetch);
  const res = mockRes();
  await handler({method: 'GET', url: '/product/prom-12345/'}, res);
  assert.equal(res.statusCode, 200);
  assert.match(res.body, /"price":"279"/);
  assert.match(res.body, /950 ₴/);
});
test('catalog shortcuts select the category tree; gifts use the published bundle storefront', async () => {
 const handler=handlerFactory(env,mockFetch);
 const honey=mockRes();await handler({method:'GET',url:'/catalog/?cat=honey'},honey);
 assert.equal(honey.statusCode,200);assert.match(honey.body,/prom-12345/);
 const absent=mockRes();await handler({method:'GET',url:'/catalog/?cat=999999'},absent);
 assert.equal(absent.statusCode,200);assert.doesNotMatch(absent.body,/href="\/product\/prom-12345\/"/);
 const gifts=mockRes();await handler({method:'GET',url:'/catalog/?cat=gifts'},gifts);
 assert.equal(gifts.statusCode,302);assert.equal(gifts.headers.get('location'),'/#/catalog?cat=gifts');
});
