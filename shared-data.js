// Shared live state & catalog store for Medar Storefront (/) and Standalone Admin (/admin.html)
(function (global) {
  const STORAGE_KEY = 'medar_platform_state_v3';
  const FREE_SHIPPING = 1100;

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
      badge: 'Хіт дегустацій',
      rating: 4.9,
      reviewsCount: 31,
      taste: { sweet: 58, rich: 78, texture: 'Повітряний кремовий' },
      pairings: ['Сирники та млинці', 'Теплий трав’яний чай', 'Тости з вершковим маслом'],
      composition: 'Квітковий кремований мед (94%), сублімована натуральна ягода обліпихи (6%). Без барвників та цукру.',
      storage: 'Зберігати за кімнатної температури до +20°C. Зберігає ніжну кремову текстуру.',
      desc: 'Абсолютний лідер живих дегустацій у нашому бутіку в Одесі. Повільне холодне вимішування створює шовкову текстуру, а натуральна обліпиха додає яскраву освіжаючу кислинку.',
      reviews: [
        { author: 'Марина С.', city: 'Одеса', rating: 5, date: '15.11.2026', text: 'Спробувала в магазині на Котовського і одразу взяла велику банку. Діти їдять ложкою замість цукерок!' }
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
      taste: { sweet: 70, rich: 76, texture: 'Дегустаційний сет' },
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
      cat: 'cream',
      catName: 'Крем-мед',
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
        pay: 'LiqPay (Оплачено)',
        paySt: 'Оплачено онлайн',
        prro: '#CHK-88412',
        items: [{ type: 'prod', prodId: 'set-family', vIdx: 0, qty: 1 }]
      },
      {
        id: 'MDR-1047',
        date: 'Сьогодні, 10:05',
        ch: 'Каса Одеса',
        cust: 'Офлайн-гість (Котовського)',
        delivery: 'Бутік Одеса (просп. Кн. Володимира Великого, 137г)',
        summary: 'Гречаний ліміт 2026 (550 мл) × 1',
        total: 350,
        pay: 'Картка (Термінал)',
        paySt: 'Оплачено в магазині',
        prro: '#CHK-88409',
        items: [{ type: 'prod', prodId: 'honey-buckwheat', vIdx: 1, qty: 1 }]
      }
    ],
    logs: [
      { t: '11:20', sku: 'SET-FAM-01 (BOM)', d: '-1 наб. (3 складники)', r: 'Сайт MDR-1048 (LiqPay)', a: 'Webhook' },
      { t: '10:05', sku: 'HON-BCK (550 мл)', d: '-1 → 3 шт.', r: 'Каса Одеса MDR-1047', a: 'Продавець' }
    ],
    inquiries: []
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

  global.MedarStore = {
    STORAGE_KEY,
    FREE_SHIPPING,
    load,
    save,
    getProduct,
    getStock,
    deduct,
    restore
  };
})(window);
