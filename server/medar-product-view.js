'use strict';

const {productId, match} = require('./medar-prom-catalog-projection');

const {cleanCategoryDisplayName} = require('../assets/prom-catalog');
const {translateText} = require('../assets/medar-i18n');

const DEFAULT_ORIGIN = 'https://medarstore.vercel.app';

const getOrigin = env => String((env && env.SITE_URL) || process.env.SITE_URL || DEFAULT_ORIGIN).trim().replace(/\/+$/, '');
const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'})[c]);
const embedded = value => JSON.stringify(value).replace(/</g, '\\u003c').replace(/>/g, '\\u003e').replace(/&/g, '\\u0026');

const COPY = {
  uk: {
    brand: 'Медова крамничка «Медар»',
    locale: 'uk_UA',
    inLanguage: 'uk-UA',
    navHome: 'Головна',
    navCatalog: 'Каталог',
    navBoxes: 'Бокси',
    navContacts: 'Контакти',
    navBlog: 'Блог',
    navCart: 'Кошик',
    navAria: 'Основна навігація',
    crumbsAria: 'Хлібні крихти',
    footerDesc: 'Медова крамничка в Одесі. Натуральний мед, повітряний крем-мед, горіхи в акації та бджолопродукти з 2018 року.',
    footerStore: 'Крамничка в Одесі',
    footerAddr: 'просп. Князя Володимира Великого, 137г',
    footerHours: 'Пн–Сб: 09:00–18:00 • Нд: 09:00–17:00',
    footerNav: 'Навігація',
    footerCatalog: 'Каталог продукції',
    catalogTitle: 'Каталог натурального меду та бджолопродуктів | Медар',
    catalogDesc: 'Каталог натурального сирого меду, крем-меду, горіхів у меді та бджолопродуктів від крамнички Медар в Одесі. Безкоштовна доставка від 1 100 грн.',
    catalogHeading: 'Каталог натурального меду та бджолопродуктів',
    catalogIntro: 'Натуральний сирий мед без цукру й нагрівання, повітряний крем-мед, горіхи в акації, подарункові бокси та бджолопродукти. Відправка по Україні до 16:00, безкоштовно від 1 100 ₴.',
    catalogSeoHeading: 'Як обрати натуральний мед у крамничці «Медар»',
    catalogSeoCopy: 'Медова крамничка «Медар» працює в Одесі з 2018 року. Ми відбираємо сирий мед без нагрівання та ультрафільтрації з контролем вологості кожної партії: рідкий акацієвий мед (залишається прозорим понад рік), насичений гречаний мед, ніжний крем-мед холодного збивання, добірні горіхи в меді, подарункові набори зі знижкою −10% та продукти апітерапії. Замовлення можна забрати самовивозом на просп. Князя Володимира Великого, 137г після підтвердження готовності або отримати Новою Поштою й Укрпоштою в ударостійкому термопакуванні.',
    faqHeading: 'Часті запитання покупців',
    catalogFaq: [
      {q: 'Як доставляєте скляні банки меду по Україні?', a: 'Кожну скляну банку загортаємо в багатошаровий повітряний захист і щільний гофрокартон. Якщо банка пошкодиться в дорозі — безкоштовно надішлемо заміну в той же день.'},
      {q: 'Скільки коштує доставка і чи є самовивіз в Одесі?', a: 'Відправляємо Новою Поштою та Укрпоштою в день замовлення (до 16:00). Від 1 100 ₴ доставка безкоштовна. Самовивіз в Одесі на просп. Князя Володимира Великого, 137г — безкоштовно після підтвердження готовності.'},
      {q: 'Чи є в меді «Медар» цукор або термічна обробка?', a: 'Ні. Весь мед у каталозі — чистий сирий продукт без додавання цукру, нагрівання й ультрафільтрації, тому зберігає природні ферменти й аромат.'}
    ],
    productFaq: (name, priceUah, available) => [
      {q: `Чи є зараз у наявності ${name} і яка ціна?`, a: `${available ? 'Так, товар у наявності.' : 'Наразі товар тимчасово відсутній.'} Актуальна ціна — ${priceUah}. ${available ? 'Оформити замовлення можна з оплатою при отриманні. Інші доступні способи показано під час оформлення.' : 'Замовлення стане доступним після поповнення запасів.'}`},
      {q: 'Як швидко відправляєте замовлення по Україні?', a: 'Замовлення, оформлені до 16:00, відправляємо в той же день Новою Поштою або Укрпоштою. При сумі від 1 100 ₴ доставка безкоштовна.'},
      {q: 'Чи можна забрати замовлення самовивозом в Одесі?', a: 'Так, у крамничці «Медар» на просп. Князя Володимира Великого, 137г (Пн–Сб 09:00–18:00, Нд 09:00–17:00) безкоштовно після підтвердження готовності.'}
    ],
    catalogInteractive: 'Відкрити інтерактивний каталог із фільтрами →',
    catalogEmpty: 'Каталог тимчасово оновлюється.',
    catalogEmptyLink: 'Спробувати відкрити вітрину →',
    inStock: 'В наявності',
    outOfStock: 'Немає в наявності',
    details: 'Детальніше',
    buy: 'Купити в крамничці →',
    openInShop: 'Відкрити в крамничці →',
    allCatalog: 'Увесь каталог',
    sku: 'Артикул',
    descHeading: 'Опис товару',
    specsHeading: 'Характеристики',
    relatedHeading: 'Також у крамничці',
    productTitleSuffix: 'купити | Медар',
    productTitleShortSuffix: '| Медар',
    productDescFallback: name => `${name} у медовій крамничці «Медар» (Одеса). Доставка по Україні від 1 100 грн безкоштовно.`,
    shippingItems: [
      '<strong>Доставка:</strong> Нова Пошта та Укрпошта (відправка до 16:00 у той же день). Безкоштовно від 1 100 ₴.',
      '<strong>Самовивіз в Одесі:</strong> просп. Князя Володимира Великого, 137г — після підтвердження готовності.',
      '<strong>Оплата:</strong> доступні способи вказано під час оформлення.'
    ],
    notFoundTitle: 'Товар не знайдено | Медар',
    notFoundHeading: 'Товар не знайдено',
    notFoundText: 'Можливо, його вже немає в наявності або посилання застаріло.',
    notFoundBtn: 'Перейти до каталогу',
    unitDefault: 'шт.',
    unitKg: 'кг',
    unit100g: '100 г'
  },
  ru: {
    brand: 'Медовая лавка «Медар»',
    locale: 'ru_UA',
    inLanguage: 'ru-UA',
    navHome: 'Главная',
    navCatalog: 'Каталог',
    navBoxes: 'Боксы',
    navContacts: 'Контакты',
    navBlog: 'Блог',
    navCart: 'Корзина',
    navAria: 'Основная навигация',
    crumbsAria: 'Хлебные крошки',
    footerDesc: 'Медовая лавка в Одессе. Натуральный мед, воздушный крем-мед, орехи в акации и пчелопродукты с 2018 года.',
    footerStore: 'Лавка в Одессе',
    footerAddr: 'просп. Князя Владимира Великого, 137г',
    footerHours: 'Пн–Сб: 09:00–18:00 • Вс: 09:00–17:00',
    footerNav: 'Навигация',
    footerCatalog: 'Каталог продукции',
    catalogTitle: 'Каталог натурального меда и пчелопродуктов | Медар',
    catalogDesc: 'Каталог натурального сырого меда, крем-меда, орехов в меде и пчелопродуктов от лавки Медар в Одессе. Бесплатная доставка от 1 100 грн.',
    catalogHeading: 'Каталог натурального меда и пчелопродуктов',
    catalogIntro: 'Натуральный сырой мед без сахара и нагревания, воздушный крем-мед, орехи в акации, подарочные боксы и пчелопродукты. Доставка по Украине бесплатно от 1 100 ₴.',
    catalogSeoHeading: 'Как выбрать натуральный мед в лавке «Медар»',
    catalogSeoCopy: 'Медовая лавка «Медар» работает в Одессе с 2018 года. Мы отбираем сырой мед без нагревания и ультрафильтрации с контролем влажности каждой партии: жидкий акациевый мед (остается прозрачным больше года), насыщенный гречишный мед, нежный крем-мед холодного взбивания, отборные орехи в меде, подарочные наборы со скидкой −10% и продукты апитерапии. Заказ можно забрать самовывозом на просп. Князя Владимира Великого, 137г после подтверждения готовности или получить Новой Почтой и Укрпочтой в ударопрочной упаковке.',
    faqHeading: 'Частые вопросы покупателей',
    catalogFaq: [
      {q: 'Как доставляете стеклянные банки меда по Украине?', a: 'Каждую стеклянную банку заворачиваем в многослойную воздушную защиту и плотный гофрокартон. Если банка повредится в дороге — бесплатно отправим замену в тот же день.'},
      {q: 'Сколько стоит доставка и есть ли самовывоз в Одессе?', a: 'Отправляем Новой Почтой и Укрпочтой в день заказа (до 16:00). От 1 100 ₴ доставка бесплатная. Самовывоз в Одессе на просп. Князя Владимира Великого, 137г — бесплатно после подтверждения готовности.'},
      {q: 'Есть ли в меде «Медар» сахар или термическая обработка?', a: 'Нет. Весь мед в каталоге — чистый сырой продукт без добавления сахара, нагревания и ультрафильтрации, поэтому сохраняет природные ферменты и аромат.'}
    ],
    productFaq: (name, priceUah, available) => [
      {q: `Есть ли сейчас в наличии ${name} и какая цена?`, a: `${available ? 'Да, товар в наличии.' : 'Сейчас товар временно отсутствует.'} Актуальная цена — ${priceUah}. ${available ? 'Доступные способы оплаты указаны при оформлении.' : 'Заказ станет доступен после поступления товара.'}`},
      {q: 'Как быстро отправляете заказы по Украине?', a: 'Заказы, оформленные до 16:00, отправляем в тот же день Новой Почтой или Укрпочтой. При сумме от 1 100 ₴ доставка бесплатная.'},
      {q: 'Можно ли забрать заказ самовывозом в Одессе?', a: 'Да, в лавке «Медар» на просп. Князя Владимира Великого, 137г (Пн–Сб 09:00–18:00, Вс 09:00–17:00) бесплатно после подтверждения готовности.'}
    ],
    catalogInteractive: 'Открыть интерактивный каталог с фильтрами →',
    catalogEmpty: 'Каталог временно обновляется.',
    catalogEmptyLink: 'Попробовать открыть витрину →',
    inStock: 'В наличии',
    outOfStock: 'Нет в наличии',
    details: 'Подробнее',
    buy: 'Купить в лавке →',
    openInShop: 'Открыть в лавке →',
    allCatalog: 'Весь каталог',
    sku: 'Артикул',
    descHeading: 'Описание товара',
    specsHeading: 'Характеристики',
    relatedHeading: 'Также в лавке',
    productTitleSuffix: 'купить | Медар',
    productTitleShortSuffix: '| Медар',
    productDescFallback: name => `${name} в медовой лавке «Медар» (Одесса). Доставка по Украине от 1 100 грн бесплатно.`,
    shippingItems: [
      '<strong>Доставка:</strong> Новая Почта и Укрпочта (отправка до 16:00 в тот же день). Бесплатно от 1 100 ₴.',
      '<strong>Самовывоз в Одессе:</strong> просп. Князя Владимира Великого, 137г — после подтверждения готовности менеджером.',
      '<strong>Оплата:</strong> доступные способы указаны при оформлении.'
    ],
    notFoundTitle: 'Товар не найден | Медар',
    notFoundHeading: 'Товар не найден',
    notFoundText: 'Возможно, его уже нет в наличии или ссылка устарела.',
    notFoundBtn: 'Перейти в каталог',
    unitDefault: 'шт.',
    unitKg: 'кг',
    unit100g: '100 г'
  }
};

