// Shared live state & catalog store for Medar Storefront (/) and Standalone Admin (/admin.html)
(function (global) {
  const STORAGE_KEY = 'medar_platform_state_v5';
  const FREE_SHIPPING = 1000;
  const DEFAULT_LOGO = './assets/logo_medar.webp?v=honey3d2';
  const SYNC_KEY = 'medar_admin_sync_v1';
  const SYNC_CHANNEL = 'medar_admin_sync';

  const CATEGORIES = [
    { id: 'honey', label: 'Мед натуральний' },
    { id: 'comb-honey', label: 'Мед в сотах, стільниковий мед' },
    { id: 'cream', label: 'Крем-мед з ягодами' },
    { id: 'cream-milk', label: 'Крем-мед молочний' },
    { id: 'cream-choco', label: 'Крем-мед шоколадний' },
    { id: 'nuts', label: 'Горіхи та сухофрукти з медом акації' },
    { id: 'honey-mixes', label: 'Корисні суміші з медом' },
    { id: 'gifts', label: 'Подарункові бокси' },
    { id: 'zabrus', label: 'Медовий забрус' },
    { id: 'pollen', label: 'Перга та квітковий пилок' },
    { id: 'royal-jelly', label: 'Маткове та трутневе молочко' },
    { id: 'propolis', label: 'Прополіс та продукти з нього' },
    { id: 'pidmor', label: 'Бджолиний підмор' },
    { id: 'apitherapy', label: 'Настоянки (підмор, прополіс, воскова міль)' },
    { id: 'ointments', label: 'Мазі (з прополісом, на травах)' },
    { id: 'suppositories', label: 'Свічки ректальні' },
    { id: 'phytosyrups', label: 'Фітосиропи' },
    { id: 'teas', label: 'Карпатські трав’яні чаї' },
    { id: 'oils', label: 'Олія сиродавлена' },
    { id: 'extras', label: 'Віск та воскові свічки' },
    { id: 'cosmetics', label: 'Косметичні засоби на основі бджолопродуктів' },
    { id: 'sweets', label: 'Пряники та цукерки медові' },
    { id: 'books', label: 'Література' },
    { id: 'other', label: 'Інші цікаві речі' }
  ];

  const CAT_MAP = CATEGORIES.reduce((acc, c) => { acc[c.id] = c.label; return acc; }, {});

  // Only the profiles originally seeded by Medar's demo are retired.
  const RETIRED_DEMO = new Map([
    ['honey-acacia','HON-ACA'],['nuts-mix','NUT-MIX'],['cream-seabuck','CRM-SBT'],
    ['set-family','SET-FAM-01'],['honey-buckwheat','HON-BCK'],['cream-berry','CRM-BRY'],
    ['cream-choco','CRM-CHK'],['api-course-joints','CRS-JNT-30'],['api-extract','API-EXT'],
    ['wax-candle','CND-WAX']
  ]);

  const DEFAULT_STATE = {
    products: [],
    cart: [],
    boxSlots: [null,null,null],
    orders: [],
    logs: [],
    inquiries: [],
    apiSettings: {
      npApiKey: '',
      upToken: '',
      aiProvider: 'auto'
    },
    branding: {
      logoUrl: DEFAULT_LOGO
    }
  };

  function clone(obj) {
    return JSON.parse(JSON.stringify(obj));
  }

  // Migrate only the discontinued, standalone product-origin badge, never editorial text.
  function cleanProductOrigin(product) {
    if (typeof product?.origin !== 'string') return product;
    const origin = product.origin.replace(/(?:^|\s*•\s*)Перевірена пасіка-партнер\s*$/u, '');
    return origin === product.origin ? product : {...product, origin};
  }

  function load() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return clone(DEFAULT_STATE);
      const parsed = JSON.parse(raw);
      if (!parsed || !Array.isArray(parsed.products)) return clone(DEFAULT_STATE);
      const isDemo = p=>p&&RETIRED_DEMO.has(p.id)&&RETIRED_DEMO.get(p.id)===p.sku;
      parsed.products = parsed.products.filter(p=>p&&!isDemo(p)).map(cleanProductOrigin);
      const activeIds = new Set(parsed.products.map(p=>p.id));
      // A public catalog cart stores references only, never copies of server products.
      const publishedLine = item => /^(?:nuts-mix|prom-[0-9]+)$/.test(item.prodId) &&
        item.vIdx===0 && Number.isInteger(item.qty) && item.qty>=1 && item.qty<=99;
      if(Array.isArray(parsed.cart))parsed.cart = parsed.cart.filter(item=>item&&
        (item.type==='prod'?(activeIds.has(item.prodId)||publishedLine(item)):item.type==='box'?Array.isArray(item.comps)&&item.comps.length>0&&item.comps.every(part=>part&&activeIds.has(part.prodId)):false));
      else parsed.cart=[];
      if(Array.isArray(parsed.boxSlots))parsed.boxSlots = parsed.boxSlots.map(slot=>slot&&activeIds.has(slot.prodId)?slot:null);
      else parsed.boxSlots=[null,null,null];
      if(!Array.isArray(parsed.orders))parsed.orders=[];
      if(!Array.isArray(parsed.logs))parsed.logs=[];
      if(!Array.isArray(parsed.inquiries))parsed.inquiries=[];
      parsed.apiSettings = Object.assign(
        { npApiKey: '', upToken: '', aiProvider: 'auto' },
        parsed.apiSettings || {}
      );
      delete parsed.apiSettings.geminiApiKey;
      delete parsed.apiSettings.openaiApiKey;
      delete parsed.adminAuth;
      if (!parsed.branding || !parsed.branding.logoUrl || /(?:^|\/)logo_medar\.png(?:\?v=honey3d1)?$/i.test(String(parsed.branding.logoUrl).trim())) {
        parsed.branding = { logoUrl: DEFAULT_LOGO };
      }
      return parsed;
    } catch (e) {
      return clone(DEFAULT_STATE);
    }
  }

  function save(st) {
    try {
      const apiSettings={...st.apiSettings};
      delete apiSettings.geminiApiKey;
      delete apiSettings.openaiApiKey;
      const products = Array.isArray(st.products) ? st.products.map(cleanProductOrigin) : st.products;
      localStorage.setItem(STORAGE_KEY, JSON.stringify({...st, products, apiSettings}));
    } catch (e) {}
  }

  function getProduct(st, id) {
    return st.products.find(p => p.id === id);
  }

  function getStock(st, p, vIdx = 0) {
    if (!p) return 0;
    if (p.isBom && p.bom) {
      return p.bom.reduce((m, c) => {
        const rp = getProduct(st, c.refId);
        return Math.min(m, Math.floor((rp?.variants[c.refV]?.stock || 0) / c.qty));
      }, Infinity);
    }
    return p.variants[vIdx]?.stock ?? 0;
  }

  function deduct(st, id, vIdx, qty, reason, actor) {
    const p = getProduct(st, id);
    if (!p) return null;
    const t = new Date().toLocaleTimeString('uk-UA', { hour: '2-digit', minute: '2-digit' });
    let lowWarn = null;
    if (p.isBom && p.bom) {
      p.bom.forEach(c => {
        const rp = getProduct(st, c.refId);
        if (rp && rp.variants[c.refV]) {
          rp.variants[c.refV].stock = Math.max(0, rp.variants[c.refV].stock - c.qty * qty);
        }
      });
      st.logs.unshift({ t, sku: p.sku + ' (BOM)', d: `-${qty} наб.`, r: reason, a: actor });
    } else if (p.variants[vIdx]) {
      p.variants[vIdx].stock = Math.max(0, p.variants[vIdx].stock - qty);
      const rem = p.variants[vIdx].stock;
      st.logs.unshift({ t, sku: `${p.sku} (${p.variants[vIdx].label})`, d: `-${qty} → ${rem} шт.`, r: reason, a: actor });
      if (rem > 0 && rem < 5) lowWarn = `Критичний залишок: ${p.name} (${rem} шт.)`;
    }
    return lowWarn;
  }

  function restore(st, id, vIdx, qty, reason, actor) {
    const p = getProduct(st, id);
    if (!p) return;
    const t = new Date().toLocaleTimeString('uk-UA', { hour: '2-digit', minute: '2-digit' });
    if (p.isBom && p.bom) {
      p.bom.forEach(c => {
        const rp = getProduct(st, c.refId);
        if (rp && rp.variants[c.refV]) rp.variants[c.refV].stock += c.qty * qty;
      });
      st.logs.unshift({ t, sku: p.sku + ' (BOM)', d: `+${qty} наб.`, r: reason, a: actor });
    } else if (p.variants[vIdx]) {
      p.variants[vIdx].stock += qty;
      st.logs.unshift({ t, sku: `${p.sku} (${p.variants[vIdx].label})`, d: `+${qty} → ${p.variants[vIdx].stock}`, r: reason, a: actor });
    }
  }

  // =========================================================================
  // NOVA POSHTA API v2 + UKRPOSHTA API + BUILT-IN DIRECTORY FALLBACK
  // =========================================================================
  const CITY_DIRECTORY = [
    {
      name: 'Одеса', region: 'Одеська обл.', npRef: 'db5c88d0-391c-11dd-90d9-001a92567626', upCityId: '22668',
      npBranches: [
        'Відділення №14: просп. Кн. Володимира Великого, 130',
        'Відділення №1 (до 30 кг): Київське шосе, 27',
        'Відділення №5: вул. Академіка Філатова, 24',
        'Відділення №22: вул. Семена Палія, 93а',
        'Відділення №34: вул. Канатна, 42',
        'Відділення №56: просп. Шевченка, 8в',
        'Відділення №88: вул. Дерибасівська, 19'
      ],
      npPostomats: [
        'Поштомат №1347: вул. Проценка, 50, корп. 1',
        'Поштомат №5012: просп. Кн. Володимира Великого, 137 (біля входу)',
        'Поштомат №6140: вул. Семена Палія, 108 (ТЦ Хвиля)',
        'Поштомат №7311: вул. Преображенська, 34',
        'Поштомат №8842: просп. Небесної Сотні, 2'
      ],
      npStreets: [
        'просп. Князя Володимира Великого (Добровольського)',
        'вул. Семена Палія (Дніпропетровська дорога)',
        'вул. Дерибасівська',
        'вул. Канатна',
        'просп. Шевченка',
        'вул. Академіка Корольова'
      ],
      upBranches: [
        { index: '65069', label: '65069 • Відділення №69: просп. Кн. Володимира Великого, 137' },
        { index: '65001', label: '65001 • Відділення №1 (Головпоштамт): вул. Садова, 10' },
        { index: '65012', label: '65012 • Відділення №12: вул. Велика Арнаутська, 21' },
        { index: '65026', label: '65026 • Відділення №26: Приморська пл., 3' },
        { index: '65114', label: '65114 • Відділення №114: просп. Небесної Сотні, 15' },
        // Ukrposhta branch directory, p. 33: https://www.ukrposhta.ua/uploads/files/shares/stamp-vpz-2022-05-27.pdf#page=33
        { index: '65123', label: '65123 • Відділення №123: вул. Академіка Сахарова, 16' }
      ]
    },
    {
      name: 'Київ', region: 'Київська обл.', npRef: '8d5a980d-391c-11dd-90d9-001a92567626', upCityId: '29713',
      npBranches: [
        'Відділення №1: вул. Пирогівський шлях, 135',
        'Відділення №22 (до 30 кг): вул. Антоновича, 165',
        'Відділення №45: вул. Хрещатик, 21',
        'Відділення №112: просп. Берестейський, 67',
        'Відділення №204: вул. Анни Ахматової, 30'
      ],
      npPostomats: [
        'Поштомат №4011: вул. Хрещатик, 15',
        'Поштомат №5592: вул. Саксаганського, 68',
        'Поштомат №7218: Оболонський просп., 1б (Dream)'
      ],
      npStreets: ['вул. Хрещатик', 'вул. Антоновича', 'просп. Берестейський', 'вул. Саксаганського'],
      upBranches: [
        { index: '01001', label: '01001 • Головпоштамт: вул. Хрещатик, 22' },
        { index: '02094', label: '02094 • Відділення №94: вул. Краківська, 15/17' },
        { index: '03150', label: '03150 • Відділення №150: вул. Велика Васильківська, 72' },
        { index: '04210', label: '04210 • Відділення №210: просп. Володимира Івасюка, 24' }
      ]
    },
    {
      name: 'Львів', region: 'Львівська обл.', npRef: 'db5c88f5-391c-11dd-90d9-001a92567626', upCityId: '15075',
      npBranches: [
        'Відділення №1: вул. Городоцька, 355/6',
        'Відділення №12: просп. Свободи, 35',
        'Відділення №28: вул. Кульпарківська, 226а',
        'Відділення №44: вул. Сихівська, 22'
      ],
      npPostomats: [
        'Поштомат №3102: пл. Ринок, 18',
        'Поштомат №5194: просп. Чорновола, 67г'
      ],
      npStreets: ['просп. Свободи', 'вул. Городоцька', 'вул. Кульпарківська', 'вул. Франка'],
      upBranches: [
        { index: '79000', label: '79000 • Головпоштамт: вул. Словацького, 1' },
        { index: '79018', label: '79018 • Відділення №18: вул. Городоцька, 112' },
        { index: '79066', label: '79066 • Відділення №66: просп. Червоної Калини, 62' }
      ]
    },
    {
      name: 'Дніпро', region: 'Дніпропетровська обл.', npRef: 'db5c88f0-391c-11dd-90d9-001a92567626', upCityId: '3640',
      npBranches: [
        'Відділення №1: вул. Маршала Малиновського, 114',
        'Відділення №15: просп. Дмитра Яворницького, 72',
        'Відділення №37: просп. Олександра Поля, 80'
      ],
      npPostomats: ['Поштомат №2081: просп. Дмитра Яворницького, 50', 'Поштомат №4410: просп. Гагаріна, 102'],
      npStreets: ['просп. Дмитра Яворницького', 'просп. Олександра Поля', 'вул. Січеславська Набережна'],
      upBranches: [
        { index: '49000', label: '49000 • Головпоштамт: просп. Дмитра Яворницького, 62' },
        { index: '49055', label: '49055 • Відділення №55: просп. Олександра Поля, 46' }
      ]
    },
    {
      name: 'Харків', region: 'Харківська обл.', npRef: 'db5c88e0-391c-11dd-90d9-001a92567626', upCityId: '25387',
      npBranches: [
        'Відділення №1: вул. Польова, 67',
        'Відділення №19: просп. Науки, 45',
        'Відділення №42: вул. Сумська, 78'
      ],
      npPostomats: ['Поштомат №1904: просп. Науки, 9', 'Поштомат №3820: вул. Пушкінська, 63'],
      npStreets: ['вул. Сумська', 'просп. Науки', 'Полтавський Шлях'],
      upBranches: [
        { index: '61001', label: '61001 • Головпоштамт: Привокзальний майдан, 2' },
        { index: '61058', label: '61058 • Відділення №58: просп. Науки, 14' }
      ]
    },
    {
      name: 'Вінниця', region: 'Вінницька обл.', npRef: 'db5c88de-391c-11dd-90d9-001a92567626', upCityId: '1057',
      npBranches: ['Відділення №1: вул. Якова Шепеля, 1', 'Відділення №8: вул. Соборна, 52'],
      npPostomats: ['Поштомат №2150: просп. Космонавтів, 30'],
      npStreets: ['вул. Соборна', 'просп. Космонавтів', 'Хмельницьке шосе'],
      upBranches: [{ index: '21050', label: '21050 • Відділення №50: вул. Соборна, 59' }]
    },
    {
      name: 'Полтава', region: 'Полтавська обл.', npRef: 'db5c8892-391c-11dd-90d9-001a92567626', upCityId: '19376',
      npBranches: ['Відділення №1: вул. Ветеринарна, 22', 'Відділення №14: вул. Соборності, 46'],
      npPostomats: ['Поштомат №1180: вул. Соборності, 28'],
      npStreets: ['вул. Соборності', 'вул. Європейська'],
      upBranches: [{ index: '36000', label: '36000 • Головпоштамт: вул. Соборності, 33' }]
    },
    {
      name: 'Запоріжжя', region: 'Запорізька обл.', npRef: 'db5c88c6-391c-11dd-90d9-001a92567626', upCityId: '7932',
      npBranches: ['Відділення №1: вул. Фортечна, 2в', 'Відділення №9: просп. Соборний, 147'],
      npPostomats: ['Поштомат №1440: просп. Соборний, 180'],
      npStreets: ['просп. Соборний', 'вул. Перемоги'],
      upBranches: [{ index: '69001', label: '69001 • Головпоштамт: просп. Соборний, 133' }]
    },
    {
      name: 'Миколаїв', region: 'Миколаївська обл.', npRef: 'db5c88f8-391c-11dd-90d9-001a92567626', upCityId: '17096',
      npBranches: ['Відділення №1: просп. Героїв України, 13', 'Відділення №7: просп. Центральний, 73'],
      npPostomats: ['Поштомат №1703: вул. Соборна, 12'],
      npStreets: ['просп. Центральний', 'вул. Соборна'],
      upBranches: [{ index: '54001', label: '54001 • Головпоштамт: вул. Адміральська, 27/1' }]
    },
    {
      name: 'Івано-Франківськ', region: 'Івано-Франківська обл.', npRef: 'db5c8904-391c-11dd-90d9-001a92567626', upCityId: '8996',
      npBranches: ['Відділення №1: вул. Максимовича, 8', 'Відділення №6: вул. Незалежності, 46'],
      npPostomats: ['Поштомат №2405: вул. Січових Стрільців, 23'],
      npStreets: ['вул. Незалежності', 'вул. Галицька'],
      upBranches: [{ index: '76018', label: '76018 • Відділення №18: вул. Грушевського, 25' }]
    },
    {
      name: 'Чернівці', region: 'Чернівецька обл.', npRef: 'e221d642-391c-11dd-90d9-001a92567626', upCityId: '28179',
      npBranches: ['Відділення №1: вул. Руська, 248о', 'Відділення №5: просп. Незалежності, 111'],
      npPostomats: ['Поштомат №2910: вул. Ольги Кобилянської, 14'],
      npStreets: ['просп. Незалежності', 'вул. Головна'],
      upBranches: [{ index: '58000', label: '58000 • Головпоштамт: вул. Поштова, 6' }]
    },
    {
      name: 'Тернопіль', region: 'Тернопільська обл.', npRef: 'db5c8900-391c-11dd-90d9-001a92567626', upCityId: '24066',
      npBranches: ['Відділення №1: вул. Микулинецька, 46', 'Відділення №4: вул. Руська, 21'],
      npPostomats: ['Поштомат №1612: бульв. Тараса Шевченка, 12'],
      npStreets: ['вул. Руська', 'бульв. Тараса Шевченка'],
      upBranches: [{ index: '46001', label: '46001 • Головпоштамт: вул. В’ячеслава Чорновола, 1' }]
    }
  ];

  const cache = new Map();
  async function directoryLookup(payload, refresh = false) {
    if (global.location?.hostname?.endsWith('.github.io')) return null;
    const body = JSON.stringify(payload);
    const cached = cache.get(body);
    if (!refresh && cached?.until > Date.now()) return cached.data;
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 5000);
    try {
      const response = await fetch('/api/medar-delivery', {
        method:'POST', headers:{'Content-Type':'application/json'}, body,
        credentials:'omit', redirect:'error', signal:ctrl.signal
      });
      if (!response.ok) return null;
      const result = await response.json();
      const data = result?.source === 'live-api' && Array.isArray(result.items) ? result : null;
      if (cache.size >= 64) cache.delete(cache.keys().next().value);
      cache.set(body, {data, until:Date.now() + (data ? 300000 : 30000)});
      return data;
    } catch { return null; } finally { clearTimeout(timer); }
  }

  const words = text => String(text ?? '').toLowerCase().normalize('NFC').match(/[\p{L}\p{N}]+/gu) || [];
  const matches = (row, q) => words(q).every(w => words(row).some(piece => piece.includes(w)));
  const cityMeta = name => CITY_DIRECTORY.find(c => c.name.toLowerCase() === String(name || '').trim().toLowerCase());
  function localCities(q, np) {
    return {source:'directory',items:CITY_DIRECTORY.filter(c => matches(c.name + ' ' + c.region, q))
      .map(c => ({name:c.name, sub:c.region, ...(np ? {ref:c.npRef} : {upCityId:c.upCityId})}))};
  }
  async function searchNpCities(query = '', refresh = false) {
    const q = String(query || '').trim();
    return await directoryLookup({action:'npCities', q}, refresh === true) || localCities(q, true);
  }
  async function searchNpPoints(cityRef, cityName, npType = 'branch', query = '') {
    const q = String(query || '').trim(), meta = cityMeta(cityName);
    const ref = cityRef || meta?.npRef;
    const result = ref && await directoryLookup({action:'npPoints', cityRef:ref, type:npType, q});
    if (result) return {source:result.source, items:result.items.map(row => ({...row, sub:row.sub || cityName}))};
    const list = npType === 'courier' ? meta?.npStreets : npType === 'postomat' ? meta?.npPostomats : meta?.npBranches;
    return {source:'directory', items:(list || []).filter(s => matches(s,q)).map(label => ({label, sub:cityName}))};
  }
  async function searchUpCities(query = '', refresh = false) {
    const q = String(query || '').trim();
    return await directoryLookup({action:'upCities', q}, refresh === true) || localCities(q, false);
  }
  async function searchUpBranches(upCityId, cityName, query = '') {
    const q = String(query || '').trim(), meta = cityMeta(cityName);
    const cityId = String(upCityId || meta?.upCityId || '');
    const result = cityId && await directoryLookup({action:'upBranches', cityId, city:cityName, q});
    if (result) return result;
    return {source:'directory', items:(meta?.upBranches || []).filter(row =>
      /^\d{5}$/.test(q) ? row.index === q : matches(row.label,q))};
  }

  const PROM_REVIEWS = [
    {
      author: 'Катерина М.',
      date: '24.06.2026',
      rating: 5,
      product: 'Натуральна мазь для суглобів, 100 мл',
      text: 'Ну яка гарна людина, що продає такий якісний товар! Совістліва, ввічлива, професіонал! Кремом для болей в спині почали користуватись зразу, допомагає всім. Можемо далі продовжувати працювати на городі!',
      tags: ['Швидко відправили', 'Ввічливий продавець', 'Товар в наявності']
    },
    {
      author: 'Юрій К.',
      date: '22.06.2026',
      rating: 5,
      product: 'Натуральна мазь для суглобів, 100 мл',
      text: 'Товар прийшов вчасно, якість та ціна відповідає оголошенню. Якісно упакований. Дякую.',
      tags: ['Актуальна ціна', 'Якісне пакування']
    },
    {
      author: 'Людмила Б.',
      date: '11.08.2026',
      rating: 5,
      product: 'Перга (бджолиний хліб), 100 мл',
      text: 'Задоволена усім! Щиро дякую!',
      tags: ['Хороше обслуговування']
    },
    {
      author: 'Світлана Б.',
      date: '06.09.2026',
      rating: 5,
      product: 'Перга (бджолиний хліб), 100 мл',
      text: 'Чудове обслуговування та швидка доставка. Продукція свіжа і якісна.',
      tags: ['Хороше обслуговування']
    },
    {
      author: 'Діана З.',
      date: '28.08.2026',
      rating: 5,
      product: 'Настоянка воскової молі 20% • Підмор • Воскова витяжка',
      text: 'Ввічливий продавець та приємне обслуговування. Усе замовлення приїхало цілим і акуратно запакованим.',
      tags: ['Ввічливий продавець', 'Хороше обслуговування']
    },
    {
      author: 'Дмитро Г.',
      date: '27.08.2026',
      rating: 5,
      product: 'Натуральна мазь для суглобів, 100 мл',
      text: 'Актуальний опис і ціна, товар був у наявності, дуже швидко відправили. Рекомендую!',
      tags: ['Швидко відправили', 'Актуальна ціна', 'Товар в наявності']
    },
    {
      author: 'Володимир Д.',
      date: '25.08.2026',
      rating: 5,
      product: 'Настоянка для суглобів • Пилок квітковий 200 г',
      text: 'Актуальна ціна, усі позиції були в наявності, швидке оформлення.',
      tags: ['Актуальна ціна', 'Товар в наявності']
    },
    {
      author: 'Ніна С.',
      date: '13.08.2026',
      rating: 5,
      product: 'Настоянка прополісу 20%, 100 мл',
      text: 'Швидко відправили, ввічливий продавець, опис і ціна повністю актуальні.',
      tags: ['Швидко відправили', 'Актуальний опис']
    },
    {
      author: 'Даніела П.',
      date: '29.07.2026',
      rating: 5,
      product: 'Карпатські трав’яні чаї • Натуральна мазь',
      text: 'Гарний сервіс, усе в наявності, швидка відправка та приємне спілкування. Щиро дякую!',
      tags: ['Швидко відправили', 'Ввічливий продавець']
    },
    {
      author: 'Руслан Н.',
      date: '05.07.2026',
      rating: 5,
      product: 'Карпатська живиця + календула, 80 мл',
      text: 'Все добре. Актуальний опис, ввічливий продавець, швидко відправили.',
      tags: ['Швидко відправили', 'Хороше обслуговування']
    },
    {
      author: 'Юлія Б.',
      date: '19.06.2026',
      rating: 5,
      product: 'Молочний мед з кокосом • Воскові свічки',
      text: 'Дуже смачний молочний мед із кокосом та ароматні воскові свічки. Швидка відправка і чудове обслуговування.',
      tags: ['Швидко відправили', 'Ввічливий продавець']
    },
    {
      author: 'Клавдія Ц.',
      date: '10.06.2026',
      rating: 5,
      product: 'Карпатський трав’яний збір-чай',
      text: 'Актуальна ціна й опис, товар в наявності, швидко відправили. Дякую за гарне обслуговування!',
      tags: ['Швидко відправили', 'Хороше обслуговування']
    }
  ];

  function notifyAdminSync(section = 'all') {
    const payload = { section: String(section || 'all'), ts: Date.now() };
    try {
      localStorage.setItem(SYNC_KEY, JSON.stringify(payload));
    } catch (e) {}
    try {
      if (typeof BroadcastChannel === 'function') {
        const ch = new BroadcastChannel(SYNC_CHANNEL);
        ch.postMessage(payload);
        ch.close();
      }
    } catch (e) {}
  }

  function onAdminSync(callback) {
    if (typeof callback !== 'function') return () => {};
    let ch = null;
    const handleStorage = (e) => {
      if (e.key === SYNC_KEY && e.newValue) {
        try {
          callback(JSON.parse(e.newValue));
        } catch (err) {
          callback({ section: 'all', ts: Date.now() });
        }
      }
    };
    const handleMessage = (e) => {
      callback(e?.data && typeof e.data === 'object' ? e.data : { section: 'all', ts: Date.now() });
    };
    try {
      if (typeof global.addEventListener === 'function') {
        global.addEventListener('storage', handleStorage);
      }
    } catch (e) {}
    try {
      if (typeof BroadcastChannel === 'function') {
        ch = new BroadcastChannel(SYNC_CHANNEL);
        ch.addEventListener('message', handleMessage);
      }
    } catch (e) {}
    return () => {
      try {
        if (typeof global.removeEventListener === 'function') {
          global.removeEventListener('storage', handleStorage);
        }
      } catch (e) {}
      try { ch?.close(); } catch (e) {}
    };
  }

  global.MedarStore = {
    STORAGE_KEY,
    SYNC_KEY,
    FREE_SHIPPING,
    DEFAULT_LOGO,
    CATEGORIES,
    CAT_MAP,
    PROM_REVIEWS,
    load,
    save,
    getProduct,
    getStock,
    deduct,
    restore,
    notifyAdminSync,
    onAdminSync
  };

  global.MedarDeliveryAPI = {
    CITY_DIRECTORY,
    searchNpCities,
    searchNpPoints,
    searchUpCities,
    searchUpBranches
  };
})(window);
