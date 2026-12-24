'use strict';

const {productId, match} = require('./medar-prom-catalog-projection');

const DEFAULT_ORIGIN = 'https://medarstore.vercel.app';
const BRAND_NAME = 'Медова крамничка «Медар»';

const getOrigin = env => String((env && env.SITE_URL) || process.env.SITE_URL || DEFAULT_ORIGIN).trim().replace(/\/+$/, '');
const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'})[c]);
const embedded = value => JSON.stringify(value).replace(/</g, '\\u003c').replace(/>/g, '\\u003e').replace(/&/g, '\\u0026');

const plainText = (value, maxLen = 160) => {
  const clean = String(value ?? '')
    .replace(/<[^>]*>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (clean.length <= maxLen) return clean;
  return clean.slice(0, maxLen - 1).trimEnd() + '…';
};

const formatPriceNumber = priceMinor => {
  const num = Number(priceMinor) / 100;
  return Number.isInteger(num) ? String(num) : num.toFixed(2);
};

const formatPriceUah = priceMinor => `${formatPriceNumber(priceMinor)} ₴`;

const unitLabel = product => {
  if (product.declaredSalesUnit && String(product.declaredSalesUnit).trim()) return String(product.declaredSalesUnit).trim();
  if (product.salesUnit === 'kilogram') return 'кг';
  if (product.salesUnit === '100g') return '100 г';
  return 'шт.';
};

const safeImageUrl = (raw, origin) => {
  if (typeof raw !== 'string' || !raw.trim()) return `${origin}/assets/hero_featured.webp`;
  const val = raw.trim();
  if (val.startsWith('/')) return `${origin}${val}`;
  if (/^https:\/\//i.test(val)) return val;
  return `${origin}/assets/hero_featured.webp`;
};

const shell = ({origin, title, description, canonical, ogType = 'website', ogImage, jsonLd, body}) => `<!doctype html>
<html lang="uk">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>${esc(title)}</title>
  <meta name="description" content="${esc(description)}" />
  <meta name="robots" content="index, follow, max-image-preview:large" />
  <link rel="canonical" href="${esc(canonical)}" />
  <meta property="og:type" content="${esc(ogType)}" />
  <meta property="og:locale" content="uk_UA" />
  <meta property="og:site_name" content="${esc(BRAND_NAME)}" />
  <meta property="og:title" content="${esc(title)}" />
  <meta property="og:description" content="${esc(description)}" />
  <meta property="og:url" content="${esc(canonical)}" />
  <meta property="og:image" content="${esc(ogImage)}" />
  <meta name="twitter:card" content="summary_large_image" />
  <meta name="twitter:title" content="${esc(title)}" />
  <meta name="twitter:description" content="${esc(description)}" />
  <meta name="twitter:image" content="${esc(ogImage)}" />
  <link rel="icon" type="image/x-icon" href="/favicon.ico?v=honey3d1" />
  <link rel="icon" type="image/png" sizes="32x32" href="/assets/favicon-32.png?v=honey3d1" />
  <link rel="apple-touch-icon" sizes="180x180" href="/assets/apple-touch-icon.png?v=honey3d1" />
  <link rel="stylesheet" href="/tailwind.css?v=20261216e" />
  <script type="application/ld+json">${embedded(jsonLd)}</script>
</head>
<body class="bg-[#FAF7F2] text-[#111113] antialiased">
  <header class="sticky top-0 z-30 bg-[#FAF7F2]/95 backdrop-blur-md border-b border-black/[0.07]">
    <div class="max-w-[1280px] mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-4">
      <a href="/" class="flex items-center gap-2 shrink-0" title="${esc(BRAND_NAME)}">
        <img src="/assets/logo_medar.webp?v=honey3d2" alt="Медар™" class="h-10 w-auto object-contain" />
      </a>
      <nav class="hidden md:flex items-center gap-1.5 text-[13px] font-semibold text-[#52525B]" aria-label="Основна навігація">
        <a href="/" class="px-3.5 py-1.5 rounded-full hover:text-[#111113] transition">Головна</a>
        <a href="/catalog/" class="px-3.5 py-1.5 rounded-full hover:text-[#111113] transition">Каталог</a>
        <a href="/#/catalog?cat=gifts" class="px-3.5 py-1.5 rounded-full hover:text-[#111113] transition">Бокси</a>
        <a href="/#/contacts" class="px-3.5 py-1.5 rounded-full hover:text-[#111113] transition">Контакти</a>
        <a href="/blog/" class="px-3.5 py-1.5 rounded-full hover:text-[#111113] transition">Блог</a>
      </nav>
      <a href="/#/cart" class="inline-flex items-center gap-2 px-4 py-2 rounded-full bg-[#111113] text-white text-xs font-semibold hover:opacity-90 transition">
        Кошик
      </a>
    </div>
  </header>
  <main class="max-w-[1280px] mx-auto px-4 sm:px-6 py-8 sm:py-12 min-h-[72vh]">
    ${body}
  </main>
  <footer class="max-w-[1280px] mx-auto px-4 sm:px-6 pt-10 pb-12 mt-10 border-t border-black/[0.07] text-xs text-[#6E6E73]">
    <div class="grid grid-cols-1 md:grid-cols-12 gap-8">
      <div class="md:col-span-5 space-y-2">
        <img src="/assets/logo_medar.webp?v=honey3d2" alt="Медар™" class="h-12 w-auto object-contain" />
        <p class="leading-relaxed max-w-sm">Медова крамничка в Одесі. Натуральний мед, повітряний крем-мед, горіхи в акації та бджолопродукти з 2018 року.</p>
      </div>
      <div class="md:col-span-4 space-y-1.5">
        <div class="font-bold text-[#111113]">Крамничка в Одесі</div>
        <div>просп. Князя Володимира Великого, 137г</div>
        <div>Пн–Сб: 09:00–18:00 • Нд: 09:00–17:00</div>
        <div><a href="tel:+380996235283" class="hover:text-[#111113]">+380 99 623 52 83</a></div>
      </div>
      <div class="md:col-span-3 space-y-1.5">
        <div class="font-bold text-[#111113]">Навігація</div>
        <div><a href="/" class="hover:text-[#111113]">Головна</a></div>
        <div><a href="/catalog/" class="hover:text-[#111113]">Каталог продукції</a></div>
        <div><a href="/blog/" class="hover:text-[#111113]">Блог</a></div>
      </div>
    </div>
  </footer>
</body>
</html>`;

function renderCatalog({categories = [], products = []} = {}, env) {
  const origin = getOrigin(env);
  const canonical = `${origin}/catalog/`;
  const title = 'Каталог натурального меду та бджолопродуктів | Медар';
  const description = 'Актуальний каталог натурального сирого меду, крем-меду, горіхів у меді та бджолопродуктів від крамнички «Медар» (Одеса). Доставка по Україні від 1 100 ₴ безкоштовно.';
  const catMap = new Map(categories.map(c => [c.id, c.name]));

  const cards = products.map(p => {
    const img = safeImageUrl(p.imageUrls?.[0], origin);
    const catName = catMap.get(p.categoryId) || '';
    const available = p.inStock !== false;
    return `<article class="bg-white border border-black/[0.07] rounded-[24px] overflow-hidden flex flex-col">
      <a href="/product/${esc(p.id)}/" class="block aspect-[4/3] bg-[#F4EFE7] overflow-hidden">
        <img src="${esc(img)}" alt="${esc(p.name)}" loading="lazy" class="w-full h-full object-cover" />
      </a>
      <div class="p-4 flex flex-col flex-1 gap-2">
        ${catName ? `<p class="text-[11px] font-bold uppercase tracking-wider text-[#B45309]">${esc(catName)}</p>` : ''}
        <h2 class="text-base font-extrabold leading-snug"><a href="/product/${esc(p.id)}/" class="hover:text-[#B45309] transition">${esc(p.name)}</a></h2>
        <p class="text-xs text-[#52525B] mt-auto">${available ? 'В наявності' : 'Немає в наявності'}</p>
        <div class="flex items-center justify-between gap-2 pt-1">
          <span class="text-lg font-extrabold">${esc(formatPriceUah(p.priceMinor))}<span class="text-xs font-medium text-[#6E6E73]"> / ${esc(unitLabel(p))}</span></span>
          <a href="/product/${esc(p.id)}/" class="px-3.5 py-1.5 rounded-full bg-[#111113] text-white text-xs font-semibold hover:opacity-90 transition">Детальніше</a>
        </div>
      </div>
    </article>`;
  }).join('\n');

  const jsonLd = {
    '@context': 'https://schema.org',
    '@graph': [
      {
        '@type': 'BreadcrumbList',
        itemListElement: [
          {'@type': 'ListItem', position: 1, name: 'Головна', item: `${origin}/`},
          {'@type': 'ListItem', position: 2, name: 'Каталог', item: canonical}
        ]
      },
      {
        '@type': 'ItemList',
        name: 'Каталог крамнички «Медар»',
        url: canonical,
        numberOfItems: products.length,
        itemListElement: products.slice(0, 100).map((p, i) => ({
          '@type': 'ListItem',
          position: i + 1,
          url: `${origin}/product/${p.id}/`,
          name: p.name
        }))
      }
    ]
  };

  const body = `
    <nav class="text-xs text-[#6E6E73] mb-4" aria-label="Хлібні крихти">
      <a href="/" class="hover:text-[#111113]">Головна</a> <span aria-hidden="true">/</span> <span class="text-[#111113] font-semibold">Каталог</span>
    </nav>
    <div class="mb-8 space-y-2">
      <h1 class="text-3xl sm:text-4xl font-extrabold tracking-tight">Каталог продукції</h1>
      <p class="text-sm sm:text-base text-[#52525B] max-w-2xl">Натуральний сирий мед, крем-мед, горіхи в меді та бджолопродукти. Відправка Новою Поштою та Укрпоштою, безкоштовно від 1 100 ₴.</p>
      <p class="text-xs"><a href="/#/catalog" class="font-semibold text-[#B45309] hover:underline">Відкрити інтерактивний каталог із фільтрами →</a></p>
    </div>
    ${products.length ? `<div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-5">${cards}</div>` : `<div class="bg-white border border-black/[0.07] rounded-[24px] p-8 text-center text-sm text-[#52525B]">Каталог тимчасово оновлюється. <a href="/#/catalog" class="underline font-semibold text-[#111113]">Спробувати відкрити вітрину →</a></div>`}
  `;

  return shell({origin, title, description, canonical, ogImage: `${origin}/assets/hero_featured.webp`, jsonLd, body});
}

function renderProduct(product, {categories = [], related = []} = {}, env) {
  const origin = getOrigin(env);
  if (!product || !match(productId, product.id)) return null;
  const canonical = `${origin}/product/${product.id}/`;
  const catName = categories.find(c => c.id === product.categoryId)?.name || 'Каталог';
  const rawTitle = (product.seoTitleUk && product.seoTitleUk.trim()) || `${product.name} — купити | Медар`;
  const description = (product.seoDescriptionUk && plainText(product.seoDescriptionUk, 160))
    || plainText(product.description, 160)
    || `${product.name} у медовій крамничці «Медар» (Одеса). Доставка по Україні від 1 100 ₴ безкоштовно.`;
  const images = (Array.isArray(product.imageUrls) && product.imageUrls.length ? product.imageUrls : ['/assets/hero_featured.webp'])
    .map(u => safeImageUrl(u, origin));
  const priceStr = formatPriceNumber(product.priceMinor);
  const available = product.inStock !== false;
  const unit = unitLabel(product);

  const traits = Array.isArray(product.characteristics)
    ? product.characteristics.filter(t => t && t.name && t.value)
    : [];

  const specsHtml = traits.length
    ? `<section class="mt-8">
        <h2 class="text-xl font-extrabold mb-3">Характеристики</h2>
        <div class="bg-white border border-black/[0.07] rounded-[20px] overflow-hidden">
          <table class="w-full text-sm text-left border-collapse">
            <tbody>
              ${traits.map((t, idx) => `<tr class="${idx < traits.length - 1 ? 'border-b border-black/[0.06]' : ''}">
                <th class="py-2.5 px-4 font-semibold text-[#52525B] w-1/2">${esc(t.name)}</th>
                <td class="py-2.5 px-4 text-[#111113]">${esc(t.value)}${t.unit ? ' ' + esc(t.unit) : ''}</td>
              </tr>`).join('')}
            </tbody>
          </table>
        </div>
      </section>`
    : '';

  const relatedHtml = related.length
    ? `<section class="mt-12">
        <h2 class="text-xl font-extrabold mb-4">Також у крамничці</h2>
        <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          ${related.slice(0, 4).map(r => `<article class="bg-white border border-black/[0.07] rounded-[20px] p-3 flex items-center gap-3">
            <img src="${esc(safeImageUrl(r.imageUrls?.[0], origin))}" alt="${esc(r.name)}" loading="lazy" class="w-16 h-16 rounded-xl object-cover shrink-0 bg-[#F4EFE7]" />
            <div class="min-w-0">
              <h3 class="text-xs font-extrabold leading-snug line-clamp-2"><a href="/product/${esc(r.id)}/" class="hover:text-[#B45309]">${esc(r.name)}</a></h3>
              <div class="text-xs font-bold text-[#52525B] mt-1">${esc(formatPriceUah(r.priceMinor))}</div>
            </div>
          </article>`).join('')}
        </div>
      </section>`
    : '';

  const descParagraphs = plainText(product.description, 4000)
    ? `<section class="mt-8">
        <h2 class="text-xl font-extrabold mb-3">Опис товару</h2>
        <p class="text-sm sm:text-base text-[#3F3F46] leading-relaxed whitespace-pre-line">${esc(plainText(product.description, 4000))}</p>
      </section>`
    : '';

  const jsonLd = {
    '@context': 'https://schema.org',
    '@graph': [
      {
        '@type': 'Product',
        '@id': `${canonical}#product`,
        name: product.name,
        sku: product.sku || undefined,
        image: images,
        description,
        brand: {'@type': 'Brand', name: 'Медар'},
        offers: {
          '@type': 'Offer',
          url: canonical,
          priceCurrency: 'UAH',
          price: priceStr,
          availability: available ? 'https://schema.org/InStock' : 'https://schema.org/OutOfStock',
          seller: {'@type': 'Organization', name: BRAND_NAME, url: `${origin}/`}
        }
      },
      {
        '@type': 'BreadcrumbList',
        itemListElement: [
          {'@type': 'ListItem', position: 1, name: 'Головна', item: `${origin}/`},
          {'@type': 'ListItem', position: 2, name: 'Каталог', item: `${origin}/catalog/`},
          {'@type': 'ListItem', position: 3, name: product.name, item: canonical}
        ]
      }
    ]
  };

  const body = `
    <nav class="text-xs text-[#6E6E73] mb-6" aria-label="Хлібні крихти">
      <a href="/" class="hover:text-[#111113]">Головна</a> <span aria-hidden="true">/</span>
      <a href="/catalog/" class="hover:text-[#111113]">Каталог</a> <span aria-hidden="true">/</span>
      <span class="text-[#111113] font-semibold">${esc(product.name)}</span>
    </nav>
    <div class="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
      <div class="lg:col-span-6 bg-white border border-black/[0.07] rounded-[28px] overflow-hidden aspect-[4/3]">
        <img src="${esc(images[0])}" alt="${esc(product.name)}" fetchpriority="high" class="w-full h-full object-cover" />
      </div>
      <div class="lg:col-span-6 space-y-5">
        <div>
          <p class="text-xs font-bold uppercase tracking-wider text-[#B45309] mb-1.5">${esc(catName)}</p>
          <h1 class="text-2xl sm:text-4xl font-extrabold tracking-tight leading-tight">${esc(product.name)}</h1>
          ${product.sku ? `<p class="text-xs text-[#6E6E73] mt-1">Артикул: ${esc(product.sku)}</p>` : ''}
        </div>
        <div class="flex items-baseline gap-2">
          <span class="text-3xl font-extrabold">${esc(formatPriceUah(product.priceMinor))}</span>
          <span class="text-sm text-[#6E6E73]">/ ${esc(unit)}</span>
        </div>
        <p class="inline-flex items-center gap-2 text-xs font-bold px-3 py-1.5 rounded-full ${available ? 'bg-emerald-50 text-emerald-700' : 'bg-zinc-100 text-zinc-600'}">
          ${available ? 'В наявності' : 'Немає в наявності'}
        </p>
        <div class="flex flex-wrap gap-3 pt-1">
          <a href="/#/product/${esc(product.id)}" class="inline-flex items-center justify-center px-6 py-3 rounded-full bg-[#111113] text-white text-sm font-bold hover:opacity-90 transition">
            ${available ? 'Купити в крамничці →' : 'Відкрити в крамничці →'}
          </a>
          <a href="/catalog/" class="inline-flex items-center justify-center px-5 py-3 rounded-full bg-white border border-black/[0.12] text-sm font-semibold hover:bg-black/[0.03] transition">
            Увесь каталог
          </a>
        </div>
        <ul class="bg-white border border-black/[0.07] rounded-[20px] p-4 text-xs sm:text-sm text-[#52525B] space-y-1.5">
          <li><strong>Доставка:</strong> Нова Пошта та Укрпошта (відправка до 16:00 у той же день). Безкоштовно від 1 100 ₴.</li>
          <li><strong>Самовивіз в Одесі:</strong> просп. Князя Володимира Великого, 137г — за 15 хв після оформлення.</li>
          <li><strong>Оплата:</strong> карткою онлайн або при отриманні (післяплата).</li>
        </ul>
      </div>
    </div>
    ${descParagraphs}
    ${specsHtml}
    ${relatedHtml}
  `;

  return shell({origin, title: rawTitle, description, canonical, ogType: 'product', ogImage: images[0], jsonLd, body});
}

function renderNotFound(env) {
  const origin = getOrigin(env);
  return shell({
    origin,
    title: 'Товар не знайдено | Медар',
    description: 'Сторінку товару не знайдено. Перейдіть до каталогу медової крамнички «Медар».',
    canonical: `${origin}/catalog/`,
    ogImage: `${origin}/assets/hero_featured.webp`,
    jsonLd: {'@context': 'https://schema.org', '@type': 'WebPage', name: 'Товар не знайдено'},
    body: `<div class="bg-white border border-black/[0.07] rounded-[28px] p-10 text-center max-w-lg mx-auto space-y-4">
      <h1 class="text-2xl font-extrabold">Товар не знайдено</h1>
      <p class="text-sm text-[#52525B]">Можливо, його вже немає в наявності або посилання застаріло.</p>
      <a href="/catalog/" class="inline-flex px-5 py-2.5 rounded-full bg-[#111113] text-white text-sm font-semibold">Перейти до каталогу</a>
    </div>`
  });
}

module.exports = {getOrigin, formatPriceNumber, renderCatalog, renderProduct, renderNotFound};