const normLang = lang => (lang === 'ru' ? 'ru' : 'uk');
const prefix = lang => (normLang(lang) === 'ru' ? '/ru' : '');
const spaHash = (lang, route) => (normLang(lang) === 'ru' ? '/?lang=ru#' : '/#') + route;

const plainText = (value, maxLen = 155) => {
  const clean = String(value ?? '')
    .replace(/<[^>]*>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (clean.length <= maxLen) return clean;
  const cut = clean.slice(0, maxLen - 1);
  const sp = cut.lastIndexOf(' ');
  return (sp > maxLen * 0.6 ? cut.slice(0, sp) : cut).trimEnd() + '…';
};

const fitTitle = (name, explicitSeoTitle, lang) => {
  const t = COPY[normLang(lang)];
  const raw = explicitSeoTitle && explicitSeoTitle.trim() ? explicitSeoTitle.trim() : '';
  if (raw && raw.length <= 60) return raw;
  const baseName = String(name ?? '').replace(/[«»"]/g, '').replace(/\s+/g, ' ').trim();
  const full = `${baseName} — ${t.productTitleSuffix}`;
  if (full.length <= 60) return full;
  const shortSuffix = ` ${t.productTitleShortSuffix}`;
  const maxBase = Math.max(16, 60 - shortSuffix.length);
  if (baseName.length <= maxBase) return baseName + shortSuffix;
  const sliced = baseName.slice(0, maxBase);
  const sp = sliced.lastIndexOf(' ');
  return (sp > 12 ? sliced.slice(0, sp) : sliced).replace(/[,;:\-–—]+$/, '').trimEnd() + shortSuffix;
};

const renderFaqHtml = (heading, items) => {
  if (!Array.isArray(items) || !items.length) return '';
  return `<section class="mt-10 bg-white border border-black/[0.07] rounded-[24px] p-6 space-y-4">
      <h2 class="text-xl font-extrabold">${esc(heading)}</h2>
      <div class="space-y-3">
        ${items.map(item => `<details class="border-b border-black/[0.06] pb-3 last:border-b-0 last:pb-0" open>
          <summary class="text-sm font-bold text-[#111113] cursor-pointer">${esc(item.q)}</summary>
          <p class="text-xs sm:text-sm text-[#52525B] leading-relaxed mt-1.5">${esc(item.a)}</p>
        </details>`).join('')}
      </div>
    </section>`;
};

const faqJsonLd = (canonical, items) => ({
  '@type': 'FAQPage',
  '@id': `${canonical}#faq`,
  mainEntity: items.map(item => ({
    '@type': 'Question',
    name: item.q,
    acceptedAnswer: {'@type': 'Answer', text: item.a}
  }))
});

const formatPriceNumber = priceMinor => {
  const num = Number(priceMinor) / 100;
  return Number.isInteger(num) ? String(num) : num.toFixed(2);
};

const formatPriceUah = priceMinor => `${formatPriceNumber(priceMinor)} ₴`;

const unitLabel = (product, lang) => {
  const t = COPY[normLang(lang)];
  if (product.declaredSalesUnit && String(product.declaredSalesUnit).trim()) return String(product.declaredSalesUnit).trim();
  if (product.salesUnit === 'kilogram') return t.unitKg;
  if (product.salesUnit === '100g') return t.unit100g;
  return t.unitDefault;
};

const localizedProduct = (product, lang) => {
  if (normLang(lang) !== 'ru') return product;
  return {
    ...product,
    name: (product.nameRu && product.nameRu.trim()) || product.name,
    description: (product.descriptionRu && product.descriptionRu.trim()) || product.description
  };
};

const localizedCategoryName = (cat, lang) => {
  if (!cat) return '';
  if (normLang(lang) === 'ru') return cat.nameRu?.trim() || translateText(cleanCategoryDisplayName(cat.name), 'ru');
  return cat.name || '';
};

const safeImageUrl = (raw, origin) => {
  if (typeof raw !== 'string' || !raw.trim()) return `${origin}/assets/logo_medar.webp`;
  const val = raw.trim();
  if (val.startsWith('/')) return `${origin}${val}`;
  if (/^https:\/\//i.test(val)) return val;
  return `${origin}/assets/logo_medar.webp`;
};

const shell = ({origin, lang = 'uk', ukPath, ruPath, title, description, canonical, ogType = 'website', ogImage, jsonLd, body}) => {
  const l = normLang(lang);
  const t = COPY[l];
  const base = prefix(l);
  const hreflangTags = ukPath && ruPath
    ? `\n  <link rel="alternate" hreflang="uk-UA" href="${esc(origin + ukPath)}" />\n  <link rel="alternate" hreflang="ru-UA" href="${esc(origin + ruPath)}" />\n  <link rel="alternate" hreflang="x-default" href="${esc(origin + ukPath)}" />`
    : '';

  return `<!doctype html>
<html lang="${l}">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>${esc(title)}</title>
  <meta name="description" content="${esc(description)}" />
  <meta name="robots" content="index, follow, max-image-preview:large" />
  <link rel="canonical" href="${esc(canonical)}" />${hreflangTags}
  <meta property="og:type" content="${esc(ogType)}" />
  <meta property="og:locale" content="${t.locale}" />
  <meta property="og:site_name" content="${esc(t.brand)}" />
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
      <a href="${base || '/'}" class="flex items-center gap-2 shrink-0" title="${esc(t.brand)}" aria-label="${esc(t.brand)}">
        <img src="/assets/logo_medar.webp?v=honey3d2" alt="Медар™" class="h-10 w-auto object-contain" />
      </a>
      <nav class="hidden md:flex items-center gap-1.5 text-[13px] font-semibold text-[#52525B]" aria-label="${esc(t.navAria)}">
        <a href="${base || '/'}" class="px-3.5 py-1.5 rounded-full hover:text-[#111113] transition">${esc(t.navHome)}</a>
        <a href="${base}/catalog/" class="px-3.5 py-1.5 rounded-full hover:text-[#111113] transition">${esc(t.navCatalog)}</a>
        <a href="${spaHash(l, '/catalog?cat=gifts')}" class="px-3.5 py-1.5 rounded-full hover:text-[#111113] transition">${esc(t.navBoxes)}</a>
        <a href="${spaHash(l, '/contacts')}" class="px-3.5 py-1.5 rounded-full hover:text-[#111113] transition">${esc(t.navContacts)}</a>
        <a href="/blog/" class="px-3.5 py-1.5 rounded-full hover:text-[#111113] transition">${esc(t.navBlog)}</a>
      </nav>
      <div class="flex items-center gap-2">
        ${ukPath && ruPath ? `<div class="inline-flex items-center rounded-full border border-black/[0.1] bg-white p-0.5 text-[11px] font-bold">
          <a href="${esc(ukPath)}" class="px-2 py-1 rounded-full ${l === 'uk' ? 'bg-[#111113] text-white' : 'text-[#52525B] hover:text-[#111113]'}">UA</a>
          <a href="${esc(ruPath)}" class="px-2 py-1 rounded-full ${l === 'ru' ? 'bg-[#111113] text-white' : 'text-[#52525B] hover:text-[#111113]'}">RU</a>
        </div>` : ''}
        <a href="${spaHash(l, '/cart')}" class="inline-flex items-center gap-2 px-4 py-2 rounded-full bg-[#111113] text-white text-xs font-semibold hover:opacity-90 transition">
          ${esc(t.navCart)}
        </a>
      </div>
    </div>
  </header>
  <main class="max-w-[1280px] mx-auto px-4 sm:px-6 py-8 sm:py-12 min-h-[72vh]">
    ${body}
  </main>
  <footer class="max-w-[1280px] mx-auto px-4 sm:px-6 pt-10 pb-12 mt-10 border-t border-black/[0.07] text-xs text-[#6E6E73]">
    <div class="grid grid-cols-1 md:grid-cols-12 gap-8">
      <div class="md:col-span-5 space-y-2">
        <img src="/assets/logo_medar.webp?v=honey3d2" alt="Медар™" class="h-12 w-auto object-contain" />
        <p class="leading-relaxed max-w-sm">${esc(t.footerDesc)}</p>
      </div>
      <div class="md:col-span-4 space-y-1.5">
        <div class="font-bold text-[#111113]">${esc(t.footerStore)}</div>
        <div>${esc(t.footerAddr)}</div>
        <div>${esc(t.footerHours)}</div>
        <div><a href="tel:+380996235283" class="hover:text-[#111113]">+380 99 623 52 83</a></div>
      </div>
      <div class="md:col-span-3 space-y-1.5">
        <div class="font-bold text-[#111113]">${esc(t.footerNav)}</div>
        <div><a href="${base || '/'}" class="hover:text-[#111113]">${esc(t.navHome)}</a></div>
        <div><a href="${base}/catalog/" class="hover:text-[#111113]">${esc(t.footerCatalog)}</a></div>
        <div><a href="/blog/" class="hover:text-[#111113]">${esc(t.navBlog)}</a></div>
      </div>
    </div>
  </footer>
</body>
</html>`;
};

function renderHomeRu(env) {
  const origin = getOrigin(env);
  const canonical = `${origin}/ru/`;
  const title = 'Купить натуральный мед в Одессе | Лавка «Медар»';
  const description = 'Натуральный сырой мед с 2018 года: акациевый и гречишный мед, крем-мед, орехи в меде, подарочные боксы и апитерапия. Лавка в Одессе и доставка по Украине.';

  const jsonLd = {
    '@context': 'https://schema.org',
    '@graph': [
      {
        '@type': ['Store', 'LocalBusiness'],
        '@id': `${origin}/ru/#store`,
        name: 'Медовая лавка «Медар»',
        description,
        url: canonical,
        logo: `${origin}/assets/logo_medar.png`,
        image: `${origin}/assets/hero_featured.webp`,
        telephone: '+380996235283',
        priceRange: '₴₴',
        address: {
          '@type': 'PostalAddress',
          streetAddress: 'просп. Князя Владимира Великого, 137г',
          addressLocality: 'Одесса',
          addressRegion: 'Одесская область',
          addressCountry: 'UA'
        },
        geo: {'@type': 'GeoCoordinates', latitude: 46.5889437, longitude: 30.793541},
        openingHoursSpecification: [
          {'@type': 'OpeningHoursSpecification', dayOfWeek: ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'], opens: '09:00', closes: '18:00'},
          {'@type': 'OpeningHoursSpecification', dayOfWeek: ['Sunday'], opens: '09:00', closes: '17:00'}
        ],
        sameAs: ['https://medar.prom.ua/ua/']
      },
      {
        '@type': 'WebSite',
        '@id': `${origin}/ru/#website`,
        url: canonical,
        name: 'Медовая лавка «Медар»',
        inLanguage: 'ru-UA',
        publisher: {'@id': `${origin}/ru/#store`}
      },
      {
        '@type': 'FAQPage',
        '@id': `${origin}/ru/#faq`,
        mainEntity: [
          {
            '@type': 'Question',
            name: 'Не разобьется ли стеклянная банка при доставке Новой Почтой или Укрпочтой?',
            acceptedAnswer: {
              '@type': 'Answer',
              text: 'Каждую стеклянную банку мы заворачиваем в многослойную воздушно-пузырчатую защиту и плотный гофрокартон с фиксаторами. Если банка повредится в дороге — бесплатно отправим новую в тот же день.'
            }
          },
          {
            '@type': 'Question',
            name: 'Откуда мед и действительно ли он без сахара и нагревания?',
            acceptedAnswer: {
              '@type': 'Answer',
              text: 'Работаем с 2018 года и отбираем чистый сырой мед без сахара, нагревания и ультрафильтрации, с контролем влажности и вкуса каждой партии.'
            }
          },
          {
            '@type': 'Question',
            name: 'Как быстро отправляете заказы и какие способы оплаты?',
            acceptedAnswer: {
              '@type': 'Answer',
              text: 'Заказы, оформленные до 16:00, отправляем в тот же день Новой Почтой или Укрпочтой. От 1 100 ₴ — доставка бесплатная.'
            }
          }
        ]
      }
    ]
  };

  const body = `
    <div class="grid grid-cols-1 lg:grid-cols-12 gap-8 items-center">
      <div class="lg:col-span-7 space-y-5">
        <p class="inline-flex items-center px-3 py-1 rounded-full bg-white border border-black/[0.08] text-xs font-bold text-[#B45309]">
          Одесса • Работаем с 2018 года
        </p>
        <h1 class="text-3xl sm:text-5xl font-extrabold tracking-tight leading-tight">
          Натуральный сырой мед в Одессе и с доставкой по Украине
        </h1>
        <p class="text-base text-[#52525B] leading-relaxed max-w-2xl">
          Отбираем чистый мед без сахара, нагревания и ультрафильтрации: акациевый и гречишный мед, воздушный крем-мед, орехи в меде, подарочные боксы и пчелопродукты.
        </p>
        <div class="flex flex-wrap gap-3 pt-1">
          <a href="/ru/catalog/" class="inline-flex items-center justify-center px-6 py-3 rounded-full bg-[#111113] text-white text-sm font-bold hover:opacity-90 transition">
            Перейти в каталог →
          </a>
          <a href="${spaHash('ru', '/catalog?cat=gifts')}" class="inline-flex items-center justify-center px-5 py-3 rounded-full bg-white border border-black/[0.12] text-sm font-semibold hover:bg-black/[0.03] transition">
            Подарочные боксы −10%
          </a>
        </div>
        <ul class="bg-white border border-black/[0.07] rounded-[20px] p-4 text-xs sm:text-sm text-[#52525B] space-y-1.5">
          ${COPY.ru.shippingItems.map(item => `<li>${item}</li>`).join('')}
        </ul>
      </div>
      <div class="lg:col-span-5 rounded-[28px] overflow-hidden bg-[#E8E2D8] aspect-[4/3]">
        <img src="/assets/hero_featured.webp" alt="Акациевый мед Медар" fetchpriority="high" class="w-full h-full object-cover" />
      </div>
    </div>
    <section class="mt-12 grid grid-cols-1 md:grid-cols-3 gap-5">
      <div class="bg-white border border-black/[0.07] rounded-[24px] p-6 space-y-2">
        <h2 class="text-lg font-extrabold">Акациевый и гречишный мед</h2>
        <p class="text-sm text-[#52525B]">Монофлорные сорта с контролем влажности и натурального вкуса каждой партии.</p>
        <a href="/ru/catalog/" class="inline-block text-xs font-bold text-[#B45309] hover:underline pt-1">Смотреть сорта →</a>
      </div>
      <div class="bg-white border border-black/[0.07] rounded-[24px] p-6 space-y-2">
        <h2 class="text-lg font-extrabold">Крем-мед и орехи в акации</h2>
        <p class="text-sm text-[#52525B]">Нежный воздушный крем-мед без сахара и отборные орехи в прозрачном меде акации.</p>
        <a href="/ru/catalog/" class="inline-block text-xs font-bold text-[#B45309] hover:underline pt-1">Открыть каталог →</a>
      </div>
      <div class="bg-white border border-black/[0.07] rounded-[24px] p-6 space-y-2">
        <h2 class="text-lg font-extrabold">Лавка и самовывоз в Одессе</h2>
        <p class="text-sm text-[#52525B]">просп. Князя Владимира Великого, 137г. О готовности заказа сообщим отдельно.</p>
        <a href="${spaHash('ru', '/contacts')}" class="inline-block text-xs font-bold text-[#B45309] hover:underline pt-1">Контакты и график →</a>
      </div>
    </section>
  `;

  return shell({
    origin,
    lang: 'ru',
    ukPath: '/',
    ruPath: '/ru/',
    title,
    description,
    canonical,
    ogImage: `${origin}/assets/hero_featured.webp`,
    jsonLd,
    body
  });
}

function renderCatalog({categories = [], products = []} = {}, env, lang = 'uk') {
  const l = normLang(lang);
  const t = COPY[l];
  const base = prefix(l);
  const origin = getOrigin(env);
  const ukPath = '/catalog/';
  const ruPath = '/ru/catalog/';
  const canonical = `${origin}${base}/catalog/`;
  const catMap = new Map(categories.map(c => [c.id, localizedCategoryName(c, l)]));

  const cards = products.map(raw => {
    const p = localizedProduct(raw, l);
    const img = safeImageUrl(p.imageUrls?.[0], origin);
    const catName = catMap.get(p.categoryId) || '';
    const available = p.inStock !== false;
    return `<article class="bg-white border border-black/[0.07] rounded-[24px] overflow-hidden flex flex-col">
      <a href="${base}/product/${esc(p.id)}/" aria-label="${esc(p.name)}" class="block aspect-[4/3] bg-[#F4EFE7] overflow-hidden">
        <img src="${esc(img)}" alt="${esc(p.name)}" loading="lazy" class="w-full h-full object-cover" />
      </a>
      <div class="p-4 flex flex-col flex-1 gap-2">
        ${catName ? `<p class="text-[11px] font-bold uppercase tracking-wider text-[#B45309]">${esc(catName)}</p>` : ''}
        <h2 class="text-base font-extrabold leading-snug"><a href="${base}/product/${esc(p.id)}/" class="hover:text-[#B45309] transition">${esc(p.name)}</a></h2>
        <p class="text-xs text-[#52525B] mt-auto">${available ? t.inStock : t.outOfStock}</p>
        <div class="flex items-center justify-between gap-2 pt-1">
          <span class="text-lg font-extrabold">${esc(formatPriceUah(p.priceMinor))}<span class="text-xs font-medium text-[#6E6E73]"> / ${esc(unitLabel(p, l))}</span></span>
          <a href="${base}/product/${esc(p.id)}/" class="px-3.5 py-1.5 rounded-full bg-[#111113] text-white text-xs font-semibold hover:opacity-90 transition">${esc(t.details)}</a>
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
          {'@type': 'ListItem', position: 1, name: t.navHome, item: `${origin}${base || '/'}`},
          {'@type': 'ListItem', position: 2, name: t.navCatalog, item: canonical}
        ]
      },
      {
        '@type': 'ItemList',
        name: `${t.catalogHeading} — ${t.brand}`,
        url: canonical,
        numberOfItems: products.length,
        itemListElement: products.slice(0, 100).map((raw, i) => {
          const p = localizedProduct(raw, l);
          return {
            '@type': 'ListItem',
            position: i + 1,
            url: `${origin}${base}/product/${p.id}/`,
            name: p.name
          };
        })
      },
      faqJsonLd(canonical, t.catalogFaq)
    ]
  };

  const body = `
    <nav class="text-xs text-[#6E6E73] mb-4" aria-label="${esc(t.crumbsAria)}">
      <a href="${base || '/'}" class="hover:text-[#111113]">${esc(t.navHome)}</a> <span aria-hidden="true">/</span> <span class="text-[#111113] font-semibold">${esc(t.navCatalog)}</span>
    </nav>
    <div class="mb-8 space-y-2">
      <h1 class="text-3xl sm:text-4xl font-extrabold tracking-tight">${esc(t.catalogHeading)}</h1>
      <p class="text-sm sm:text-base text-[#52525B] max-w-2xl">${esc(t.catalogIntro)}</p>
      <p class="text-xs"><a href="${spaHash(l, '/catalog')}" class="font-semibold text-[#B45309] hover:underline">${esc(t.catalogInteractive)}</a></p>
    </div>
    ${products.length ? `<div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-5">${cards}</div>` : `<div class="bg-white border border-black/[0.07] rounded-[24px] p-8 text-center text-sm text-[#52525B]">${esc(t.catalogEmpty)} <a href="${spaHash(l, '/catalog')}" class="underline font-semibold text-[#111113]">${esc(t.catalogEmptyLink)}</a></div>`}
    <section class="mt-10 bg-white border border-black/[0.07] rounded-[24px] p-6 space-y-2.5">
      <h2 class="text-xl font-extrabold">${esc(t.catalogSeoHeading)}</h2>
      <p class="text-sm text-[#52525B] leading-relaxed">${esc(t.catalogSeoCopy)}</p>
    </section>
    ${renderFaqHtml(t.faqHeading, t.catalogFaq)}
  `;

  return shell({origin, lang: l, ukPath, ruPath, title: t.catalogTitle, description: t.catalogDesc, canonical, ogImage: `${origin}/assets/hero_featured.webp`, jsonLd, body});
}

function renderProduct(rawProduct, {categories = [], related = []} = {}, env, lang = 'uk') {
  const l = normLang(lang);
  const t = COPY[l];
  const base = prefix(l);
  const origin = getOrigin(env);
  if (!rawProduct || !match(productId, rawProduct.id)) return null;
  const product = localizedProduct(rawProduct, l);
  const ukPath = `/product/${product.id}/`;
  const ruPath = `/ru/product/${product.id}/`;
  const canonical = `${origin}${base}/product/${product.id}/`;
  const catName = localizedCategoryName(categories.find(c => c.id === product.categoryId), l) || t.navCatalog;
  const rawTitle = fitTitle(product.name, l === 'uk' ? product.seoTitleUk : null, l);
  const description = (l === 'uk' && product.seoDescriptionUk && plainText(product.seoDescriptionUk, 155))
    || plainText(product.description, 155)
    || t.productDescFallback(product.name);
  const images = (Array.isArray(product.imageUrls) && product.imageUrls.length ? product.imageUrls : ['/assets/hero_featured.webp'])
    .map(u => safeImageUrl(u, origin));
  const priceStr = formatPriceNumber(product.priceMinor);
  const available = product.inStock !== false;
  const unit = unitLabel(product, l);

  const traits = Array.isArray(product.characteristics)
    ? product.characteristics.filter(item => item && item.name && item.value).map(item=>l==='ru'&&item.name==='Вид меду'&&item.value==='Із софори'?{...item,name:'Вид мёда',value:'Из софоры'}:item)
    : [];

  const specsHtml = traits.length
    ? `<section class="mt-8">
        <h2 class="text-xl font-extrabold mb-3">${esc(t.specsHeading)}</h2>
        <div class="bg-white border border-black/[0.07] rounded-[20px] overflow-hidden">
          <table class="w-full text-sm text-left border-collapse">
            <tbody>
              ${traits.map((item, idx) => `<tr class="${idx < traits.length - 1 ? 'border-b border-black/[0.06]' : ''}">
                <th class="py-2.5 px-4 font-semibold text-[#52525B] w-1/2">${esc(item.name)}</th>
                <td class="py-2.5 px-4 text-[#111113]">${esc(item.value)}${item.unit ? ' ' + esc(item.unit) : ''}</td>
              </tr>`).join('')}
            </tbody>
          </table>
        </div>
      </section>`
    : '';

  const relatedHtml = related.length
    ? `<section class="mt-12">
        <h2 class="text-xl font-extrabold mb-4">${esc(t.relatedHeading)}</h2>
        <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          ${related.slice(0, 4).map(raw => {
            const r = localizedProduct(raw, l);
            return `<article class="bg-white border border-black/[0.07] rounded-[20px] p-3 flex items-center gap-3">
            <img src="${esc(safeImageUrl(r.imageUrls?.[0], origin))}" alt="${esc(r.name)}" loading="lazy" class="w-16 h-16 rounded-xl object-cover shrink-0 bg-[#F4EFE7]" />
            <div class="min-w-0">
              <h3 class="text-xs font-extrabold leading-snug line-clamp-2"><a href="${base}/product/${esc(r.id)}/" class="hover:text-[#B45309]">${esc(r.name)}</a></h3>
              <div class="text-xs font-bold text-[#52525B] mt-1">${esc(formatPriceUah(r.priceMinor))}</div>
            </div>
          </article>`;
          }).join('')}
        </div>
      </section>`
    : '';

  const descParagraphs = plainText(product.description, 4000)
    ? `<section class="mt-8">
        <h2 class="text-xl font-extrabold mb-3">${esc(t.descHeading)}</h2>
        <p class="text-sm sm:text-base text-[#3F3F46] leading-relaxed whitespace-pre-line">${esc(plainText(product.description, 4000))}</p>
      </section>`
    : '';

  const pFaq = t.productFaq(product.name, formatPriceUah(product.priceMinor), available);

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
          seller: {'@type': 'Organization', name: t.brand, url: `${origin}${base || '/'}`}
        }
      },
      {
        '@type': 'BreadcrumbList',
        itemListElement: [
          {'@type': 'ListItem', position: 1, name: t.navHome, item: `${origin}${base || '/'}`},
          {'@type': 'ListItem', position: 2, name: t.navCatalog, item: `${origin}${base}/catalog/`},
          {'@type': 'ListItem', position: 3, name: product.name, item: canonical}
        ]
      },
      faqJsonLd(canonical, pFaq)
    ]
  };

  const body = `
    <nav class="text-xs text-[#6E6E73] mb-6" aria-label="${esc(t.crumbsAria)}">
      <a href="${base || '/'}" class="hover:text-[#111113]">${esc(t.navHome)}</a> <span aria-hidden="true">/</span>
      <a href="${base}/catalog/" class="hover:text-[#111113]">${esc(t.navCatalog)}</a> <span aria-hidden="true">/</span>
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
          ${product.sku ? `<p class="text-xs text-[#6E6E73] mt-1">${esc(t.sku)}: ${esc(product.sku)}</p>` : ''}
        </div>
        <div class="flex items-baseline gap-2">
          <span class="text-3xl font-extrabold">${esc(formatPriceUah(product.priceMinor))}</span>
          <span class="text-sm text-[#6E6E73]">/ ${esc(unit)}</span>
        </div>
        <p class="inline-flex items-center gap-2 text-xs font-bold px-3 py-1.5 rounded-full ${available ? 'bg-emerald-50 text-emerald-700' : 'bg-zinc-100 text-zinc-600'}">
          ${available ? t.inStock : t.outOfStock}
        </p>
        <div class="flex flex-wrap gap-3 pt-1">
          <a href="${spaHash(l, '/product/' + esc(product.id))}" class="inline-flex items-center justify-center px-6 py-3 rounded-full bg-[#111113] text-white text-sm font-bold hover:opacity-90 transition">
            ${esc(available ? t.buy : t.openInShop)}
          </a>
          <a href="${base}/catalog/" class="inline-flex items-center justify-center px-5 py-3 rounded-full bg-white border border-black/[0.12] text-sm font-semibold hover:bg-black/[0.03] transition">
            ${esc(t.allCatalog)}
          </a>
        </div>
        <ul class="bg-white border border-black/[0.07] rounded-[20px] p-4 text-xs sm:text-sm text-[#52525B] space-y-1.5">
          ${t.shippingItems.map(item => `<li>${item}</li>`).join('')}
        </ul>
      </div>
    </div>
    ${descParagraphs}
    ${specsHtml}
    ${renderFaqHtml(t.faqHeading, pFaq)}
    ${relatedHtml}
  `;

  return shell({origin, lang: l, ukPath, ruPath, title: rawTitle, description, canonical, ogType: 'product', ogImage: images[0], jsonLd, body});
}

function renderNotFound(env, lang = 'uk') {
  const l = normLang(lang);
  const t = COPY[l];
  const base = prefix(l);
  const origin = getOrigin(env);
  return shell({
    origin,
    lang: l,
    title: t.notFoundTitle,
    description: t.notFoundText,
    canonical: `${origin}${base}/catalog/`,
    ogImage: `${origin}/assets/hero_featured.webp`,
    jsonLd: {'@context': 'https://schema.org', '@type': 'WebPage', name: t.notFoundHeading},
    body: `<div class="bg-white border border-black/[0.07] rounded-[28px] p-10 text-center max-w-lg mx-auto space-y-4">
      <h1 class="text-2xl font-extrabold">${esc(t.notFoundHeading)}</h1>
      <p class="text-sm text-[#52525B]">${esc(t.notFoundText)}</p>
      <a href="${base}/catalog/" class="inline-flex px-5 py-2.5 rounded-full bg-[#111113] text-white text-sm font-semibold">${esc(t.notFoundBtn)}</a>
    </div>`
  });
}

module.exports = {getOrigin, formatPriceNumber, renderHomeRu, renderCatalog, renderProduct, renderNotFound};
