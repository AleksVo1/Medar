    const heroSlides = [
      { img: '/assets/hero_macro_acacia.webp', label: 'Вибір тижня • Одещина 2026', title: 'Мед білої акації', sub: 'Рідкий • 350 мл • Не кристалізується', price: '310 ₴', prodId: 'honey-acacia', vIdx: 1 },
      { img: '/assets/hero_tabletop.webp', label: 'Подарункова студія • −10%', title: 'Набір «Медові традиції»', sub: 'Горіхи + Крем-мед + Свічка з воску', price: '690 ₴', prodId: 'set-family', vIdx: 0 }
    ];

    const frontend = typeof document !== 'undefined';
    const stockApi = globalThis.MedarDemoStock;
    const FREE_SHIPPING = MedarFixtures.freeShipping;
    let session = null;
    if (frontend) { try {session = window.sessionStorage;} catch {} }
    const store = {...stockApi.readSession(session), products:MedarFixtures.products};
    let stock = null;
    let stockState = 'loading';
    let stockVersion = 0;
    let stockRead = null;
    let submitting = false;
    let checkoutError = '';
    let changes = null;
    const readableStock = () => !frontend || stockState === 'ready';
    const cartLocked = () => !!store.pending || submitting;

    function acceptStock(payload) {
      const next = stockApi.validateStock(payload);
      if (!next) return false;
      stock = next;
      stockState = 'ready';
      return true;
    }

    function paintStock() {
      const message = document.getElementById('demo-stock-message');
      const retry = document.getElementById('retry-stock');
      message.hidden = stockState === 'ready';
      retry.hidden = stockState !== 'unavailable';
      document.getElementById('demo-stock-text').textContent = stockState === 'loading'
        ? 'Перевіряємо тестові залишки…' : stockState === 'unavailable'
        ? 'Тестовий склад недоступний. Залишки не підтверджено.' : '';
    }

    async function refreshStock() {
      if (stockRead || submitting) return;
      const version = stockVersion;
      const old = JSON.stringify(stock);
      const oldState = stockState;
      stockRead = stockApi.api('/api/demo/stock');
      try {
        const {status,body} = await stockRead;
        if (version !== stockVersion) return;
        if (status !== 200 || !acceptStock(body?.stock)) stockState = 'unavailable';
      } catch {
        if (version !== stockVersion) return;
        stockState = 'unavailable';
      } finally {
        stockRead = null;
        if (version === stockVersion) {
          paintStock();
          if (oldState !== stockState || old !== JSON.stringify(stock)) renderRoute();
        }
      }
    }

    function initStock() {
      paintStock();
      void refreshStock();
      if (typeof BroadcastChannel === 'function') {
        changes = new BroadcastChannel('medar_demo_stock_updates_v1');
        changes.addEventListener('message', event => {
          if (event.data === 'stock-changed' && !document.hidden) void refreshStock();
        });
      }
      document.addEventListener('visibilitychange', () => {
        if (!document.hidden) void refreshStock();
      });
      window.addEventListener('focus', () => {if (!document.hidden) void refreshStock();});
      window.addEventListener('pageshow', event => {if (event.persisted) void refreshStock();});
    }


    const ui = {
      heroSlide: 0,
      selVar: {},
      prodDetailTab: 'desc',
      prodDetailImgIdx: 0,
      prodQty: 1,
      openFaq: 0,
      promoCode: '',
      promoApplied: false,
      filters: {
        q: '',
        cat: 'all',
        maxPrice: 800,
        vol: 'all',
        consistency: 'all',
        inStockOnly: false,
        sort: 'popular'
      },
      checkout: {carrier: 'novaposhta', payment: 'liqpay'}
    };

    const escapeHtml = (value) => String(value).replace(/[&<>"']/g, char => ({'&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;'}[char]));

    const getP = stockApi.getProduct;
    function getStock(p, index = 0) {
      if (!p) return 0;
      if (frontend) return readableStock() ? stock?.[p.id]?.[index] ?? 0 : 0;
      // Static, non-interactive display only. Never used by browser actions.
      if (p.isBom && p.bom?.length) return Math.min(...p.bom.map(c =>
        Math.floor((getP(c.refId)?.variants[c.refV]?.stock ?? 0) / c.qty)
      ));
      return p.variants[index]?.stock ?? 0;
    }
    function persist() {
      updateNavCartCount();
      return stockApi.writeSession(session, store);
    }


    function toggleMobileNav() { document.getElementById('mobile-nav').classList.toggle('hidden'); }
    function closeMobileNav() { document.getElementById('mobile-nav').classList.add('hidden'); }
    function openFilterDrawer() {
      document.getElementById('mobile-filter-body').innerHTML = renderFilterControlsHtml();
      document.getElementById('filter-drawer').classList.remove('hidden');
    }
    function closeFilterDrawer() { document.getElementById('filter-drawer').classList.add('hidden'); }

    function toast(msg, type = 'ok') {
      const c = document.getElementById('toast-container'), el = document.createElement('div');
      el.className = 'px-4 py-2.5 rounded-2xl shadow-xl text-xs font-semibold text-white pointer-events-auto';
      el.style.background = type === 'warn' ? '#B91C1C' : '#111113';
      el.textContent = msg;
      c.appendChild(el);
      setTimeout(() => el.remove(), 3200);
    }

    function cartTotals() {
      let qty = 0, subtotal = 0;
      store.cart.forEach(item => {
        qty += item.qty;
        const unit = item.type === 'box' ? item.price : (getP(item.prodId)?.variants[item.vIdx]?.price || 0);
        subtotal += unit * item.qty;
      });
      const discount = ui.promoApplied ? Math.round(subtotal * 0.1) : 0;
      const afterDiscount = Math.max(0, subtotal - discount);
      return { qty, subtotal, discount, afterDiscount };
    }

    function updateNavCartCount() {
      const el = document.getElementById('nav-cart-count');
      if (el) el.textContent = cartTotals().qty;
    }

    function addProductToCart(id, vi = 0, qtyAdd = 1, silent = false) {
      if (cartLocked()) { toast('Спочатку перевірте попереднє демо-замовлення.', 'warn'); return false; }
      if (!readableStock()) { toast('Тестовий склад недоступний.', 'warn'); return false; }
      const p = getP(id);
      if (!p?.variants[vi] || !Number.isSafeInteger(qtyAdd) || qtyAdd < 1) return false;
      const avail = getStock(p, vi);
      const ex = store.cart.find(c => c.type === 'prod' && c.prodId === id && c.vIdx === vi);
      if ((ex?.qty || 0) + qtyAdd > avail) {
        toast(`На складі залишилось лише ${avail} шт.`, 'warn');
        return false;
      }
      if (ex) ex.qty += qtyAdd;
      else store.cart.push({ type: 'prod', prodId: id, vIdx: vi, qty: qtyAdd });
      persist();
      if (!silent) toast(`Додано у кошик: ${p.name}`, 'ok');
      return true;
    }

    function buyNowProduct(id, vi = 0, qtyAdd = 1) {
      if (addProductToCart(id, vi, qtyAdd, true)) {
        goTo('/checkout/');
      }
    }

    // =========================================================================
    // ROUTER
    // =========================================================================
    // Keep the approved storefront views; only their address and lifecycle change.
    let renderedRoute = null;
    const routeByAddress = () => MedarRoutes.parse(location.pathname + location.search + location.hash);
    const parseRoute = () => routeByAddress() || {path: location.pathname, id: null, params: new URLSearchParams()};
    const defaultFilters = () => ({ q: '', cat: 'all', maxPrice: 800, vol: 'all', consistency: 'all', inStockOnly: false, sort: 'popular' });
    const categories = new Set(['honey', 'cream', 'nuts', 'gifts', 'apitherapy', 'extras']);
    const textures = new Set(['liquid', 'cream', 'nuts', 'dark', 'apitherapy']);
    const paramsOrDefault = (params, key, values) => {
      const listed = params.getAll(key);
      return listed.length === 1 && values.has(listed[0]) ? listed[0] : 'all';
    };

    function updateFilterURL(key, value) {
      const next = new URL(location.href);
      next.searchParams.delete(key);
      if (value !== 'all') next.searchParams.set(key, value);
      history.replaceState(history.state, '', next);
      renderedRoute = routeByAddress();
      highlightNav(renderedRoute.path, renderedRoute.params);
    }

    function highlightNav(path, params) {
      const cat = paramsOrDefault(params, 'cat', categories);
      const filter = cat === 'gifts' || cat === 'apitherapy' ? cat : 'catalog';
      const active = path === '/' ? 'home' : path === '/catalog' ? filter : path.startsWith('/product/') ? 'catalog' : path === '/contacts' ? 'contacts' : '';
      document.querySelectorAll('[data-nav]').forEach(link => {
        const isActive = link.dataset.nav === active;
        if (link.classList.contains('nav-link')) link.classList.toggle('nav-link-active', isActive);
        if (isActive) link.setAttribute('aria-current', 'page');
        else link.removeAttribute('aria-current');
      });
    }

    function renderRoute({ focus = false, scroll = false, invalidLegacy = false } = {}) {
      const route = invalidLegacy ? null : routeByAddress();
      const changed = route?.href !== renderedRoute?.href;
      const {path, id, params} = route || {path: '', id: null, params: new URLSearchParams()};
      const main = document.getElementById('page-content');
      highlightNav(path, params);
      updateNavCartCount();
      if (changed) {closeMobileNav();closeFilterDrawer();}
      if (id && renderedRoute?.id !== id) {
        ui.prodDetailImgIdx = 0; ui.prodDetailTab = 'desc'; ui.prodQty = 1;
      }
      renderedRoute = route;
      const prod = id && getP(id);
      let title = route?.title;
      if (path === '/catalog') {
        if (changed) ui.filters = {
          ...defaultFilters(),
          cat: paramsOrDefault(params, 'cat', categories),
          consistency: paramsOrDefault(params, 'consistency', textures)
        };
        main.innerHTML = viewCatalog();
        attachCatalogListeners();
      } else if (prod?.ch.site) {
        title = prod.name;
        main.innerHTML = viewProduct(prod);
      } else if (path === '/contacts') {
        main.innerHTML = viewContacts();
      } else if (path === '/cart') {
        main.innerHTML = viewCart();
      } else if (path === '/checkout') {
        main.innerHTML = viewCheckout();
      } else if (path === '/order-success') {
        main.innerHTML = viewOrderSuccess();
      } else if (path === '/') {
        main.innerHTML = viewHome();
        renderHeroSlideDom();
        renderBoxBuilderDom();
      } else {
        title = 'Сторінку не знайдено';
        main.innerHTML = missingView();
      }
      document.title = title + ' | Медар';
      if (focus) document.getElementById('app-main').focus({preventScroll:true});
      if (scroll) window.scrollTo({top:0,behavior:'instant'});
    }

    function missingView() {
      return `<section class="max-w-[960px] mx-auto px-4 sm:px-6 py-12 space-y-4">
        <p class="text-sm text-[#6E6E73]">404</p>
        <h1 class="section-title text-3xl sm:text-4xl font-extrabold">Сторінку не знайдено</h1>
        <p class="text-sm text-[#52525B]">Перевірте адресу або виберіть інший товар у каталозі.</p>
        <a href="/catalog/" class="btn-ink inline-block px-5 py-3 rounded-full text-sm font-bold">До каталогу</a>
      </section>`;
    }

    function goTo(href, state = null) {
      const next = MedarRoutes.parse(href);
      if (!next) return;
      const old = location.pathname + location.search + location.hash;
      if (old !== next.href || state) history.pushState(state, '', next.href);
      renderRoute({focus:true, scroll:true});
    }

    function syncURL() {
      const old = MedarRoutes.legacy(location);
      if (old === null) { renderRoute({invalidLegacy:true}); return; }
      if (old) history.replaceState(history.state, '', old.href);
      else {
        const route = routeByAddress();
        if (route && route.href !== location.pathname + location.search + location.hash) {
          history.replaceState(history.state, '', route.href);
        }
      }
      renderRoute();
    }

    if (typeof document !== 'undefined') {
      window.addEventListener('popstate', syncURL);
      window.addEventListener('hashchange', syncURL);
      document.addEventListener('click', event => {
        if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
        const a = event.target.closest('a[href]');
        if (!a || a.hasAttribute('download') || (a.target && a.target !== '_self')) return;
        const target = a.getAttribute('href');
        if (!target.startsWith('/') || !MedarRoutes.parse(target)) return;
        event.preventDefault();
        closeMobileNav();
        goTo(target);
      });
    }

    // =========================================================================
    // REUSABLE PRODUCT CARD (BENTO 2026)
    // =========================================================================
    function productCardHtml(p) {
      const vi = ui.selVar[p.id] ?? 0;
      const v = p.variants[vi] || p.variants[0];
      const qty = getStock(p, vi);
      const pill = !readableStock() ? 'Залишок не підтверджено' : qty === 0 ? 'Немає' : qty < 5 ? `Лише ${qty} шт.` : p.badge;

      return `
      <article class="bento-product rounded-[28px] p-5 flex flex-col justify-between">
        <div>
          <div class="h-5 flex items-center justify-between mb-1">
            <span class="text-[11px] font-semibold text-[#8E8E93]">${p.catName}</span>
            ${pill ? `<span class="text-[11px] font-bold px-2.5 py-0.5 rounded-full ${qty < 5 ? 'bg-[#FEE2E2] text-[#B91C1C]' : 'bg-white text-[#111113] shadow-sm'}">${pill}</span>` : ''}
          </div>

          <a href="/product/${p.id}/" onclick="ui.prodDetailImgIdx=0;ui.prodQty=1;" class="w-full h-44 flex items-center justify-center overflow-hidden">
            <img src="${MedarRoutes.asset(p.img)}" alt="${p.name}" class="prod-photo ${p.blend ? 'max-h-40 w-auto object-contain blend-multiply' : 'w-36 h-36 object-cover rounded-2xl shadow-sm'}" />
          </a>

          <div class="mt-2 space-y-1">
            <a href="/product/${p.id}/" onclick="ui.prodDetailImgIdx=0;ui.prodQty=1;" class="block text-[15px] font-bold text-[#111113] tracking-tight hover:text-[#B45309] transition">${p.name}</a>
            <p class="text-xs text-[#6E6E73]">${p.sub}</p>
          </div>

          <div class="inline-flex flex-wrap gap-1 p-1 rounded-full bg-black/[0.045] mt-3.5 mb-4">
            ${p.variants.map((vr, i) => `
              <button onclick="selectCardVariant('${p.id}', ${i})" class="px-2.5 py-1 rounded-full text-[11px] font-semibold transition cursor-pointer ${i === vi ? 'seg-active' : 'text-[#6E6E73]'}">${vr.label}</button>
            `).join('')}
          </div>
        </div>

        <div class="flex items-center justify-between pt-3 border-t border-black/[0.06]">
          <div>
            ${v.old ? `<span class="text-xs line-through text-[#8E8E93] mr-1.5 tabular">${v.old} ₴</span>` : ''}
            <span class="text-lg font-extrabold text-[#111113] tabular">${v.price} ₴</span>
          </div>
          <button ${qty === 0 || cartLocked() ? 'disabled' : ''} onclick="addProductToCart('${p.id}', ${vi})"
            class="btn-ink w-10 h-10 rounded-full flex items-center justify-center text-lg font-medium cursor-pointer" title="Додати у кошик">+</button>
        </div>
      </article>`;
    }

    function selectCardVariant(pid, idx) {
      ui.selVar[pid] = idx;
      const { path } = parseRoute();
      if (path === '/catalog') renderCatalogGridOnly();
      else if (path === '/') {
        const el = document.getElementById('home-bestsellers-grid');
        if (el) el.innerHTML = store.products.filter(p => p.ch.site && p.bestseller).slice(0, 4).map(productCardHtml).join('');
      } else if (path.startsWith('/product/')) {
        renderRoute();
      }
    }

    // =========================================================================
    // PAGE 1: HOME (CONVERSION LANDING + BESTSELLERS + MOTIVATION BLOCKS)
    // =========================================================================
    function viewHome() {
      const bestsellers = store.products.filter(p => p.ch.site && p.bestseller).slice(0, 4);
      const faqs = [
        { q: 'Чи не розіб’ється скляна банка під час доставки Новою Поштою або Укрпоштою?', a: 'Кожну скляну банку ми загортаємо у багатошаровий повітряний захист та щільний гофрокартон із фіксаторами. Якщо банка все ж пошкодиться в дорозі — безкоштовно надішлемо нову в той же день.' },
        { q: 'Звідки мед і чи справді він без цукру та нагрівання?', a: 'Ми працюємо з 2018 року та напряму відбираємо лімітовані партії у перевірених пасічників-партнерів Одещини, Чернігівщини та Карпат. Кожна партія проходить перевірку вологості й смаку до фасування.' },
        { q: 'Як швидко відправляєте замовлення і які способи оплати?', a: 'Замовлення, оформлені до 16:00, відправляємо в той же день Новою Поштою або Укрпоштою. Оплата: карткою онлайн, через LiqPay або післяплатою при отриманні. Від 1 100 ₴ — доставка безкоштовна.' },
        { q: 'Чи можна спробувати мед перед покупкою в Одесі?', a: 'Так! У нашому бутіку на просп. Князя Володимира Великого, 137г (колишн. Добровольського) щодня з 09:00 до 18:00 доступна безкоштовна дегустація 6 видів крем-меду та сортових медів.' }
      ];

      return `
      <!-- 1. ASYMMETRIC SPATIAL BENTO HERO -->
      <section class="max-w-[1320px] mx-auto px-4 sm:px-6">
        <div class="grid grid-cols-1 lg:grid-cols-12 gap-4 items-stretch">
          <div class="lg:col-span-7 rounded-[32px] sm:rounded-[36px] bento-surface p-5 sm:p-10 lg:p-12 flex flex-col justify-between gap-7 lg:gap-10">
            <div class="flex flex-wrap items-center justify-between gap-2">
              <div class="inline-flex items-center gap-2 px-3 py-1.5 rounded-full bg-white border border-black/[0.06] text-[11px] sm:text-xs font-semibold text-[#111113] shadow-sm whitespace-nowrap">
                <span class="w-2 h-2 rounded-full bg-[#D97706] shrink-0"></span>
                <span>Одеса • Врожай 2026 • Відбірні пасіки</span>
              </div>
              <span class="hidden sm:inline text-xs font-semibold text-[#6E6E73]">Працюємо з 2018</span>
            </div>

            <div class="space-y-4 sm:space-y-5">
              <h1 class="display-title text-[36px] sm:text-[54px] lg:text-[64px] font-extrabold text-[#111113]">
                Справжній мед<br/>
                нової культури <span class="honey-text">смаку.</span>
              </h1>
              <p class="text-sm sm:text-base text-[#52525B] max-w-lg leading-relaxed">
                Відбираємо лімітовані монофлорні партії у перевірених пасічників України — 9 сортів сирого меду, повітряний крем-мед, горіхи в акації та курси апітерапії.
              </p>
              <div class="flex flex-wrap items-center gap-2.5 sm:gap-3 pt-1">
                <a href="/catalog/" class="btn-ink px-5 sm:px-6 py-3 sm:py-3.5 rounded-full text-xs sm:text-sm font-semibold inline-flex items-center gap-2">
                  <span>Перейти в каталог</span>
                  <svg class="w-4 h-4" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24"><path d="M5 12h14M13 6l6 6-6 6"/></svg>
                </a>
                <button onclick="document.getElementById('home-box-builder').scrollIntoView({behavior:'smooth'})" class="btn-glass px-5 sm:px-6 py-3 sm:py-3.5 rounded-full text-xs sm:text-sm font-semibold cursor-pointer">
                  Зібрати бокс −10%
                </button>
              </div>
            </div>

            <div class="grid grid-cols-3 gap-3 sm:gap-4 pt-5 sm:pt-6 border-t border-black/[0.07]">
              <div>
                <div class="text-base sm:text-xl font-extrabold text-[#111113] tabular">★ 4.9 / 5</div>
                <div class="text-[11px] sm:text-xs text-[#6E6E73] mt-0.5">97% відгуків</div>
              </div>
              <div>
                <div class="text-base sm:text-xl font-extrabold text-[#111113]">Сьогодні</div>
                <div class="text-[11px] sm:text-xs text-[#6E6E73] mt-0.5">Нова Пошта / УП</div>
              </div>
              <div>
                <div class="text-base sm:text-xl font-extrabold text-[#111113]">LiqPay</div>
                <div class="text-[11px] sm:text-xs text-[#6E6E73] mt-0.5">Картка • Післяплата</div>
              </div>
            </div>
          </div>

          <div class="lg:col-span-5 relative rounded-[32px] sm:rounded-[36px] overflow-hidden min-h-[430px] sm:min-h-[520px] lg:min-h-full bg-[#E8E2D8] shadow-[0_28px_56px_-28px_rgba(17,17,19,0.22)]">
            <img id="hero-bg-img" src="/assets/hero_macro_acacia.webp" alt="Мед білої акації Медар"
              class="absolute inset-0 w-full h-full object-cover object-center transition-all duration-500" />
            <div class="absolute top-4 right-4 z-10 liquid-glass-pill-dark rounded-full px-2.5 py-1.5 flex items-center gap-2">
              <button onclick="setHeroSlide(0)" id="hdot-0" class="h-1.5 rounded-full transition-all cursor-pointer" aria-label="Слайд 1"></button>
              <button onclick="setHeroSlide(1)" id="hdot-1" class="h-1.5 rounded-full transition-all cursor-pointer" aria-label="Слайд 2"></button>
            </div>
            <div class="absolute inset-x-4 bottom-4 z-10">
              <div class="liquid-glass-card rounded-[24px] p-4 flex items-center justify-between gap-3">
                <a id="hero-spot-link" href="/product/honey-acacia/" class="min-w-0 flex-1">
                  <div id="hero-spot-label" class="text-[11px] font-bold uppercase tracking-wider text-[#B45309]">Вибір тижня • Одещина 2026</div>
                  <div id="hero-spot-title" class="text-base font-extrabold text-[#111113] truncate mt-0.5">Мед білої акації</div>
                  <div id="hero-spot-sub" class="text-xs text-[#52525B] truncate">Рідкий • 350 мл • Не кристалізується</div>
                </a>
                <div class="flex items-center gap-2.5 shrink-0">
                  <div id="hero-spot-price" class="text-lg font-extrabold text-[#111113] tabular">310 ₴</div>
                  <button onclick="addHeroSpotToCart()" class="btn-ink w-10 h-10 rounded-full flex items-center justify-center text-lg font-medium cursor-pointer" title="Додати у кошик">+</button>
                </div>
              </div>
            </div>
          </div>
        </div>
      </section>

      <!-- 2. TOP BESTSELLERS (ONLY TOP-4 FLAGSHIPS -> LINK TO FULL CATALOG) -->
      <section class="max-w-[1320px] mx-auto px-4 sm:px-6 pt-16 pb-14 space-y-7">
        <div class="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
          <div>
            <span class="text-xs font-bold uppercase tracking-wider text-[#B45309]">Вибір покупців</span>
            <h2 class="section-title text-3xl sm:text-4xl font-extrabold text-[#111113] mt-1">Найбільш продавані смаки</h2>
          </div>
          <a href="/catalog/" class="inline-flex items-center gap-2 text-sm font-bold text-[#111113] hover:text-[#B45309] transition">
            <span>Дивитись увесь каталог (${store.products.filter(p=>p.ch.site).length} позицій)</span>
            <svg class="w-4 h-4" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24"><path d="M5 12h14M13 6l6 6-6 6"/></svg>
          </a>
        </div>
        <div id="home-bestsellers-grid" class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          ${bestsellers.map(productCardHtml).join('')}
        </div>
      </section>

      <!-- 3. MOTIVATION & QUALITY PROOF BENTO (WHY BUY FROM MEDAR) -->
      <section class="max-w-[1320px] mx-auto px-4 sm:px-6 pb-16 space-y-6">
        <div class="max-w-xl">
          <span class="text-xs font-bold uppercase tracking-wider text-[#B45309]">Стандарти якості Медар</span>
          <h2 class="section-title text-3xl sm:text-4xl font-extrabold text-[#111113] mt-1">Чому 97% клієнтів повертаються знову</h2>
        </div>

        <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          <div class="bento-surface rounded-[28px] p-6 space-y-3">
            <div class="w-10 h-10 rounded-2xl bg-white shadow-sm flex items-center justify-center text-[#B45309] font-extrabold text-sm">01</div>
            <h3 class="text-base font-extrabold text-[#111113]">Відбір без посередників</h3>
            <p class="text-xs text-[#52525B] leading-relaxed">Закуповуємо мед напряму у перевірених сімейних пасік України. Жодного нагрівання, фільтрації чи підсолоджувачів.</p>
          </div>
          <div class="bento-surface rounded-[28px] p-6 space-y-3">
            <div class="w-10 h-10 rounded-2xl bg-white shadow-sm flex items-center justify-center text-[#B45309] font-extrabold text-sm">02</div>
            <h3 class="text-base font-extrabold text-[#111113]">Захист скла на 100%</h3>
            <p class="text-xs text-[#52525B] leading-relaxed">Броньоване крафт-пакування для кожної банки. Відправляємо Новою Поштою та Укрпоштою щодня, від 1 100 ₴ — безкоштовно.</p>
          </div>
          <div class="bento-surface rounded-[28px] p-6 space-y-3">
            <div class="w-10 h-10 rounded-2xl bg-white shadow-sm flex items-center justify-center text-[#B45309] font-extrabold text-sm">03</div>
            <h3 class="text-base font-extrabold text-[#111113]">Зручна оплата без ризику</h3>
            <p class="text-xs text-[#52525B] leading-relaxed">Оплачуйте карткою онлайн, через LiqPay або післяплатою після огляду посилки у відділенні. Працюємо як офіційний ФОП.</p>
          </div>
          <div class="bento-surface rounded-[28px] p-6 space-y-3">
            <div class="w-10 h-10 rounded-2xl bg-white shadow-sm flex items-center justify-center text-[#B45309] font-extrabold text-sm">04</div>
            <h3 class="text-base font-extrabold text-[#111113]">Живий бутік в Одесі</h3>
            <p class="text-xs text-[#52525B] leading-relaxed">Не віртуальна вітрина — приходьте на безкоштовну дегустацію 6 смаків крем-меду щодня або забирайте замовлення самовивозом.</p>
          </div>
        </div>
      </section>

      <!-- 4. INTERACTIVE TASTE GUIDE (CHOOSE BY NEED IN 10 SECONDS) -->
      <section class="max-w-[1320px] mx-auto px-4 sm:px-6 pb-16 space-y-6">
        <div class="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
          <div>
            <span class="text-xs font-bold uppercase tracking-wider text-[#B45309]">Гід по смаках</span>
            <h2 class="section-title text-3xl sm:text-4xl font-extrabold text-[#111113] mt-1">Для якої задачі обираєте мед?</h2>
          </div>
          <p class="text-xs text-[#6E6E73]">Натисніть сценарій — відкриємо підібрані позиції у каталозі</p>
        </div>
        <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          <a href="/catalog/?cat=honey" class="group bento-product rounded-[28px] p-6 flex flex-col justify-between gap-5">
            <div class="space-y-2">
              <span class="text-[11px] font-bold px-2.5 py-1 rounded-full bg-white text-[#111113]">Щодня та дітям</span>
              <h3 class="text-lg font-extrabold text-[#111113] pt-1">Ніжні монофлорні сорти</h3>
              <p class="text-xs text-[#52525B]">Прозора біла акація без алергенів та насичений гречаний ліміт для імунітету.</p>
            </div>
            <span class="text-xs font-bold text-[#B45309] group-hover:translate-x-1 transition inline-block">Відкрити сорти →</span>
          </a>
          <a href="/catalog/?cat=cream" class="group bento-product rounded-[28px] p-6 flex flex-col justify-between gap-5">
            <div class="space-y-2">
              <span class="text-[11px] font-bold px-2.5 py-1 rounded-full bg-white text-[#111113]">Замість солодкого</span>
              <h3 class="text-lg font-extrabold text-[#111113] pt-1">Повітряний крем-мед</h3>
              <p class="text-xs text-[#52525B]">Обліпиха, лісова ягода та шоколад із фундуком — без доданого цукру, ніжно до сніданків.</p>
            </div>
            <span class="text-xs font-bold text-[#B45309] group-hover:translate-x-1 transition inline-block">Обрати смак →</span>
          </a>
          <a href="/catalog/?cat=gifts" class="group bento-product rounded-[28px] p-6 flex flex-col justify-between gap-5">
            <div class="space-y-2">
              <span class="text-[11px] font-bold px-2.5 py-1 rounded-full bg-white text-[#111113]">На подарунок</span>
              <h3 class="text-lg font-extrabold text-[#111113] pt-1">Естетичні бокси −10%</h3>
              <p class="text-xs text-[#52525B]">Готові подарункові сети у крафтовій коробці зі стружкою, листівкою та свічкою з воску.</p>
            </div>
            <span class="text-xs font-bold text-[#B45309] group-hover:translate-x-1 transition inline-block">Дивитись бокси →</span>
          </a>
          <a href="/catalog/?cat=apitherapy" class="group rounded-[28px] bg-[#141416] text-white p-6 flex flex-col justify-between gap-5 hover:bg-[#1C1C20] transition">
            <div class="space-y-2">
              <span class="text-[11px] font-bold px-2.5 py-1 rounded-full bg-white/10 text-white">Хіт Prom.ua</span>
              <h3 class="text-lg font-extrabold text-white pt-1">Природна апітерапія</h3>
              <p class="text-xs text-white/70">Карпатська фітовитяжка для суглобів (49 відгуків) та настоянка підмору курсами на 30 днів.</p>
            </div>
            <span class="text-xs font-bold text-[#F59E0B] group-hover:translate-x-1 transition inline-block">Дивитись курси →</span>
          </a>
        </div>
      </section>

      <!-- 5. INTERACTIVE 3-SLOT GIFT BOX STUDIO -->
      <section id="home-box-builder" class="scroll-mt-24 max-w-[1320px] mx-auto px-4 sm:px-6 pb-16">
        <div class="rounded-[36px] bento-surface p-6 sm:p-10 lg:p-12 space-y-8">
          <div class="flex flex-col lg:flex-row lg:items-end justify-between gap-5">
            <div class="space-y-2 max-w-xl">
              <span class="inline-block text-xs font-bold uppercase tracking-wider text-[#B45309]">Подарункова студія • Знижка −10%</span>
              <h2 class="section-title text-3xl sm:text-4xl font-extrabold text-[#111113]">Зберіть власний медовий бокс</h2>
              <p class="text-sm text-[#52525B]">Оберіть 3 будь-які позиції. Крафтова коробка зі стружкою й листівкою — у подарунок, знижка −10% рахується автоматично.</p>
            </div>
            <div class="flex items-center gap-4 shrink-0 bg-white rounded-full pl-5 pr-2 py-2 shadow-sm border border-black/[0.06]">
              <div>
                <div class="text-[11px] font-medium text-[#6E6E73]">Вартість боксу</div>
                <div class="flex items-baseline gap-1.5">
                  <span id="box-old-price" class="text-xs line-through text-[#8E8E93] tabular"></span>
                  <span id="box-final-price" class="text-xl font-extrabold text-[#111113] tabular">0 ₴</span>
                </div>
              </div>
              <button id="box-add-btn" onclick="addCustomBoxToCart()" class="btn-ink px-5 py-3 rounded-full text-xs font-semibold cursor-pointer">Додати бокс</button>
            </div>
          </div>
          <div id="box-slots" class="grid grid-cols-1 md:grid-cols-3 gap-4"></div>
          <div class="space-y-3">
            <div class="text-xs font-semibold text-[#6E6E73]">Натисніть, щоб додати у вільний слот:</div>
            <div id="box-picker" class="flex flex-wrap gap-2"></div>
          </div>
        </div>
      </section>

      <!-- 6. SOCIAL PROOF / REAL REVIEWS BENTO -->
      <section class="max-w-[1320px] mx-auto px-4 sm:px-6 pb-16 space-y-6">
        <div class="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
          <div>
            <span class="text-xs font-bold uppercase tracking-wider text-[#B45309]">Перевірені відгуки</span>
            <h2 class="section-title text-3xl sm:text-4xl font-extrabold text-[#111113] mt-1">Що кажуть покупці «Медар»</h2>
          </div>
          <div class="inline-flex items-center gap-2 text-xs font-bold px-3.5 py-2 rounded-full bento-surface">
            <span>★ 4.9 / 5 на Prom.ua</span>
            <span class="opacity-30">•</span>
            <span>★ 5.0 Google Maps Одеса</span>
          </div>
        </div>
        <div class="grid grid-cols-1 md:grid-cols-3 gap-4">
          <div class="bento-surface rounded-[28px] p-6 flex flex-col justify-between gap-4">
            <div class="space-y-3">
              <div class="text-xs font-bold text-[#D97706]">★★★★★</div>
              <p class="text-sm text-[#111113] leading-relaxed">«Брала мед білої акації та крем-мед обліпиха з доставкою у Київ. Упакували скло так надійно, що жодної подряпини. Смак натуральний, не приторний — дитина в захваті!»</p>
            </div>
            <div class="flex items-center justify-between pt-3 border-t border-black/[0.06] text-xs">
              <span class="font-bold text-[#111113]">Олена М. • Київ</span>
              <a href="/product/honey-acacia/" class="text-[#B45309] font-semibold hover:underline">Мед акації →</a>
            </div>
          </div>
          <div class="bento-surface rounded-[28px] p-6 flex flex-col justify-between gap-4">
            <div class="space-y-3">
              <div class="text-xs font-bold text-[#D97706]">★★★★★</div>
              <p class="text-sm text-[#111113] leading-relaxed">«Заїхали в магазин на просп. Володимира Великого, дали спробувати 5 смаків крем-меду безкоштовно. Узяли горіхи в меді та подарунковий бокс батькам. Сервіс топ!»</p>
            </div>
            <div class="flex items-center justify-between pt-3 border-t border-black/[0.06] text-xs">
              <span class="font-bold text-[#111113]">Марина С. • Одеса</span>
              <a href="/product/set-family/" class="text-[#B45309] font-semibold hover:underline">Набір традицій →</a>
            </div>
          </div>
          <div class="bento-surface rounded-[28px] p-6 flex flex-col justify-between gap-4">
            <div class="space-y-3">
              <div class="text-xs font-bold text-[#D97706]">★★★★★</div>
              <p class="text-sm text-[#111113] leading-relaxed">«Замовляю фітовитяжку для суглобів уже втретє — швидка відправка Укрпоштою, зручно оплатити через LiqPay без зайвих комісій на пошті.»</p>
            </div>
            <div class="flex items-center justify-between pt-3 border-t border-black/[0.06] text-xs">
              <span class="font-bold text-[#111113]">Олександр Б. • Харків</span>
              <a href="/product/api-extract/" class="text-[#B45309] font-semibold hover:underline">Апітерапія →</a>
            </div>
          </div>
        </div>
      </section>

      <!-- 7. DUAL BENTO: ODESA BOUTIQUE + APITHERAPY -->
      <section class="max-w-[1320px] mx-auto px-4 sm:px-6 pb-16">
        <div class="grid grid-cols-1 lg:grid-cols-12 gap-4">
          <div class="lg:col-span-7 relative rounded-[36px] overflow-hidden min-h-[420px] flex flex-col justify-end p-5 sm:p-7 shadow-[0_24px_48px_-28px_rgba(17,17,19,0.2)]">
            <img src="/assets/hero_tabletop.webp" alt="Бутік-дегустація меду Медар в Одесі" class="absolute inset-0 w-full h-full object-cover object-center" />
            <div class="absolute inset-0 pointer-events-none" style="background:linear-gradient(0deg, rgba(17,17,19,0.42) 0%, rgba(17,17,19,0) 48%);"></div>
            <div class="liquid-glass-card relative z-10 rounded-[26px] p-5 sm:p-6 space-y-3.5">
              <div class="flex flex-wrap items-center justify-between gap-2">
                <span class="text-xs font-bold uppercase tracking-wider text-[#B45309]">Бутік-дегустація в Одесі</span>
                <span class="text-xs font-bold text-[#111113] bg-white px-2.5 py-1 rounded-full shadow-sm">★ 5.0 Google Maps</span>
              </div>
              <h3 class="section-title text-xl sm:text-2xl font-extrabold text-[#111113]">Спробуйте 6 видів крем-меду безкоштовно перед покупкою</h3>
              <div class="flex flex-col sm:flex-row sm:items-end justify-between gap-3 pt-1">
                <div class="text-xs text-[#3F3F46] space-y-1">
                  <div><strong class="text-[#111113]">Адреса:</strong> просп. Князя Володимира Великого, 137г (колишн. Добровольського)</div>
                  <div><strong class="text-[#111113]">Графік:</strong> Щодня 09:00 – 18:00 • +380 (99) 623-52-83</div>
                </div>
                <a href="/contacts/" class="btn-ink px-4 py-2.5 rounded-full text-xs font-semibold shrink-0 text-center">Контакти та карта</a>
              </div>
            </div>
          </div>

          <div class="lg:col-span-5 rounded-[36px] bg-[#141416] text-white p-7 sm:p-9 flex flex-col justify-between gap-8">
            <div class="space-y-4">
              <span class="inline-block text-xs font-semibold px-3 py-1 rounded-full bg-white/10 text-white/90">Апітерапія • Хіт Prom.ua</span>
              <h3 class="section-title text-2xl sm:text-3xl font-extrabold text-white">Природна підтримка курсами по 30 днів</h3>
              <p class="text-sm text-white/70 leading-relaxed">Бестселери з десятками відгуків — карпатська фітовитяжка для суглобів та настоянка підмору 20% у комплексах зі знижкою −10%.</p>
            </div>
            <div class="space-y-3">
              <div class="rounded-[22px] bg-white/[0.06] border border-white/10 p-4 flex items-center justify-between gap-3">
                <a href="/product/api-course-joints/" class="min-w-0">
                  <div class="text-sm font-bold text-white truncate hover:text-[#F59E0B] transition">Курс «Підтримка суглобів»</div>
                  <div class="text-xs text-white/60 mt-0.5">Витяжка трав + Підмор 20% • 30 днів</div>
                </a>
                <div class="text-right shrink-0">
                  <div class="text-base font-extrabold tabular">390 ₴</div>
                  <button onclick="addProductToCart('api-course-joints', 0)" class="text-xs font-semibold text-[#F59E0B] hover:underline cursor-pointer">+ Додати</button>
                </div>
              </div>
              <a href="/catalog/?cat=apitherapy" class="block text-center w-full py-3.5 rounded-full bg-white text-[#111113] text-xs font-bold hover:bg-white/90 transition">Дивитись усі позиції апітерапії</a>
              <div class="text-[11px] text-white/45 text-center">Дієтичні добавки. Не є лікарськими засобами.</div>
            </div>
          </div>
        </div>
      </section>

      <!-- 8. CONVERSION FAQ ACCORDION -->
      <section class="max-w-[960px] mx-auto px-4 sm:px-6 pb-6 space-y-5">
        <div class="text-center space-y-1">
          <span class="text-xs font-bold uppercase tracking-wider text-[#B45309]">Часті питання</span>
          <h2 class="section-title text-2xl sm:text-3xl font-extrabold text-[#111113]">Усе перед замовленням</h2>
        </div>
        <div class="space-y-2.5">
          ${faqs.map((f, idx) => `
            <div class="bento-surface rounded-2xl overflow-hidden">
              <button onclick="toggleFaq(${idx})" class="w-full px-5 py-4 flex items-center justify-between gap-4 text-left cursor-pointer">
                <span class="text-sm font-bold text-[#111113]">${escapeHtml(f.q)}</span>
                <span class="text-lg font-semibold text-[#6E6E73] shrink-0">${ui.openFaq === idx ? '−' : '+'}</span>
              </button>
              <div class="${ui.openFaq === idx ? 'block' : 'hidden'} px-5 pb-4 text-xs sm:text-sm text-[#52525B] leading-relaxed border-t border-black/[0.05] pt-3">${f.a}</div>
            </div>
          `).join('')}
        </div>
      </section>`;
    }

    function toggleFaq(idx) {
      ui.openFaq = ui.openFaq === idx ? -1 : idx;
      renderRoute();
    }

    function setHeroSlide(i) { ui.heroSlide = i; renderHeroSlideDom(); }
    function addHeroSpotToCart() { const s = heroSlides[ui.heroSlide]; addProductToCart(s.prodId, s.vIdx); }
    function renderHeroSlideDom() {
      const s = heroSlides[ui.heroSlide];
      const img = document.getElementById('hero-bg-img');
      if (!img) return;
      img.src = s.img;
      document.getElementById('hero-spot-label').textContent = s.label;
      document.getElementById('hero-spot-title').textContent = s.title;
      document.getElementById('hero-spot-sub').textContent = s.sub;
      document.getElementById('hero-spot-price').textContent = s.price;
      document.getElementById('hero-spot-link').href = `/product/${s.prodId}/`;
      [0, 1].forEach(i => {
        const d = document.getElementById('hdot-' + i);
        if (d) {
          d.style.width = i === ui.heroSlide ? '20px' : '6px';
          d.style.background = i === ui.heroSlide ? '#FFFFFF' : 'rgba(255,255,255,0.45)';
        }
      });
    }

    // BOX BUILDER (HOME)
    const boxPool = ['honey-acacia', 'cream-seabuck', 'nuts-mix', 'cream-berry', 'honey-buckwheat', 'cream-choco', 'wax-candle'];
    function renderBoxBuilderDom() {
      const slotsEl = document.getElementById('box-slots');
      if (!slotsEl) return;
      let sum = 0, filled = 0;
      slotsEl.innerHTML = store.boxSlots.map((sl, i) => {
        if (sl) {
          const p = getP(sl.prodId), v = p.variants[sl.vIdx];
          sum += v.price; filled++;
          return `<div class="bg-white rounded-[24px] p-4 flex items-center gap-4 border border-black/[0.05] shadow-sm">
            <div class="w-16 h-16 rounded-2xl bg-[#F5F5F7] flex items-center justify-center shrink-0 overflow-hidden p-1.5">
              <img src="${MedarRoutes.asset(p.img)}" alt="${p.name}" class="${p.blend ? 'max-h-14 w-auto object-contain blend-multiply' : 'w-14 h-14 object-cover rounded-xl'}" />
            </div>
            <div class="min-w-0 flex-1">
              <div class="text-[11px] font-bold text-[#B45309]">Слот ${i + 1}</div>
              <div class="text-sm font-bold text-[#111113] truncate">${p.name}</div>
              <div class="text-xs text-[#6E6E73] tabular">${v.label} • ${v.price} ₴</div>
              <button onclick="store.boxSlots[${i}]=null;persist();renderBoxBuilderDom()" class="mt-1 text-xs font-semibold text-[#8E8E93] hover:text-[#111113] underline cursor-pointer">Замінити</button>
            </div>
          </div>`;
        }
        return `<div class="rounded-[24px] p-5 border-2 border-dashed border-[#D1D1D6] flex flex-col justify-center min-h-[104px] bg-white/55">
          <div class="text-xs font-bold text-[#8E8E93]">Слот ${i + 1} — вільний</div>
          <div class="text-xs text-[#6E6E73] mt-0.5">Оберіть позицію нижче для знижки −10%</div>
        </div>`;
      }).join('');

      document.getElementById('box-picker').innerHTML = boxPool.map(id => {
        const p = getP(id), qty = getStock(p, 0);
        return `<button ${qty === 0 || cartLocked() ? 'disabled' : ''} onclick="pickBoxItem('${id}')" class="inline-flex items-center gap-2 bg-white hover:bg-[#111113] hover:text-white border border-black/[0.08] px-3 py-1.5 rounded-full text-xs font-semibold transition shadow-sm cursor-pointer disabled:opacity-40">
          <img src="${MedarRoutes.asset(p.img)}" alt="" class="w-5 h-5 object-contain rounded" />
          <span>${p.name}</span>
          <span class="opacity-65 tabular">${p.variants[0].price} ₴</span>
        </button>`;
      }).join('');

      const disc = filled === 3 ? Math.round(sum * 0.9) : sum;
      document.getElementById('box-old-price').textContent = filled === 3 ? `${sum} ₴` : '';
      document.getElementById('box-final-price').textContent = `${disc} ₴`;
      const btn = document.getElementById('box-add-btn');
      btn.disabled = filled < 3 || cartLocked() || !readableStock();
      btn.textContent = filled < 3 ? `Оберіть ще ${3 - filled}` : `Додати бокс (${disc} ₴)`;
    }

    function pickBoxItem(id) {
      const idx = store.boxSlots.findIndex(s => !s);
      store.boxSlots[idx !== -1 ? idx : 2] = { prodId: id, vIdx: 0 };
      persist();
      renderBoxBuilderDom();
    }

    function addCustomBoxToCart() {
      if (cartLocked()) { toast('Спочатку перевірте попереднє демо-замовлення.', 'warn'); return; }
      if (!readableStock()) {toast('Тестовий склад недоступний.', 'warn');return;}
      if (store.boxSlots.some(s => !s)) return;
      const comps = store.boxSlots.map(s => ({ ...s }));
      let sum = 0; const names = [];
      for (const c of comps) {
        const p = getP(c.prodId);
        if (getStock(p, c.vIdx) < 1) { toast(`Немає на складі: ${p.name}`, 'warn'); return; }
        sum += p.variants[c.vIdx].price; names.push(p.name);
      }
      store.cart.push({ type: 'box', title: 'Авторський бокс (−10%)', sub: names.join(' + '), price: Math.round(sum * 0.9), comps, qty: 1 });
      persist();
      toast('Авторський бокс додано у кошик!', 'ok');
      goTo('/cart/');
    }

    // =========================================================================
    // PAGE 2: CATALOG WITH FULL SIDEBAR FILTERS
    // =========================================================================
    function getFilteredProducts() {
      const f = ui.filters;
      const q = f.q.trim().toLowerCase();
      let list = store.products.filter(p => {
        if (!p.ch.site) return false;
        if (f.cat !== 'all' && p.cat !== f.cat) return false;
        if (f.consistency !== 'all' && p.consistency !== f.consistency) return false;
        if (q && !p.name.toLowerCase().includes(q) && !p.sub.toLowerCase().includes(q) && !p.sku.toLowerCase().includes(q)) return false;
        const minP = Math.min(...p.variants.map(v => v.price));
        if (minP > f.maxPrice) return false;
        if (f.vol !== 'all' && !p.variants.some(v => v.volKey === f.vol)) return false;
        if (f.inStockOnly && (!readableStock() || !p.variants.some((v, i) => getStock(p, i) > 0))) return false;
        return true;
      });
      if (f.sort === 'price_asc') list.sort((a, b) => a.variants[0].price - b.variants[0].price);
      else if (f.sort === 'price_desc') list.sort((a, b) => b.variants[0].price - a.variants[0].price);
      else if (f.sort === 'rating') list.sort((a, b) => (b.reviewsCount || 0) - (a.reviewsCount || 0));
      return list;
    }

    function renderFilterControlsHtml() {
      const f = ui.filters;
      const cats = [
        { id: 'all', l: 'Усі товари' }, { id: 'honey', l: 'Сортовий мед' }, { id: 'cream', l: 'Крем-мед' },
        { id: 'nuts', l: 'Горіхи в меді' }, { id: 'gifts', l: 'Подарункові бокси' }, { id: 'apitherapy', l: 'Апітерапія' }, { id: 'extras', l: 'Декор та чай' }
      ];
      const vols = [
        { id: 'all', l: 'Будь-який' }, { id: '100', l: '100 мл' }, { id: '200', l: '200 мл' }, { id: '350', l: '350 мл' }, { id: '550', l: '550 мл' }, { id: 'box', l: 'Бокс / Набір' }
      ];
      const cons = [
        { id: 'all', l: 'Будь-яка текстура' }, { id: 'liquid', l: 'Рідкий (не кристалізується)' }, { id: 'cream', l: 'Повітряний крем-мед' },
        { id: 'nuts', l: 'З горіхами' }, { id: 'dark', l: 'Темний насичений' }, { id: 'apitherapy', l: 'Трав’яний / Апітерапія' }
      ];

      return `
      <div class="space-y-6 text-xs">
        <div class="space-y-2">
          <div class="font-bold text-[#111113] uppercase tracking-wider text-[11px]">Пошук</div>
          <input value="${escapeHtml(f.q)}" oninput="setFilter('q', this.value)" type="text" placeholder="Акація, обліпиха, суглоби..."
            class="w-full rounded-xl bg-white border border-black/[0.09] px-3.5 py-2.5 text-xs focus:outline-none focus:border-[#111113]" />
        </div>

        <div class="space-y-2">
          <div class="font-bold text-[#111113] uppercase tracking-wider text-[11px]">Категорія</div>
          <div class="flex flex-col gap-1">
            ${cats.map(c => `
              <button onclick="setFilter('cat','${c.id}')" class="text-left px-3 py-2 rounded-xl font-semibold transition cursor-pointer ${f.cat === c.id ? 'bg-[#111113] text-white' : 'text-[#52525B] hover:bg-black/[0.04]'}">${c.l}</button>
            `).join('')}
          </div>
        </div>

        <div class="space-y-2.5">
          <div class="flex justify-between items-center">
            <span class="font-bold text-[#111113] uppercase tracking-wider text-[11px]">Ціна до</span>
            <span class="font-extrabold text-[#111113] tabular">${f.maxPrice} ₴</span>
          </div>
          <input type="range" min="150" max="800" step="10" value="${f.maxPrice}" oninput="setFilter('maxPrice', Number(this.value))" class="w-full accent-[#111113] cursor-pointer" />
          <div class="flex flex-wrap gap-1.5">
            <button onclick="setFilter('maxPrice', 200)" class="px-2.5 py-1 rounded-full border border-black/10 bg-white hover:border-[#111113] font-semibold cursor-pointer">До 200 ₴</button>
            <button onclick="setFilter('maxPrice', 400)" class="px-2.5 py-1 rounded-full border border-black/10 bg-white hover:border-[#111113] font-semibold cursor-pointer">До 400 ₴</button>
            <button onclick="setFilter('maxPrice', 800)" class="px-2.5 py-1 rounded-full border border-black/10 bg-white hover:border-[#111113] font-semibold cursor-pointer">Усі ціни</button>
          </div>
        </div>

        <div class="space-y-2">
          <div class="font-bold text-[#111113] uppercase tracking-wider text-[11px]">Фасування / об’єм</div>
          <div class="flex flex-wrap gap-1.5">
            ${vols.map(v => `
              <button onclick="setFilter('vol','${v.id}')" class="px-2.5 py-1.5 rounded-full font-semibold transition cursor-pointer ${f.vol === v.id ? 'bg-[#111113] text-white' : 'bg-white border border-black/[0.08] text-[#52525B] hover:border-[#111113]'}">${v.l}</button>
            `).join('')}
          </div>
        </div>

        <div class="space-y-2">
          <div class="font-bold text-[#111113] uppercase tracking-wider text-[11px]">Текстура та смак</div>
          <select onchange="setFilter('consistency', this.value)" class="w-full rounded-xl bg-white border border-black/[0.09] px-3 py-2.5 text-xs font-medium">
            ${cons.map(c => `<option value="${c.id}" ${f.consistency === c.id ? 'selected' : ''}>${c.l}</option>`).join('')}
          </select>
        </div>

        <label class="flex items-center gap-2.5 cursor-pointer font-semibold text-[#111113]">
          <input type="checkbox" ${f.inStockOnly ? 'checked' : ''} onchange="setFilter('inStockOnly', this.checked)" class="accent-[#111113] w-4 h-4" />
          <span>Тільки в наявності</span>
        </label>

        <button onclick="resetFilters()" class="w-full py-2.5 rounded-xl border border-black/10 bg-white hover:bg-black/5 font-bold text-[#52525B] cursor-pointer">Скинути всі фільтри</button>
      </div>`;
    }

    function viewCatalog() {
      const list = getFilteredProducts();
      return `
      <section class="max-w-[1320px] mx-auto px-4 sm:px-6 space-y-6">
        <div class="flex flex-col md:flex-row md:items-end justify-between gap-4">
          <div>
            <div class="text-xs text-[#6E6E73] mb-1"><a href="/" class="hover:text-[#111113]">Головна</a> / <span class="text-[#111113] font-semibold">Каталог</span></div>
            <h1 class="section-title text-3xl sm:text-4xl font-extrabold text-[#111113]">Каталог продукції</h1>
          </div>
          <div class="flex flex-wrap items-center gap-2.5">
            <button onclick="openFilterDrawer()" class="lg:hidden btn-glass px-4 py-2 rounded-full text-xs font-bold cursor-pointer">Фільтри</button>
            <span id="cat-count" class="text-xs font-semibold text-[#6E6E73] tabular">Знайдено: ${list.length}</span>
            <select onchange="setFilter('sort', this.value)" class="text-xs rounded-full bg-[#F5F5F7] px-4 py-2 font-semibold text-[#111113] focus:outline-none cursor-pointer">
              <option value="popular" ${ui.filters.sort === 'popular' ? 'selected' : ''}>За популярністю</option>
              <option value="price_asc" ${ui.filters.sort === 'price_asc' ? 'selected' : ''}>Спочатку дешевші</option>
              <option value="price_desc" ${ui.filters.sort === 'price_desc' ? 'selected' : ''}>Спочатку дорожчі</option>
              <option value="rating" ${ui.filters.sort === 'rating' ? 'selected' : ''}>За відгуками</option>
            </select>
          </div>
        </div>

        <div class="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          <!-- Left Filter Sidebar (Desktop) -->
          <aside id="desktop-filter-sidebar" class="hidden lg:block lg:col-span-3 bento-surface rounded-[28px] p-5 sticky top-24">
            ${renderFilterControlsHtml()}
          </aside>

          <!-- Right Filtered Product Grid -->
          <div class="lg:col-span-9 space-y-4">
            <div id="catalog-grid" class="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-4">
              ${list.length ? list.map(productCardHtml).join('') : emptyCatalogHtml()}
            </div>
          </div>
        </div>
      </section>`;
    }

    function emptyCatalogHtml() {
      return `<div class="sm:col-span-2 xl:col-span-3 bento-surface rounded-[28px] p-12 text-center space-y-3">
        <div class="text-base font-extrabold text-[#111113]">За обраними фільтрами товарів не знайдено</div>
        <p class="text-xs text-[#6E6E73]">Спробуйте збільшити діапазон ціни або скинути фільтр фасування.</p>
        <button onclick="resetFilters()" class="btn-ink px-5 py-2.5 rounded-full text-xs font-bold cursor-pointer">Скинути фільтри</button>
      </div>`;
    }

    function attachCatalogListeners() {}

    function setFilter(key, val) {
      ui.filters[key] = val;
      if (key === 'cat' || key === 'consistency') updateFilterURL(key, val);
      renderCatalogGridOnly();
      const sb = document.getElementById('desktop-filter-sidebar');
      if (sb && key !== 'q') sb.innerHTML = renderFilterControlsHtml();
      const mf = document.getElementById('mobile-filter-body');
      if (mf && !document.getElementById('filter-drawer').classList.contains('hidden') && key !== 'q') mf.innerHTML = renderFilterControlsHtml();
    }

    function resetFilters() {
      ui.filters = defaultFilters();
      updateFilterURL('cat', 'all'); updateFilterURL('consistency', 'all');
      renderRoute();
    }

    function renderCatalogGridOnly() {
      const list = getFilteredProducts();
      const grid = document.getElementById('catalog-grid');
      const cnt = document.getElementById('cat-count');
      if (cnt) cnt.textContent = `Знайдено: ${list.length}`;
      if (grid) grid.innerHTML = list.length ? list.map(productCardHtml).join('') : emptyCatalogHtml();
    }

    // =========================================================================
    // PAGE 3: DEDICATED PRODUCT PAGE (#/product/:id)
    // =========================================================================
    function viewProduct(p) {
      const vi = ui.selVar[p.id] ?? 0;
      const v = p.variants[vi] || p.variants[0];
      const qtyAvail = getStock(p, vi);
      const imgs = p.gallery && p.gallery.length ? p.gallery : [p.img];
      const activeImg = imgs[ui.prodDetailImgIdx] || imgs[0];
      const isMainCutout = ui.prodDetailImgIdx === 0 && p.blend;
      const related = store.products.filter(x => x.ch.site && x.id !== p.id).slice(0, 4);

      let tabBody = '';
      if (ui.prodDetailTab === 'desc') {
        tabBody = `<div class="space-y-4 text-sm text-[#3F3F46] leading-relaxed">
          <p>${p.desc}</p>
          <div class="flex flex-wrap gap-2 pt-1">
            ${(p.pairings || []).map(tag => `<span class="px-3 py-1.5 rounded-full bg-white border border-black/[0.07] text-xs font-semibold text-[#111113]">${tag}</span>`).join('')}
          </div>
        </div>`;
      } else if (ui.prodDetailTab === 'comp') {
        tabBody = `<div class="space-y-3 text-sm text-[#3F3F46]">
          <div><strong class="text-[#111113]">Склад:</strong> ${p.composition}</div>
          <div><strong class="text-[#111113]">Зберігання:</strong> ${p.storage}</div>
          ${p.isBom && p.bom ? `<div class="p-4 rounded-2xl bg-white border border-black/[0.06] text-xs space-y-1.5">
            <div class="font-bold text-[#111113]">Складники набору (синхронізація складу BOM):</div>
            ${p.bom.map(c => { const rp = getP(c.refId); return `<div class="flex justify-between"><span>• ${rp?.name || c.refId}</span><span class="font-semibold text-[#047857]">В наявності: ${readableStock() ? getStock(rp,c.refV)+' шт.' : 'не підтверджено'}</span></div>`; }).join('')}
          </div>` : ''}
        </div>`;
      } else if (ui.prodDetailTab === 'delivery') {
        tabBody = `<div class="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs text-[#3F3F46]">
          <div class="p-4 rounded-2xl bg-white border border-black/[0.06] space-y-1.5">
            <div class="font-bold text-[#111113] text-sm">Доставка по Україні</div>
            <div>• <strong>Нова Пошта:</strong> відділення, поштомат, кур’єр (1–2 дні, від 70 ₴)</div>
            <div>• <strong>Укрпошта:</strong> Експрес або Стандарт (2–4 дні, від 45 ₴)</div>
            <div>• <strong>Самовивіз Одеса:</strong> 0 ₴ (просп. Кн. Володимира Великого, 137г)</div>
            <div class="text-[#047857] font-bold pt-1">Безкоштовна доставка від 1 100 ₴!</div>
          </div>
          <div class="p-4 rounded-2xl bg-white border border-black/[0.06] space-y-1.5">
            <div class="font-bold text-[#111113] text-sm">Способи оплати</div>
            <div>• <strong>Оплата карткою онлайн:</strong> Visa / Mastercard / Apple Pay</div>
            <div>• <strong>LiqPay:</strong> Приват24, QR-код або картка будь-якого банку</div>
            <div>• <strong>Післяплата:</strong> оплата при отриманні на пошті</div>
          </div>
        </div>`;
      } else {
        tabBody = `<div class="space-y-3">
          ${(p.reviews || []).map(r => `
            <div class="p-4 rounded-2xl bg-white border border-black/[0.06] space-y-1.5">
              <div class="flex justify-between items-center text-xs"><strong class="text-[#111113]">${r.author} • ${r.city}</strong><span class="text-[#8E8E93]">${r.date}</span></div>
              <div class="text-xs text-[#D97706]">★★★★★</div>
              <p class="text-xs sm:text-sm text-[#3F3F46]">${r.text}</p>
            </div>`).join('')}
        </div>`;
      }

      return `
      <section class="max-w-[1320px] mx-auto px-4 sm:px-6 space-y-12">
        <!-- Breadcrumbs -->
        <div class="text-xs text-[#6E6E73] flex flex-wrap items-center gap-1.5">
          <a href="/" class="hover:text-[#111113]">Головна</a><span>/</span>
          <a href="/catalog/" class="hover:text-[#111113]">Каталог</a><span>/</span>
          <a href="/catalog/?cat=${p.cat}" class="hover:text-[#111113]">${p.catName}</a><span>/</span>
          <span class="text-[#111113] font-semibold">${p.name}</span>
        </div>

        <!-- Product Hero 2-Col -->
        <div class="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
          <!-- Left Studio Gallery -->
          <div class="lg:col-span-6 space-y-3">
            <div class="bento-surface rounded-[36px] min-h-[380px] sm:min-h-[450px] flex items-center justify-center overflow-hidden p-6 relative">
              ${p.badge ? `<span class="absolute top-5 left-5 px-3 py-1 rounded-full bg-white text-xs font-bold shadow-sm">${p.badge}</span>` : ''}
              <img src="${MedarRoutes.asset(activeImg)}" alt="${p.name}" class="${isMainCutout ? 'h-[280px] sm:h-[340px] w-auto object-contain blend-multiply' : 'w-full h-[400px] object-cover rounded-[26px]'}" />
            </div>
            ${imgs.length > 1 ? `
              <div class="flex gap-2.5">
                ${imgs.map((im, idx) => `
                  <button onclick="ui.prodDetailImgIdx=${idx};renderRoute()" class="w-20 h-20 rounded-2xl overflow-hidden bento-surface p-1.5 flex items-center justify-center cursor-pointer ${idx === ui.prodDetailImgIdx ? 'ring-2 ring-[#111113]' : 'opacity-70 hover:opacity-100'}">
                    <img src="${MedarRoutes.asset(im)}" alt="" class="${idx === 0 && p.blend ? 'max-h-16 object-contain blend-multiply' : 'w-full h-full object-cover rounded-xl'}" />
                  </button>`).join('')}
              </div>` : ''}
          </div>

          <!-- Right Buy & Taste Info -->
          <div class="lg:col-span-6 space-y-6">
            <div class="space-y-2">
              <div class="flex flex-wrap items-center gap-2 text-xs">
                <span class="font-bold text-[#B45309] uppercase tracking-wider">${p.catName}</span>
                <span class="opacity-30">•</span>
                <span class="font-bold text-[#111113]">★ ${p.rating} (${p.reviewsCount} відгуків)</span>
                <span class="opacity-30">•</span>
                <span class="font-semibold ${qtyAvail > 0 ? 'text-[#047857]' : 'text-[#DC2626]'}">${!readableStock() ? 'Залишок не підтверджено' : qtyAvail > 0 ? `В наявності (${qtyAvail} шт.)` : 'Немає в наявності'}</span>
              </div>
              <h1 class="display-title text-3xl sm:text-4xl lg:text-[44px] font-extrabold text-[#111113]">${p.name}</h1>
              <p class="text-sm text-[#52525B]">${p.origin} • ${p.harvest} • SKU: <span class="font-mono text-xs">${p.sku}</span></p>
            </div>

            <!-- Variant / Volume Selector -->
            <div class="space-y-2.5">
              <div class="text-xs font-bold text-[#111113]">Оберіть фасування:</div>
              <div class="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
                ${p.variants.map((vr, i) => `
                  <button onclick="selectCardVariant('${p.id}', ${i})" class="choice-card rounded-2xl p-3 text-left cursor-pointer ${i === vi ? 'choice-card-active' : ''}">
                    <div class="text-xs font-bold text-[#111113]">${vr.label}</div>
                    <div class="text-base font-extrabold text-[#111113] tabular mt-0.5">${vr.price} ₴</div>
                  </button>`).join('')}
              </div>
            </div>

            <!-- Price + Qty + Buy Actions -->
            <div class="bento-surface rounded-[28px] p-5 space-y-4">
              <div class="flex flex-wrap items-center justify-between gap-3">
                <div>
                  ${v.old ? `<span class="text-sm line-through text-[#8E8E93] mr-2 tabular">${v.old} ₴</span>` : ''}
                  <span class="text-3xl font-extrabold text-[#111113] tabular">${v.price * ui.prodQty} ₴</span>
                </div>
                <div class="inline-flex items-center gap-3 bg-white rounded-full px-3 py-1.5 border border-black/[0.07]">
                  <button onclick="ui.prodQty=Math.max(1,ui.prodQty-1);renderRoute()" class="w-6 h-6 font-bold text-base cursor-pointer">−</button>
                  <span class="font-extrabold text-sm tabular w-5 text-center">${ui.prodQty}</span>
                  <button onclick="ui.prodQty=Math.min(${Math.max(1, qtyAvail)},ui.prodQty+1);renderRoute()" class="w-6 h-6 font-bold text-base cursor-pointer">+</button>
                </div>
              </div>
              <div class="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <button ${qtyAvail < ui.prodQty || cartLocked() ? 'disabled' : ''} onclick="addProductToCart('${p.id}', ${vi}, ui.prodQty)" class="btn-ink py-3.5 rounded-full text-xs sm:text-sm font-bold cursor-pointer">Додати у кошик</button>
                <button ${qtyAvail < ui.prodQty || cartLocked() ? 'disabled' : ''} onclick="buyNowProduct('${p.id}', ${vi}, ui.prodQty)" class="btn-glass py-3.5 rounded-full text-xs sm:text-sm font-bold cursor-pointer">Купити зараз →</button>
              </div>
            </div>

            <!-- Taste Profile Bars -->
            <div class="space-y-3 text-xs pt-1">
              <div class="font-bold text-[#111113] uppercase tracking-wider text-[11px]">Смаковий профіль</div>
              ${p.taste.sweet > 0 ? `<div class="space-y-1"><div class="flex justify-between text-[#6E6E73]"><span>Солодкість</span><span class="font-bold text-[#111113] tabular">${p.taste.sweet}%</span></div><div class="h-1.5 rounded-full bg-[#EFEFF2] overflow-hidden"><div class="h-full rounded-full bg-[#D97706]" style="width:${p.taste.sweet}%"></div></div></div>` : ''}
              <div class="space-y-1"><div class="flex justify-between text-[#6E6E73]"><span>Насиченість аромату</span><span class="font-bold text-[#111113] tabular">${p.taste.rich}%</span></div><div class="h-1.5 rounded-full bg-[#EFEFF2] overflow-hidden"><div class="h-full rounded-full bg-[#111113]" style="width:${p.taste.rich}%"></div></div></div>
              <div class="flex justify-between text-[#6E6E73]"><span>Текстура:</span><strong class="text-[#111113]">${p.taste.texture}</strong></div>
            </div>
          </div>
        </div>

        <!-- Product Tabs -->
        <div class="bento-surface rounded-[32px] p-6 sm:p-8 space-y-6">
          <div class="flex flex-wrap gap-2 border-b border-black/[0.06] pb-4 text-xs font-bold">
            ${[['desc','Опис і походження'],['comp','Склад і зберігання'],['delivery','Доставка і оплата'],['reviews',`Відгуки (${p.reviews?.length || 0})`]].map(([k, lbl]) => `
              <button onclick="ui.prodDetailTab='${k}';renderRoute()" class="px-4 py-2 rounded-full transition cursor-pointer ${ui.prodDetailTab === k ? 'bg-[#111113] text-white' : 'bg-white text-[#52525B] hover:text-[#111113]'}">${lbl}</button>
            `).join('')}
          </div>
          <div>${tabBody}</div>
        </div>

        <!-- Related Products -->
        <div class="space-y-5">
          <h2 class="section-title text-2xl sm:text-3xl font-extrabold text-[#111113]">Із цим часто купують</h2>
          <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            ${related.map(productCardHtml).join('')}
          </div>
        </div>
      </section>`;
    }

    // =========================================================================
    // PAGE 4: CONTACTS (#/contacts)
    // =========================================================================
    function viewContacts() {
      return `
      <section class="max-w-[1320px] mx-auto px-4 sm:px-6 space-y-10">
        <div class="space-y-2 max-w-2xl">
          <div class="text-xs text-[#6E6E73]"><a href="/" class="hover:text-[#111113]">Головна</a> / <span class="text-[#111113] font-semibold">Контакти</span></div>
          <h1 class="display-title text-4xl sm:text-5xl font-extrabold text-[#111113]">Бутік в Одесі та контакти</h1>
          <p class="text-sm sm:text-base text-[#52525B]">Заходьте на безкоштовну дегустацію меду й крем-меду щодня або пишіть нам для підбору подарункових і корпоративних боксів.</p>
        </div>

        <div class="grid grid-cols-1 lg:grid-cols-12 gap-5 items-stretch">
          <!-- Left Boutique Card + Map Info -->
          <div class="lg:col-span-7 space-y-5">
            <div class="relative rounded-[36px] overflow-hidden min-h-[380px] flex flex-col justify-end p-5 sm:p-7 shadow-[0_24px_48px_-28px_rgba(17,17,19,0.2)]">
              <img src="/assets/hero_tabletop.webp" alt="Магазин Медар в Одесі" class="absolute inset-0 w-full h-full object-cover object-center" />
              <div class="absolute inset-0" style="background:linear-gradient(0deg, rgba(17,17,19,0.45) 0%, rgba(17,17,19,0) 50%);"></div>
              <div class="liquid-glass-card relative z-10 rounded-[26px] p-5 sm:p-6 space-y-3">
                <div class="flex flex-wrap items-center justify-between gap-2">
                  <span class="text-xs font-bold uppercase tracking-wider text-[#B45309]">Фізичний магазин • Пересипський р-н</span>
                  <span class="text-xs font-bold px-2.5 py-1 rounded-full bg-white shadow-sm">★ 5.0 Google Maps</span>
                </div>
                <div class="text-lg sm:text-xl font-extrabold text-[#111113]">м. Одеса, просп. Князя Володимира Великого, 137г</div>
                <div class="text-xs text-[#52525B]">Колишній просп. Добровольського (селище Котовського). Щодня 09:00 – 18:00 без вихідних.</div>
                <div class="flex flex-wrap gap-2 pt-1">
                  <button onclick="copyOdesaAddress()" class="btn-ink px-4 py-2 rounded-full text-xs font-semibold cursor-pointer">Скопіювати адресу</button>
                  <a href="https://maps.google.com/?q=Одеса,+проспект+Князя+Володимира+Великого+137г" target="_blank" rel="noopener" class="btn-glass px-4 py-2 rounded-full text-xs font-semibold">Відкрити на Google Картах ↗</a>
                </div>
              </div>
            </div>

            <div class="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <div class="bento-surface rounded-[24px] p-5 space-y-1.5">
                <div class="text-xs font-bold text-[#6E6E73]">Телефони</div>
                <a href="tel:+380996235283" class="block text-sm font-extrabold text-[#111113] hover:text-[#B45309]">+380 (99) 623-52-83</a>
                <a href="tel:+380974292929" class="block text-sm font-extrabold text-[#111113] hover:text-[#B45309]">+380 (97) 429-29-29</a>
              </div>
              <div class="bento-surface rounded-[24px] p-5 space-y-1.5">
                <div class="text-xs font-bold text-[#6E6E73]">Графік роботи</div>
                <div class="text-sm font-extrabold text-[#111113]">Пн–Нд: 09:00 – 18:00</div>
                <div class="text-xs text-[#6E6E73]">Відправка день у день до 16:00</div>
              </div>
              <div class="bento-surface rounded-[24px] p-5 space-y-1.5">
                <div class="text-xs font-bold text-[#6E6E73]">Доставка та оплата</div>
                <div class="text-sm font-extrabold text-[#111113]">Нова Пошта • Укрпошта</div>
                <div class="text-xs text-[#6E6E73]">Картка • LiqPay • Післяплата</div>
              </div>
            </div>
          </div>

          <!-- Right Contact Form -->
          <div class="lg:col-span-5 bento-surface rounded-[36px] p-6 sm:p-8 flex flex-col justify-between space-y-6">
            <div class="space-y-2">
              <span class="text-xs font-bold uppercase tracking-wider text-[#B45309]">Зворотний зв’язок</span>
              <h2 class="section-title text-2xl sm:text-3xl font-extrabold text-[#111113]">Напишіть нам</h2>
              <p class="text-xs sm:text-sm text-[#52525B]">Допоможемо підібрати мед, корпоративні бокси або відповімо щодо статусу доставки протягом 15 хвилин.</p>
            </div>

            <form onsubmit="submitContactForm(event)" class="space-y-3.5 text-xs">
              <div>
                <label class="block font-bold text-[#111113] mb-1">Ваше ім’я</label>
                <input id="cf-name" required type="text" placeholder="Олена" class="w-full rounded-2xl bg-white border border-black/[0.08] px-4 py-3 text-sm focus:outline-none focus:border-[#111113]" />
              </div>
              <div>
                <label class="block font-bold text-[#111113] mb-1">Телефон або Telegram</label>
                <input id="cf-phone" required type="text" placeholder="+380 67 ..." class="w-full rounded-2xl bg-white border border-black/[0.08] px-4 py-3 text-sm focus:outline-none focus:border-[#111113]" />
              </div>
              <div>
                <label class="block font-bold text-[#111113] mb-1">Тема звернення</label>
                <select id="cf-topic" class="w-full rounded-2xl bg-white border border-black/[0.08] px-4 py-3 text-sm focus:outline-none focus:border-[#111113]">
                  <option>Допомога з вибором меду</option>
                  <option>Подарункові та корпоративні бокси</option>
                  <option>Питання щодо доставки (НП / Укрпошта)</option>
                  <option>Пропозиція для партнерів-пасічників</option>
                </select>
              </div>
              <div>
                <label class="block font-bold text-[#111113] mb-1">Повідомлення</label>
                <textarea id="cf-msg" rows="3" required placeholder="Напишіть ваше питання..." class="w-full rounded-2xl bg-white border border-black/[0.08] px-4 py-3 text-sm focus:outline-none focus:border-[#111113]"></textarea>
              </div>
              <button type="submit" class="btn-ink w-full py-3.5 rounded-full text-sm font-bold cursor-pointer">Надіслати повідомлення</button>
            </form>
          </div>
        </div>
      </section>`;
    }

    function copyOdesaAddress() {
      const addr = 'м. Одеса, просп. Князя Володимира Великого, 137г';
      if (navigator.clipboard) navigator.clipboard.writeText(addr).catch(() => {});
      toast('Адресу скопійовано!', 'ok');
    }

    function submitContactForm(e) {
      e.preventDefault();
      e.target.reset();
      toast('Тестовий перегляд: повідомлення не надіслано й не збережено.', 'ok');
    }

    // =========================================================================
    // PAGE 5: FULL CART PAGE (#/cart)
    // =========================================================================
    function viewCart() {
      if (!store.cart.length) {
        return `<section class="max-w-[800px] mx-auto px-4 sm:px-6 py-16 text-center space-y-5">
          <div class="bento-surface rounded-[36px] p-12 space-y-4">
            <h1 class="section-title text-3xl font-extrabold text-[#111113]">Ваш кошик порожній</h1>
            <p class="text-sm text-[#52525B]">Оберіть улюблений сорт меду, крем-мед або зберіть власний подарунковий бокс зі знижкою −10%.</p>
            <div class="flex flex-wrap justify-center gap-3 pt-2">
              <a href="/catalog/" class="btn-ink px-6 py-3.5 rounded-full text-xs sm:text-sm font-bold">Перейти в каталог</a>
              <a href="/" class="btn-glass px-6 py-3.5 rounded-full text-xs sm:text-sm font-bold">На головну</a>
            </div>
          </div>
        </section>`;
      }

      const { subtotal, discount, afterDiscount } = cartTotals();
      const rem = Math.max(0, FREE_SHIPPING - afterDiscount);
      const pct = Math.min(100, Math.round(afterDiscount / FREE_SHIPPING * 100));
      const crossSells = ['wax-candle', 'cream-seabuck', 'api-extract'].map(getP).filter(Boolean);

      return `
      <section class="max-w-[1320px] mx-auto px-4 sm:px-6 space-y-8">
        <div>
          <div class="text-xs text-[#6E6E73] mb-1"><a href="/" class="hover:text-[#111113]">Головна</a> / <span class="text-[#111113] font-semibold">Кошик</span></div>
          <h1 class="display-title text-3xl sm:text-4xl font-extrabold text-[#111113]">Ваш кошик</h1>
        </div>

        <div class="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          <!-- Left Cart Items -->
          <div class="lg:col-span-8 space-y-4">
            <!-- Free Shipping Progress -->
            <div class="bento-surface rounded-[24px] p-5 space-y-2.5">
              <div class="flex justify-between text-xs sm:text-sm font-bold">
                <span>${rem > 0 ? `Додайте ще на ${rem} ₴ для безкоштовної доставки НП / Укрпоштою` : '✓ Ви отримали безкоштовну доставку по Україні!'}</span>
                <span class="tabular">${pct}%</span>
              </div>
              <div class="h-2 rounded-full bg-black/10 overflow-hidden">
                <div class="h-full rounded-full transition-all" style="width:${pct}%;background:${rem === 0 ? '#047857' : '#D97706'};"></div>
              </div>
            </div>

            ${cartLocked() ? '<p class="text-sm text-[#52525B]" role="status">Кошик не змінюється, доки не перевірено попередній запит. <a href="/checkout/" class="underline">Перевірити замовлення</a>.</p>' : ''}
            <!-- Items -->
            <div class="space-y-3">
              ${store.cart.map((it, i) => {
                const p = it.type === 'prod' ? getP(it.prodId) : null;
                const title = p ? p.name : it.title;
                const sub = p ? `${p.variants[it.vIdx].label} • ${p.catName}` : it.sub;
                const unitPrice = p ? p.variants[it.vIdx].price : it.price;
                const img = p ? p.img : '/assets/prod_giftbox.webp';
                const href = p ? `/product/${p.id}/` : '/catalog/?cat=gifts';
                return `
                <div class="bento-surface rounded-[26px] p-4 sm:p-5 flex items-center gap-4">
                  <a href="${href}" class="w-20 h-20 rounded-2xl bg-white flex items-center justify-center p-2 shrink-0 overflow-hidden">
                    <img src="${MedarRoutes.asset(img)}" alt="${title}" class="max-h-16 w-auto object-contain" />
                  </a>
                  <div class="min-w-0 flex-1 space-y-1">
                    <a href="${href}" class="block text-sm sm:text-base font-extrabold text-[#111113] hover:text-[#B45309] truncate">${title}</a>
                    <div class="text-xs text-[#6E6E73] truncate">${sub}</div>
                    <div class="text-xs font-bold text-[#111113] tabular">${unitPrice} ₴ / шт.</div>
                  </div>
                  <div class="flex flex-col sm:flex-row items-end sm:items-center gap-3 shrink-0">
                    <div class="inline-flex items-center gap-2 bg-white rounded-full px-2.5 py-1 border border-black/[0.08]">
                      <button ${cartLocked() ? 'disabled' : ''} onclick="changeCartQty(${i},-1)" class="w-6 h-6 font-bold cursor-pointer">−</button>
                      <span class="w-5 text-center font-extrabold text-xs tabular">${it.qty}</span>
                      <button ${cartLocked() || !readableStock() ? 'disabled' : ''} onclick="changeCartQty(${i},1)" class="w-6 h-6 font-bold cursor-pointer">+</button>
                    </div>
                    <div class="text-base font-extrabold tabular w-20 text-right">${unitPrice * it.qty} ₴</div>
                    <button ${cartLocked() ? 'disabled' : ''} onclick="removeCartItem(${i})" class="text-xs text-[#8E8E93] hover:text-[#DC2626] cursor-pointer" title="Видалити">✕</button>
                  </div>
                </div>`;
              }).join('')}
            </div>

            <!-- Impulse Cross-Sell to reach Free Shipping -->
            <div class="pt-4 space-y-3">
              <div class="text-xs font-bold uppercase tracking-wider text-[#6E6E73]">Додати до замовлення</div>
              <div class="grid grid-cols-1 sm:grid-cols-3 gap-3">
                ${crossSells.map(cp => `
                  <div class="bento-surface rounded-2xl p-3.5 flex items-center gap-3">
                    <img src="${MedarRoutes.asset(cp.img)}" alt="" class="w-12 h-12 rounded-xl bg-white object-contain p-1 shrink-0" />
                    <div class="min-w-0 flex-1">
                      <div class="text-xs font-bold text-[#111113] truncate">${cp.name}</div>
                      <div class="text-xs font-extrabold tabular text-[#B45309]">${cp.variants[0].price} ₴</div>
                    </div>
                    <button ${cartLocked() || getStock(cp,0) === 0 ? 'disabled' : ''} onclick="addProductToCart('${cp.id}',0);renderRoute()" class="btn-ink w-8 h-8 rounded-full text-sm font-bold shrink-0 cursor-pointer">+</button>
                  </div>`).join('')}
              </div>
            </div>
          </div>

          <!-- Right Summary Card -->
          <aside class="lg:col-span-4 bento-surface rounded-[32px] p-6 space-y-5 sticky top-24">
            <h2 class="text-lg font-extrabold text-[#111113]">Підсумок замовлення</h2>

            <!-- Promo Code -->
            <div class="flex gap-2">
              <input id="promo-inp" value="${escapeHtml(ui.promoCode)}" type="text" placeholder="Промокод (напр. MEDAR10)"
                class="flex-1 rounded-xl bg-white border border-black/[0.09] px-3.5 py-2.5 text-xs focus:outline-none focus:border-[#111113]" />
              <button onclick="applyPromo()" class="btn-glass px-4 py-2.5 rounded-xl text-xs font-bold cursor-pointer">OK</button>
            </div>
            ${ui.promoApplied ? `<div class="text-xs font-semibold text-[#047857]">✓ Промокод MEDAR10 застосовано (−10%)</div>` : ''}

            <div class="space-y-2.5 pt-2 border-t border-black/[0.06] text-sm">
              <div class="flex justify-between text-[#52525B]"><span>Товари</span><span class="font-bold text-[#111113] tabular">${subtotal} ₴</span></div>
              ${discount > 0 ? `<div class="flex justify-between text-[#047857]"><span>Знижка −10%</span><span class="font-bold tabular">−${discount} ₴</span></div>` : ''}
              <div class="flex justify-between text-[#52525B]"><span>Доставка</span><span class="font-semibold text-[#111113]">${rem === 0 ? 'Безкоштовно' : 'За тарифами НП / УП'}</span></div>
              <div class="flex justify-between text-xl font-extrabold text-[#111113] pt-3 border-t border-black/[0.06] tabular">
                <span>До сплати</span><span>${afterDiscount} ₴</span>
              </div>
            </div>

            <a href="/checkout/" class="btn-ink block text-center w-full py-4 rounded-full text-sm font-bold">Перейти до оформлення →</a>
            <div class="text-[11px] text-[#6E6E73] text-center">Тестові сценарії доставки й оплати. Реальних операцій немає.</div>
          </aside>
        </div>
      </section>`;
    }

    function changeCartQty(i, d) {
      const it = store.cart[i];
      if (!it || cartLocked() || (d > 0 && !readableStock())) return;
      if (it.qty + d <= 0) store.cart.splice(i, 1);
      else {
        if (it.type === 'prod') {
          const avail = getStock(getP(it.prodId), it.vIdx);
          if (it.qty + d > avail) { toast(`На складі лише ${avail} шт.`, 'warn'); return; }
        }
        it.qty += d;
      }
      persist();
      renderRoute();
    }
    function removeCartItem(i) { if (cartLocked()) return; store.cart.splice(i, 1); persist(); renderRoute(); }
    function applyPromo() {
      const code = (document.getElementById('promo-inp')?.value || '').trim().toUpperCase();
      ui.promoCode = code.slice(0, 32);
      if (code === 'MEDAR10') { ui.promoApplied = true; toast('Промокод MEDAR10 активовано (−10%)!', 'ok'); }
      else { ui.promoApplied = false; toast('Спробуйте промокод MEDAR10 для знижки −10%', 'warn'); }
      renderRoute();
    }

    // =========================================================================
    // PAGE 6: CHECKOUT (NOVA POSHTA + UKRPOSHTA + CARD / LIQPAY / COD)
    // =========================================================================
    const carriers = [
      ['novaposhta','Нова Пошта','Демонстраційне відділення'],
      ['ukrposhta','Укрпошта','Демонстраційне відділення'],
      ['pickup','Самовивіз','Демонстраційна видача в Одесі']
    ];
    const payments = [
      ['card','Картка','Реквізити не потрібні'],
      ['liqpay','LiqPay','Перехід до банку вимкнено'],
      ['cod','Післяплата','Жодного реального платежу']
    ];
    function getDeliveryFee(afterDiscount) {
      if (ui.checkout.carrier === 'pickup' || afterDiscount >= FREE_SHIPPING) return 0;
      return ui.checkout.carrier === 'novaposhta' ? 70 : 45;
    }
    function demoChoices(choices, kind) {
      return choices.map(([key,label,detail]) => `<button type="button" onclick="${kind === 'carrier' ? 'setCarrier' : 'setPayment'}('${key}')" aria-pressed="${ui.checkout[kind] === key}" class="choice-card rounded-2xl p-4 text-left cursor-pointer ${ui.checkout[kind] === key ? 'choice-card-active' : ''}">
        <strong class="text-sm font-extrabold">${label}</strong>
        <span class="block mt-1 text-xs text-[#52525B]">${detail}</span>
      </button>`).join('');
    }

    function viewCheckout() {
      if (!store.cart.length) return `<section class="max-w-[760px] mx-auto px-4 sm:px-6 py-16 text-center">
        <div class="bento-surface rounded-[36px] p-12 space-y-4">
          <h1 class="section-title text-3xl font-extrabold">Кошик порожній</h1>
          <p class="text-sm text-[#52525B]">Додайте тестовий товар перед оформленням.</p>
          <a href="/catalog/" class="btn-ink inline-block px-6 py-3.5 rounded-full text-sm font-bold">До каталогу</a>
        </div>
      </section>`;

      const {subtotal,discount,afterDiscount} = cartTotals();
      const deliveryFee = getDeliveryFee(afterDiscount);
      const feedback = submitting ? 'Перевіряємо залишки та результат…'
        : checkoutError || (store.pending ? 'Результат попереднього запиту не підтверджено. Повторіть перевірку з тим самим кошиком.'
        : !readableStock() ? 'Підтвердьте доступ до тестового складу перед оформленням.' : '');
      const submitLabel = submitting ? 'Перевіряємо…' : store.pending
        ? 'Повторити перевірку замовлення' : 'Підтвердити демо-замовлення';
      return `<section class="max-w-[1320px] mx-auto px-4 sm:px-6 space-y-6">
        <div class="flex flex-wrap items-center justify-between gap-2">
          <div>
            <div class="text-xs text-[#6E6E73] mb-1"><a href="/" class="hover:text-[#111113]">Головна</a> / <a href="/cart/" class="hover:text-[#111113]">Кошик</a> / <span class="text-[#111113] font-semibold">Оформлення</span></div>
            <h1 class="display-title text-3xl sm:text-4xl font-extrabold text-[#111113]">Оформлення замовлення</h1>
          </div>
          <a href="/cart/" class="text-xs font-bold text-[#52525B] hover:text-[#111113]">← Повернутись у кошик</a>
        </div>

        <form onsubmit="submitCheckout(event)" class="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          <div class="lg:col-span-7 space-y-5">
            <section class="bento-surface rounded-[32px] p-6 sm:p-7 space-y-3">
              <h2 class="text-lg font-extrabold text-[#111113]">1 · Тестовий отримувач</h2>
              <p class="text-sm text-[#52525B]">Контактні, адресні та платіжні дані не збираються.</p>
            </section>
            <section class="bento-surface rounded-[32px] p-6 sm:p-7 space-y-3">
              <h2 class="text-lg font-extrabold text-[#111113]">2 · Доставка (демо)</h2>
              <div class="grid grid-cols-1 sm:grid-cols-3 gap-2.5" aria-label="Демо-доставка" role="group">${demoChoices(carriers,'carrier')}</div>
            </section>
            <section class="bento-surface rounded-[32px] p-6 sm:p-7 space-y-3">
              <h2 class="text-lg font-extrabold text-[#111113]">3 · Варіант оплати (демо)</h2>
              <div class="grid gap-2.5" aria-label="Демо-оплата" role="group">${demoChoices(payments,'payment')}</div>
            </section>
          </div>
          <aside class="lg:col-span-5 bento-surface rounded-[32px] p-6 sm:p-7 space-y-5 sticky top-24">
            <h2 class="text-lg font-extrabold text-[#111113]">Ваше демо-замовлення</h2>
            <div class="space-y-3 max-h-[260px] overflow-y-auto pr-1">
              ${store.cart.map(it => {
                const p = it.type === 'prod' ? getP(it.prodId) : null;
                const title = p ? p.name : it.title;
                const sub = p ? p.variants[it.vIdx].label : it.sub;
                const price = (p ? p.variants[it.vIdx].price : it.price) * it.qty;
                return `<div class="flex items-center gap-3 text-xs">
                  <img src="${MedarRoutes.asset(p?.img)}" alt="" class="w-12 h-12 rounded-xl bg-white object-contain p-1 shrink-0" />
                  <div class="min-w-0 flex-1"><div class="font-bold text-[#111113] truncate">${title}</div><div class="text-[#6E6E73] truncate">${sub} × ${it.qty}</div></div>
                  <div class="font-extrabold tabular shrink-0">${price} ₴</div>
                </div>`;
              }).join('')}
            </div>
            <div class="space-y-2 pt-4 border-t border-black/[0.07] text-xs sm:text-sm">
              <div class="flex justify-between text-[#52525B]"><span>Товари</span><span class="font-bold tabular">${subtotal} ₴</span></div>
              ${discount ? `<div class="flex justify-between text-[#047857]"><span>Тестова знижка</span><span class="font-bold tabular">−${discount} ₴</span></div>` : ''}
              <div class="flex justify-between text-[#52525B]"><span>Умовна доставка</span><span class="font-bold tabular">${deliveryFee ? deliveryFee+' ₴' : '0 ₴'}</span></div>
              <div class="flex justify-between text-xl font-extrabold pt-3 border-t border-black/[0.07] tabular"><span>Тестова сума</span><span>${afterDiscount + deliveryFee} ₴</span></div>
            </div>
            ${feedback ? `<p role="${checkoutError ? 'alert' : 'status'}" class="text-sm text-[#52525B]">${escapeHtml(feedback)}</p>` : ''}
            <button id="demo-checkout-submit" type="submit" ${submitting || (!store.pending && !readableStock()) ? 'disabled' : ''} class="btn-ink w-full py-4 rounded-full text-sm font-bold cursor-pointer">${submitLabel}</button>
            <p class="text-xs text-[#52525B] text-center">Зміниться лише тестовий залишок. Оплати, доставки й фіскального чека немає.</p>
          </aside>
        </form>
      </section>`;
    }
    function setCarrier(carrier) {if (carriers.some(item=>item[0]===carrier)) ui.checkout.carrier=carrier; renderRoute();}
    function setPayment(payment) {if (payments.some(item=>item[0]===payment)) ui.checkout.payment=payment; renderRoute();}

    async function submitCheckout(event) {
      event.preventDefault();
      if (!store.cart.length || submitting || (!store.pending && !readableStock())) return;
      checkoutError = '';
      if (!store.pending) {
        const items = stockApi.itemsFromCart(store.cart);
        if (!stockApi.validItems(items) || !globalThis.crypto?.randomUUID) {
          checkoutError = 'Не вдалося підготувати запит. Перевірте тестовий кошик та відкрийте локальний сайт.';
          renderRoute();
          return;
        }
        store.pending = {requestId:crypto.randomUUID(),items};
        if (!persist()) {
          store.pending = null;
          checkoutError = 'Не вдалося зберегти стан вкладки для безпечного повтору. Демо-замовлення не надіслано.';
          renderRoute();
          return;
        }
      }
      const attempt = store.pending;
      submitting = true;
      stockVersion += 1; // Late pre-commit GET cannot overwrite a POST snapshot.
      renderRoute();
      let receipt = null;
      try {
        const {status,body} = await stockApi.api('/api/demo/orders',attempt);
        if ((status === 201 || status === 200) && typeof body?.orderId === 'string'
          && stockApi.ORDER_ID.test(body.orderId) && acceptStock(body.stock)) {
          receipt = {id:body.orderId,items:attempt.items};
          store.cart = [];
          store.pending = null;
          ui.promoApplied = false;
          persist();
          changes?.postMessage('stock-changed');
        } else if (status === 409 && ['OUT_OF_STOCK','IDEMPOTENCY_CONFLICT'].includes(body?.error)) {
          if (!acceptStock(body.stock)) stockState = 'unavailable';
          store.pending = null;
          persist();
          checkoutError = body.error === 'OUT_OF_STOCK'
            ? 'Залишків не вистачає. Кошик збережено. Зменште кількість або виберіть інше фасування.'
            : 'Ідентифікатор запиту вже використано. Цей запит не змінив склад; кошик збережено.';
        } else if (status === 400 && body?.error === 'INVALID_REQUEST') {
          store.pending = null;
          persist();
          checkoutError = 'Сервер не прийняв позиції. Кошик збережено. Перевірте кількість товарів.';
        } else throw new Error('Uncertain response');
      } catch {
        // The server might have committed. Do not clear or mutate the cart,
        // report success or create another request id.
        checkoutError = 'Не вдалося підтвердити результат. Кошик збережено. Повторіть перевірку з тим самим запитом.';
      } finally {
        submitting = false;
      }
      paintStock();
      if (receipt) goTo('/order-success/', {medarReceipt:receipt});
      else renderRoute();
    }

    function emptyOrderView() {
      return `<section class="max-w-[720px] mx-auto px-4 sm:px-6 py-10 space-y-4">
        <h1 class="section-title text-3xl sm:text-4xl font-extrabold">Тестового замовлення немає</h1>
        <p class="text-sm text-[#52525B]">Підсумок доступний після підтвердженої зміни тестового складу в цій вкладці.</p>
        <a href="/catalog/" class="btn-ink inline-block px-5 py-3 rounded-full text-sm font-bold">До каталогу</a>
      </section>`;
    }

    function viewOrderSuccess() {
      const result = history.state?.medarReceipt;
      if (!result || typeof result.id !== 'string' || !stockApi.ORDER_ID.test(result.id) || !stockApi.validItems(result.items)) return emptyOrderView();
      return `<section class="max-w-[720px] mx-auto px-4 sm:px-6 py-10">
        <div class="bento-surface rounded-[36px] p-8 sm:p-10 text-center space-y-6">
          <div class="w-16 h-16 rounded-full bg-[#ECFDF5] text-[#047857] mx-auto flex items-center justify-center text-2xl font-extrabold" aria-hidden="true">✓</div>
          <div class="space-y-2">
            <h1 class="section-title text-3xl sm:text-4xl font-extrabold text-[#111113]">Тестове замовлення підтверджено</h1>
            <p class="text-sm text-[#52525B]">Сервер змінив лише демонстраційний залишок. Оплати, доставки й фіскального чека немає.</p>
          </div>
          <div class="bg-white rounded-[24px] p-5 text-left text-xs space-y-2.5 border border-black/[0.06]">
            <p class="break-all"><strong>Номер симуляції:</strong> ${result.id}</p>
            <ul class="space-y-2">${result.items.map(({productId,variantIndex,quantity}) => {
              const product = getP(productId);
              return `<li>${product.name} · ${product.variants[variantIndex].label} × ${quantity}</li>`;
            }).join('')}</ul>
          </div>
          <div class="flex flex-wrap justify-center gap-3 pt-2">
            <a href="/" class="btn-ink px-6 py-3.5 rounded-full text-xs sm:text-sm font-bold">На головну</a>
            <a href="/catalog/" class="btn-glass px-6 py-3.5 rounded-full text-xs sm:text-sm font-bold">До каталогу</a>
          </div>
        </div>
      </section>`;
    }


    if (frontend) {
      syncURL();
      initStock();
    }
