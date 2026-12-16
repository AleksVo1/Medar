// Shared live state & catalog store for Medar Storefront (/) and Standalone Admin (/admin.html)
(function (global) {
  const STORAGE_KEY = 'medar_platform_state_v5';
  const FREE_SHIPPING = 1100;
  const DEFAULT_LOGO = './assets/logo_medar.png';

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

  const DEFAULT_PRODUCTS = [
    {
      id: 'honey-acacia',
      sku: 'HON-ACA',
      name: 'Мед білої акації',
      cat: 'honey',
      catName: 'Сортовий мед',
      img: './assets/prod_acacia.webp',
      gallery: ['./assets/prod_acacia.webp', './assets/hero_macro_acacia.webp'],
      blend: true,
      bestseller: true,
      origin: 'Одещина • Перевірена пасіка-партнер',
      harvest: 'Травень 2026',
      consistency: 'liquid',
      consistencyLabel: 'Рідкий (не кристалізується)',
      sub: 'Ніжний квітковий • Одещина',
      badge: 'Хіт продажів',
      rating: 4.9,
      reviewsCount: 38,
      taste: { sweet: 72, rich: 32, texture: 'Рідкий прозорий' },
      pairings: ['Сири брі та камамбер', 'Ранкова кава та чай', 'Дитячі сніданки'],
      composition: '100% натуральний квітковий мед білої акації, сирий, не нагрітий, без домішок цукру.',
      storage: 'Зберігати за температури від +5°C до +20°C подалі від прямого сонця. Залишається рідким понад 12 місяців.',
      desc: 'Делікатний, кришталево прозорий та гіпоалергенний мед білої акації з відбірної партії Одещини. Завдяки високому природному вмісту фруктози не кристалізується та має м’який квітковий аромат без різкої приторності.',
      reviews: [
        { author: 'Олена М.', city: 'Одеса', rating: 5, date: '12.11.2026', text: 'Брала дитині 550 мл — дійсно прозорий, ніжний і без сторонніх присмаків. Упакували в подвійну пухирчату плівку, доїхав ідеально.' },
        { author: 'Дмитро К.', city: 'Київ', rating: 5, date: '04.11.2026', text: 'Найкраща акація, яку замовляв онлайн. Відправили Новою Поштою в той же день.' }
      ],
      isBom: false,
      ch: { site: true, prom: true, google: true },
      variants: [
        { label: '200 мл', volKey: '200', price: 190, cost: 105, stock: 24 },
        { label: '350 мл', volKey: '350', price: 310, cost: 175, stock: 16 },
        { label: '550 мл', volKey: '550', price: 460, cost: 265, stock: 9 }
      ]
    },
    {
      id: 'nuts-mix',
      sku: 'NUT-MIX',
      name: 'Горіхи в меді акації',
      cat: 'nuts',
      catName: 'Горіхи в меді',
      img: './assets/prod_nuts.webp',
      gallery: ['./assets/prod_nuts.webp', './assets/hero_tabletop.webp'],
      blend: true,
      bestseller: true,
      origin: 'Одещина • Добірне горіхове асорті',
      harvest: 'Сезон 2026',
      consistency: 'nuts',
      consistencyLabel: 'З горіхами',
      sub: 'Волоський, мигдаль, фундук',
      badge: 'Преміум',
      rating: 5.0,
      reviewsCount: 27,
      taste: { sweet: 65, rich: 84, texture: 'Хрусткий горіховий' },
      pairings: ['Еспресо та капучино', 'Сирна тарілка', 'Швидкий перекус після тренування'],
      composition: 'Натуральний мед білої акації (55%), цільний мигдаль, фундук, добірний волоський горіх (45%).',
      storage: 'Зберігати щільно закритим при +5°C..+20°C. Перед подачею можна злегка перемішати.',
      desc: 'Щільно наповнена скляна банка добірних цільних горіхів, залитих прозорим акацієвим медом врожаю 2026. Поживний натуральний десерт і безпрограшний варіант на подарунок.',
      reviews: [
        { author: 'Ірина В.', city: 'Львів', rating: 5, date: '08.11.2026', text: 'Банка забита горіхами під зав’язку, акація рідка і дуже ароматна. Брали 3 баночки на подарунки — всі в захваті.' }
      ],
      isBom: false,
      ch: { site: true, prom: true, google: true },
      variants: [
        { label: '350 мл', volKey: '350', price: 480, cost: 255, stock: 11 },
        { label: '200 мл', volKey: '200', price: 295, cost: 160, stock: 14 }
      ]
    },
    {
      id: 'cream-seabuck',
      sku: 'CRM-SBT',
      name: 'Крем-мед Обліпиха',
      cat: 'cream',
      catName: 'Крем-мед',
      img: './assets/prod_seabuck.webp',
      gallery: ['./assets/prod_seabuck.webp', './assets/hero_tabletop.webp'],
      blend: true,
      bestseller: true,
      origin: 'Холодне кремування • Без цукру',
      harvest: 'Партія 2026',
      consistency: 'cream',
      consistencyLabel: 'Повітряний крем-мед',
      sub: 'Холодне збивання • Вітамін C',
      badge: 'Вибір покупців',
      rating: 4.9,
      reviewsCount: 31,
      taste: { sweet: 58, rich: 78, texture: 'Повітряний кремовий' },
      pairings: ['Сирники та млинці', 'Теплий трав’яний чай', 'Тости з вершковим маслом'],
      composition: 'Квітковий кремований мед (94%), сублімована натуральна ягода обліпихи (6%). Без барвників та цукру.',
      storage: 'Зберігати за кімнатної температури до +20°C. Зберігає ніжну кремову текстуру.',
      desc: 'Бестселер крамнички в Одесі та онлайн-замовлень. Повільне холодне вимішування створює шовкову текстуру, а натуральна обліпиха додає яскраву освіжаючу кислинку.',
      reviews: [
        { author: 'Марина С.', city: 'Одеса', rating: 5, date: '15.11.2026', text: 'Замовила баночку на подарунок і забрала самовивозом на Котовського за 15 хвилин. Діти їдять ложкою замість цукерок!' }
      ],
      isBom: false,
      ch: { site: true, prom: true, google: true },
      variants: [
        { label: '200 мл', volKey: '200', price: 150, cost: 72, stock: 22 },
        { label: '350 мл', volKey: '350', price: 220, cost: 110, stock: 15 }
      ]
    },
    {
      id: 'set-family',
      sku: 'SET-FAM-01',
      name: 'Набір «Медові традиції»',
      cat: 'gifts',
      catName: 'Подарункові бокси',
      img: './assets/prod_giftbox.webp',
      gallery: ['./assets/prod_giftbox.webp', './assets/hero_tabletop.webp'],
      blend: true,
      bestseller: true,
      origin: 'Подарункова студія Медар • Одеса',
      harvest: 'Колекція 2026',
      consistency: 'gift',
      consistencyLabel: 'Готовий подарунок',
      sub: 'BOM-набір • 3 позиції у коробці',
      badge: 'Подарунок −10%',
      rating: 5.0,
      reviewsCount: 19,
      taste: { sweet: 70, rich: 76, texture: 'Подарунковий сет' },
      pairings: ['Подарунок близьким', 'Корпоративні вітання', 'Знайомство з Медар'],
      composition: 'Горіхи в меді акації (350 мл) + Крем-мед Обліпиха (200 мл) + Свічка з натурального воску + крафтова коробка зі стружкою та листівкою.',
      storage: 'Готовий до вручення одразу після отримання.',
      desc: 'Продуманий подарунковий бокс із трьох бестселерів крамнички. Заощаджує 10% порівняно з покупкою окремо та автоматично резервує кожен складник на складі.',
      reviews: [
        { author: 'Андрій Т.', city: 'Дніпро', rating: 5, date: '10.11.2026', text: 'Виглядає дуже естетично, коробка щільна, листівку підписали як просив. Ідеальний подарунок.' }
      ],
      isBom: true,
      bom: [
        { refId: 'nuts-mix', refV: 0, qty: 1 },
        { refId: 'cream-seabuck', refV: 0, qty: 1 },
        { refId: 'wax-candle', refV: 0, qty: 1 }
      ],
      ch: { site: true, prom: true, google: true },
      variants: [{ label: 'Бокс M', volKey: 'box', price: 690, old: 760, cost: 365, stock: 10 }]
    },
    {
      id: 'honey-buckwheat',
      sku: 'HON-BCK',
      name: 'Гречаний ліміт 2026',
      cat: 'honey',
      catName: 'Сортовий мед',
      img: './assets/prod_buckwheat.webp',
      gallery: ['./assets/prod_buckwheat.webp', './assets/hero_macro_acacia.webp'],
      blend: true,
      bestseller: false,
      origin: 'Чернігівщина • Перевірена пасіка-партнер',
      harvest: 'Літо 2026',
      consistency: 'dark',
      consistencyLabel: 'Темний насичений',
      sub: 'Пряний темний • Багатий на залізо',
      badge: 'Ліміт',
      rating: 4.9,
      reviewsCount: 22,
      taste: { sweet: 68, rich: 95, texture: 'Густий насичений' },
      pairings: ['Пряники та випічка', 'Витримані тверді сири', 'Чорний чай із лимоном'],
      composition: '100% монофлорний гречаний мед, сирий, нефільтрований.',
      storage: 'Зберігати у сухому темному місці. Природна кристалізація свідчить про натуральність.',
      desc: 'Насичений темний мед із глибоким пряно-карамельним післясмаком і легкою терпкістю. Лімітована партія 2026 року, багата на природні антиоксиданти та залізо.',
      reviews: [
        { author: 'Сергій П.', city: 'Одеса', rating: 5, date: '02.11.2026', text: 'Справжній гречаний, дере в горлі як треба! Насичений аромат.' }
      ],
      isBom: false,
      ch: { site: true, prom: true, google: true },
      variants: [
        { label: '350 мл', volKey: '350', price: 240, cost: 135, stock: 14 },
        { label: '550 мл', volKey: '550', price: 350, cost: 205, stock: 3 }
      ]
    },
    {
      id: 'cream-berry',
      sku: 'CRM-BRY',
      name: 'Крем-мед Лісова ягода',
      cat: 'cream',
      catName: 'Крем-мед',
      img: './assets/prod_berry.webp',
      gallery: ['./assets/prod_berry.webp', './assets/hero_tabletop.webp'],
      blend: true,
      bestseller: false,
      origin: 'Холодне кремування • Сублімовані ягоди',
      harvest: 'Партія 2026',
      consistency: 'cream',
      consistencyLabel: 'Повітряний крем-мед',
      sub: 'Малина, чорниця • Без цукру',
      badge: '',
      rating: 4.9,
      reviewsCount: 16,
      taste: { sweet: 62, rich: 74, texture: 'Ніжний ягідний крем' },
      pairings: ['Вівсянка та гранола', 'Йогурт без цукру', 'Круасани'],
      composition: 'Квітковий кремований мед (93%), сублімована малина та чорниця (7%).',
      storage: 'Зберігати при +5°C..+20°C без потрапляння вологи.',
      desc: 'Делікатний ягідний десерт холодного збивання з натуральною малиною та чорницею. Яскравий колір і аромат досягаються виключно за рахунок справжніх ягід.',
      reviews: [
        { author: 'Катерина Д.', city: 'Вінниця', rating: 5, date: '14.11.2026', text: 'Дуже ніжний, відчуваються справжні кісточки малини і легка кислинка.' }
      ],
      isBom: false,
      ch: { site: true, prom: true, google: true },
      variants: [
        { label: '200 мл', volKey: '200', price: 165, cost: 80, stock: 19 },
        { label: '350 мл', volKey: '350', price: 240, cost: 115, stock: 11 }
      ]
    },
    {
      id: 'cream-choco',
      sku: 'CRM-CHK',
      name: 'Шоколадний із фундуком',
      cat: 'cream-choco',
      catName: 'Крем-мед шоколадний',
      img: './assets/prod_choco.webp',
      gallery: ['./assets/prod_choco.webp', './assets/hero_tabletop.webp'],
      blend: true,
      bestseller: false,
      origin: 'Холодне кремування • Бельгійське какао',
      harvest: 'Партія 2026',
      consistency: 'cream',
      consistencyLabel: 'Повітряний крем-мед',
      sub: 'Натуральне какао • Без цукру',
      badge: '',
      rating: 4.8,
      reviewsCount: 14,
      taste: { sweet: 74, rich: 88, texture: 'Оксамитова шоколадна паста' },
      pairings: ['Панкейки та вафлі', 'Банан і тости', 'Десерт до кави'],
      composition: 'Крем-мед квітковий, натуральне алкалізоване какао, подрібнений смажений фундук.',
      storage: 'Зберігати при кімнатній температурі.',
      desc: 'Натуральна корисна альтернатива магазинній шоколадній пасті — жодного білого цукру чи пальмової олії, лише крем-мед, какао та добірний фундук.',
      reviews: [
        { author: 'Вікторія Л.', city: 'Одеса', rating: 5, date: '01.11.2026', text: 'Смак як у дорогої горіхової пасти, але склад ідеальний.' }
      ],
      isBom: false,
      ch: { site: true, prom: true, google: true },
      variants: [
        { label: '200 мл', volKey: '200', price: 170, cost: 85, stock: 18 },
        { label: '350 мл', volKey: '350', price: 260, cost: 132, stock: 8 }
      ]
    },
    {
      id: 'api-course-joints',
      sku: 'CRS-JNT-30',
      name: 'Курс «Підтримка суглобів»',
      cat: 'apitherapy',
      catName: 'Апітерапія',
      img: './assets/prod_api.webp',
      gallery: ['./assets/prod_api.webp'],
      blend: true,
      bestseller: false,
      origin: 'Карпатські трави + Апіпродукти',
      harvest: 'Свіжа партія 2026',
      consistency: 'apitherapy',
      consistencyLabel: 'Трав’яний / Апітерапія',
      sub: 'Витяжка + Підмор 20% • 30 днів',
      badge: 'Курс −10%',
      rating: 4.9,
      reviewsCount: 54,
      taste: { sweet: 12, rich: 92, texture: 'Концентрований фітоекстракт' },
      pairings: ['Курс 30 днів', 'Профілактична підтримка', 'Подарунок батькам'],
      composition: 'Фітовитяжка карпатських трав для суглобів (100 мл) + Настоянка бджолиного підмору 20% (100 мл). Дієтична добавка, не є лікарським засобом.',
      storage: 'Зберігати у темному прохолодному місці, недоступному для дітей.',
      desc: 'Готовий 30-денний комплекс на основі наших найпопулярніших позицій апітерапії на Prom.ua. Вигідніше на 10%, ніж замовляти позиції окремо. Дієтична добавка, не є лікарським засобом.',
      reviews: [
        { author: 'Наталія Г.', city: 'Полтава', rating: 5, date: '11.11.2026', text: 'Замовляю батькам вже третій курс — дуже задоволені, відправка швидка.' }
      ],
      isBom: true,
      bom: [{ refId: 'api-extract', refV: 0, qty: 1 }],
      ch: { site: true, prom: true, google: false },
      variants: [{ label: 'Набір 30 днів', volKey: 'box', price: 390, old: 435, cost: 175, stock: 6 }]
    },
    {
      id: 'api-extract',
      sku: 'API-EXT',
      name: 'Витяжка трав для суглобів',
      cat: 'apitherapy',
      catName: 'Апітерапія',
      img: './assets/prod_api.webp',
      gallery: ['./assets/prod_api.webp'],
      blend: true,
      bestseller: false,
      origin: 'Карпатські збори • Перевірені партнери',
      harvest: 'Партія 2026',
      consistency: 'apitherapy',
      consistencyLabel: 'Трав’яний / Апітерапія',
      sub: '★ 49 відгуків • Карпатські трави',
      badge: 'Хіт Prom',
      rating: 4.9,
      reviewsCount: 49,
      taste: { sweet: 8, rich: 95, texture: 'Трав’яний екстракт' },
      pairings: ['Щоденне застосування', 'У парі з підмором 20%'],
      composition: 'Концентрована витяжка дикорослих карпатських трав. Дієтична добавка, не є лікарським засобом.',
      storage: 'Зберігати при температурі до +20°C у темному місці.',
      desc: 'Абсолютний органічний бестселер «Медар» із десятками підтверджених повторних покупок. Дієтична добавка, не є лікарським засобом.',
      reviews: [
        { author: 'Олександр Б.', city: 'Харків', rating: 5, date: '09.11.2026', text: 'Беру вже вдруге, дякую за якісне пакування та оперативність Укрпоштою.' }
      ],
      isBom: false,
      ch: { site: true, prom: true, google: false },
      variants: [{ label: '100 мл', volKey: '100', price: 120, cost: 54, stock: 4 }]
    },
    {
      id: 'wax-candle',
      sku: 'CND-WAX',
      name: 'Свічка з натурального воску',
      cat: 'extras',
      catName: 'Декор та чай',
      img: './assets/prod_candle.webp',
      gallery: ['./assets/prod_candle.webp', './assets/hero_tabletop.webp'],
      blend: false,
      bestseller: false,
      origin: '100% пасічний бджолиний віск',
      harvest: 'Ручна робота',
      consistency: 'gift',
      consistencyLabel: 'Готовий подарунок',
      sub: '100% бджолиний віск • Медовий аромат',
      badge: '',
      rating: 5.0,
      reviewsCount: 15,
      taste: { sweet: 0, rich: 88, texture: 'Теплий аромат воску' },
      pairings: ['Додаток у подарунковий бокс', 'Домашній затишок'],
      composition: '100% очищений натуральний бджолиний віск, бавовняний гніт. Без парафіну.',
      storage: 'Зберігати подалі від джерел тепла.',
      desc: 'Натуральна свічка ручної роботи з чистим медовим ароматом при горінні. Не коптить, ідеально доповнює будь-який подарунковий набір.',
      reviews: [
        { author: 'Тетяна Р.', city: 'Одеса', rating: 5, date: '06.11.2026', text: 'Пахне справжнім теплим медом навіть коли не запалена!' }
      ],
      isBom: false,
      ch: { site: true, prom: true, google: true },
      variants: [{ label: '13 см', volKey: 'box', price: 130, cost: 52, stock: 17 }]
    }
  ];

  const DEFAULT_STATE = {
    products: DEFAULT_PRODUCTS,
    cart: [
      { type: 'prod', prodId: 'honey-acacia', vIdx: 1, qty: 1 },
      { type: 'prod', prodId: 'nuts-mix', vIdx: 0, qty: 1 }
    ],
    boxSlots: [
      { prodId: 'honey-acacia', vIdx: 0 },
      { prodId: 'cream-seabuck', vIdx: 0 },
      null
    ],
    orders: [
      {
        id: 'MDR-1048',
        date: 'Сьогодні, 11:20',
        ch: 'Сайт',
        cust: 'Олена Коваленко (+380 67 555 12 34)',
        delivery: 'Нова Пошта • Одеса, Відділення №14',
        summary: 'Набір «Медові традиції» × 1',
        total: 690,
        pay: '',
        paySt: 'Оплачено онлайн',
        prro: '#CHK-88412',
        items: [{ type: 'prod', prodId: 'set-family', vIdx: 0, qty: 1 }]
      },
      {
        id: 'MDR-1047',
        date: 'Сьогодні, 10:05',
        ch: 'Каса Одеса',
        cust: 'Офлайн-гість (Котовського)',
        delivery: 'Крамничка Одеса (просп. Кн. Володимира Великого, 137г)',
        summary: 'Гречаний ліміт 2026 (550 мл) × 1',
        total: 350,
        pay: 'Картка (Термінал)',
        paySt: 'Оплачено в магазині',
        prro: '#CHK-88409',
        items: [{ type: 'prod', prodId: 'honey-buckwheat', vIdx: 1, qty: 1 }]
      }
    ],
    logs: [
      { t: '11:20', sku: 'SET-FAM-01 (BOM)', d: '-1 наб. (3 складники)', r: 'Сайт MDR-1048', a: 'Webhook' },
      { t: '10:05', sku: 'HON-BCK (550 мл)', d: '-1 → 3 шт.', r: 'Каса Одеса MDR-1047', a: 'Продавець' }
    ],
    inquiries: [],
    apiSettings: {
      npApiKey: '',
      upToken: '',
      aiProvider: 'auto',
      geminiApiKey: '',
      openaiApiKey: ''
    },
    adminAuth: {
      enabled: true,
      ownerPin: '2026',
      sellerPin: '1111'
    },
    branding: {
      logoUrl: DEFAULT_LOGO
    }
  };

  function clone(obj) {
    return JSON.parse(JSON.stringify(obj));
  }

  function load() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return clone(DEFAULT_STATE);
      const parsed = JSON.parse(raw);
      if (!parsed || !Array.isArray(parsed.products) || !parsed.products.length) return clone(DEFAULT_STATE);
      parsed.apiSettings = Object.assign(
        { npApiKey: '', upToken: '', aiProvider: 'auto', geminiApiKey: '', openaiApiKey: '' },
        parsed.apiSettings || {}
      );
      parsed.adminAuth = Object.assign(
        { enabled: true, ownerPin: '2026', sellerPin: '1111' },
        parsed.adminAuth || {}
      );
      if (!parsed.branding || !parsed.branding.logoUrl) parsed.branding = { logoUrl: DEFAULT_LOGO };
      return parsed;
    } catch (e) {
      return clone(DEFAULT_STATE);
    }
  }

  function save(st) {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(st));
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

  async function postJsonWithTimeout(url, payload, timeoutMs = 3500) {
    const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timer = ctrl ? setTimeout(() => ctrl.abort(), timeoutMs) : null;
    try {
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
        signal: ctrl ? ctrl.signal : undefined
      });
      if (!res.ok) throw new Error('HTTP ' + res.status);
      return await res.json();
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  async function getJsonWithTimeout(url, token, timeoutMs = 3500) {
    const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timer = ctrl ? setTimeout(() => ctrl.abort(), timeoutMs) : null;
    try {
      const headers = { 'Accept': 'application/json' };
      if (token) headers['Authorization'] = 'Bearer ' + token;
      const res = await fetch(url, { headers, signal: ctrl ? ctrl.signal : undefined });
      if (!res.ok) throw new Error('HTTP ' + res.status);
      return await res.json();
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  function findCityMeta(name) {
    const low = String(name || '').trim().toLowerCase();
    return CITY_DIRECTORY.find(c => c.name.toLowerCase() === low) || CITY_DIRECTORY[0];
  }

  async function searchNpCities(query = '', apiKey = '') {
    const q = String(query || '').trim();
    const key = `np-cities:${q.toLowerCase()}:${apiKey}`;
    if (cache.has(key)) return cache.get(key);
    try {
      const json = await postJsonWithTimeout('https://api.novaposhta.ua/v2.0/json/', {
        apiKey: apiKey || '',
        modelName: 'Address',
        calledMethod: 'getCities',
        methodProperties: { FindByString: q || 'Одеса', Limit: '18' }
      });
      if (json && json.success && Array.isArray(json.data) && json.data.length) {
        const items = json.data.map(c => ({
          name: c.Description,
          sub: c.AreaDescription ? `${c.AreaDescription} обл.` : 'Україна',
          ref: c.Ref
        }));
        const out = { items, source: 'live-api' };
        cache.set(key, out);
        return out;
      }
    } catch (e) {}

    const low = q.toLowerCase();
    const filtered = CITY_DIRECTORY.filter(c => !low || c.name.toLowerCase().includes(low) || c.region.toLowerCase().includes(low));
    const out = {
      items: (filtered.length ? filtered : CITY_DIRECTORY).map(c => ({ name: c.name, sub: c.region, ref: c.npRef })),
      source: 'directory'
    };
    return out;
  }

  async function searchNpPoints(cityRef, cityName, npType = 'branch', query = '', apiKey = '') {
    const q = String(query || '').trim();
    const meta = findCityMeta(cityName);
    const effectiveRef = cityRef || meta.npRef;

    if (npType === 'courier') {
      const cKey = `np-streets:${effectiveRef}:${q.toLowerCase()}:${apiKey}`;
      if (cache.has(cKey)) return cache.get(cKey);
      try {
        const json = await postJsonWithTimeout('https://api.novaposhta.ua/v2.0/json/', {
          apiKey: apiKey || '',
          modelName: 'Address',
          calledMethod: 'getStreet',
          methodProperties: { CityRef: effectiveRef, FindByString: q || 'просп', Limit: '15' }
        });
        if (json && json.success && Array.isArray(json.data) && json.data.length) {
          const items = json.data.map(s => ({
            label: `${s.StreetsType || ''} ${s.Description}`.trim(),
            sub: cityName
          }));
          const out = { items, source: 'live-api' };
          cache.set(cKey, out);
          return out;
        }
      } catch (e) {}
      const low = q.toLowerCase();
      const streets = (meta.npStreets || []).filter(s => !low || s.toLowerCase().includes(low));
      return {
        items: (streets.length ? streets : meta.npStreets).map(s => ({ label: s, sub: cityName })),
        source: 'directory'
      };
    }

    const wKey = `np-wh:${effectiveRef}:${npType}:${q.toLowerCase()}:${apiKey}`;
    if (cache.has(wKey)) return cache.get(wKey);
    try {
      const props = { CityRef: effectiveRef, Limit: '35' };
      if (q) props.FindByString = q;
      if (npType === 'postomat') props.TypeOfWarehouseRef = 'f9316480-5f2d-425d-bc2c-ac7cd29decf0';
      const json = await postJsonWithTimeout('https://api.novaposhta.ua/v2.0/json/', {
        apiKey: apiKey || '',
        modelName: 'Address',
        calledMethod: 'getWarehouses',
        methodProperties: props
      });
      if (json && json.success && Array.isArray(json.data) && json.data.length) {
        let rows = json.data;
        if (npType === 'branch') {
          rows = rows.filter(w => w.CategoryOfWarehouse !== 'Postomat' && w.TypeOfWarehouse !== 'f9316480-5f2d-425d-bc2c-ac7cd29decf0');
        }
        const items = rows.slice(0, 25).map(w => ({
          label: w.Description,
          sub: w.ShortAddress || cityName
        }));
        if (items.length) {
          const out = { items, source: 'live-api' };
          cache.set(wKey, out);
          return out;
        }
      }
    } catch (e) {}

    const list = npType === 'postomat' ? meta.npPostomats : meta.npBranches;
    const low = q.toLowerCase();
    const filtered = list.filter(x => !low || x.toLowerCase().includes(low));
    return {
      items: (filtered.length ? filtered : list).map(x => ({ label: x, sub: cityName })),
      source: 'directory'
    };
  }

  async function searchUpCities(query = '', token = '') {
    const q = String(query || '').trim();
    const cKey = `up-cities:${q.toLowerCase()}:${Boolean(token)}`;
    if (cache.has(cKey)) return cache.get(cKey);
    if (token) {
      try {
        const url = `https://www.ukrposhta.ua/address-classifier-ws/get_city_by_region_id_and_district_id_and_city_name?city_name=${encodeURIComponent(q || 'Одеса')}`;
        const json = await getJsonWithTimeout(url, token);
        const rows = json?.Entries?.Entry;
        if (Array.isArray(rows) && rows.length) {
          const items = rows.slice(0, 18).map(r => ({
            name: r.CITY_UA,
            sub: r.REGION_UA ? `${r.REGION_UA} обл.` : 'Україна',
            upCityId: r.CITY_ID
          }));
          const out = { items, source: 'live-api' };
          cache.set(cKey, out);
          return out;
        }
      } catch (e) {}
    }

    const low = q.toLowerCase();
    const filtered = CITY_DIRECTORY.filter(c => !low || c.name.toLowerCase().includes(low) || c.region.toLowerCase().includes(low));
    return {
      items: (filtered.length ? filtered : CITY_DIRECTORY).map(c => ({ name: c.name, sub: c.region, upCityId: c.upCityId })),
      source: 'directory'
    };
  }

  function upSearchWords(value) {
    return String(value ?? '').toLowerCase().normalize('NFC').match(/[\p{L}\p{N}]+/gu) || [];
  }

  async function searchUpBranches(upCityId, cityName, query = '', token = '') {
    const q = String(query || '').trim();
    const city = String(cityName || '').trim().toLowerCase();
    const meta = CITY_DIRECTORY.find(c => c.name.toLowerCase() === city);
    const effectiveId = upCityId || meta?.upCityId;
    const postcode = /^\d{5}$/.test(q) ? q : '';
    const terms = upSearchWords(q);
    const matches = item => postcode ? item.index === postcode : terms.every(term =>
      upSearchWords(item.label).some(word => word.includes(term))
    );
    const bKey = `up-br:${effectiveId}:${city}:${q.toLowerCase()}:${Boolean(token)}`;
    if (cache.has(bKey)) return cache.get(bKey);
    if (token && (effectiveId || postcode)) {
      try {
        const params = new URLSearchParams(postcode ? { postindex: postcode } : { city_id: effectiveId });
        const url = `https://www.ukrposhta.ua/address-classifier-ws/get_postoffices_by_city_id?${params}`;
        const json = await getJsonWithTimeout(url, token);
        const entries = json?.Entries?.Entry;
        const rows = Array.isArray(entries) ? entries : entries && typeof entries === 'object' ? [entries] : [];
        const items = rows.filter(r => r && typeof r === 'object'
          && (r.LOCK_CODE == null || String(r.LOCK_CODE) === '0')
          && (r.ISVPZ == null || String(r.ISVPZ) === '1')
          && String(r.IS_SECURITY) !== '1'
          && (r.CITY_UA ? upSearchWords(r.CITY_UA).join(' ') === upSearchWords(cityName).join(' ')
            : !postcode || (effectiveId && String(r.CITY_ID) === String(effectiveId))))
          .map(r => {
            const index = String(r.POSTINDEX || r.POSTCODE || '');
            const address = r.ADDRESS || r.STREET_UA_VPZ || [r.STREETTYPE_UA, r.STREET_UA, r.HOUSENUMBER].filter(Boolean).join(' ');
            return { index, label: `${index} • ${r.PO_SHORT || 'Відділення Укрпошти'}${address ? ': ' + address : ''}` };
          })
          .filter(item => /^\d{5}$/.test(item.index) && matches(item))
          .slice(0, 25);
        if (Array.isArray(entries) || (entries && typeof entries === 'object')) {
          const out = { items, source: 'live-api' };
          if (items.length) cache.set(bKey, out);
          return out;
        }
      } catch (e) {}
    }

    return { items: (meta?.upBranches || []).filter(matches), source: 'directory' };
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

  global.MedarStore = {
    STORAGE_KEY,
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
    restore
  };

  global.MedarDeliveryAPI = {
    CITY_DIRECTORY,
    searchNpCities,
    searchNpPoints,
    searchUpCities,
    searchUpBranches
  };
})(window);
