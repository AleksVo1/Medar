'use strict';
(() => {
  const byId = id => document.getElementById(id);
  const controls = [...byId('apanel-pay').querySelectorAll('.menu button')];
  const switches = [...byId('carrier-options').querySelectorAll('input')];
  const form = byId('delivery-form');
  const save = byId('delivery-save');
  const reload = byId('delivery-reload');
  const notice = byId('delivery-status');
  let active = 'settings-payment', open = false;
  let saved = null, busy = false, stale = false;
  const owner = () => serverRole === 'owner' && adminUi.role === 'owner';
  function badge(el, label, kind = '') {
    el.textContent = label;
    el.dataset.kind = kind;
  }
  async function call(url, options = {}) {
    const abort = new AbortController();
    const timer = setTimeout(() => abort.abort(), 18500);
    try {
      const res = await fetch(url, {...options, cache:'no-store', redirect:'error', signal:abort.signal});
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        throw Object.assign(Error('status'), {status:res.status, code:body?.error});
      }
      return await res.json();
    } finally { clearTimeout(timer); }
  }
  const payForm = byId('payment-form');
  const payCheck = byId('payment-check');
  const paySave = byId('payment-save');
  const payStatus = byId('payment-status');
  const payNotice = byId('payment-notice');
  const payOptions = byId('payment-options');
  const readinessNode = byId('payment-readiness');
  const missingList = byId('payment-missing');
  const paymentUrl = '/api/medar-settings?section=payment';
  const missingLabels = {
    supabase:'Перевірте SUPABASE_URL і MEDAR_DB_SECRET_KEY у Vercel.',
    checkout_mode:'Для тесту MEDAR_CHECKOUT_MODE має бути sandbox.',
    checkout_origin:'Перевірте адресу магазину в MEDAR_CHECKOUT_ORIGIN і MEDAR_ORIGINS.',
    test_key:'Приберіть некоректне перевизначення тестового ключа у Vercel.',
    schema:'Застосуйте міграції платіжного модуля в Supabase.',
    catalog:'Перевірте тестовий каталог і наявність дозволеного способу доставки.'
  };
  let payment = null, paymentBusy = false, paymentStale = false;
  const payChoice = () => payForm.elements.mode.value;
  const payDirty = () => payment && payChoice() && payChoice() !== payment.mode;
  const sandboxReady = () => payment?.readiness.sandbox === 'ready';
  const payText = (value, error = false) => {
    payNotice.textContent = value;
    payNotice.toggleAttribute('data-error',error);
  };
  function syncPayment() {
    payOptions.disabled = paymentBusy || !payment || paymentStale;
    payForm.querySelector('[value="sandbox"]').disabled = !sandboxReady() && payment?.mode !== 'sandbox';
    paySave.disabled = paymentBusy || paymentStale || !payDirty() ||
      (payChoice() === 'sandbox' && !sandboxReady());
    payCheck.disabled = paymentBusy;
    payForm.setAttribute('aria-busy',String(paymentBusy));
  }
  function renderReadiness(data) {
    const kind = {ready:['Готово до тесту','ok'],not_configured:['Потребує налаштування','test'],
      unavailable:['Не вдалося перевірити','']};
    badge(readinessNode,...kind[data.sandbox]);
    const missing = data.missing.filter(k => Object.hasOwn(missingLabels,k));
    missingList.replaceChildren(...missing.map(k => {
      const item = document.createElement('li');
      item.textContent = missingLabels[k];
      return item;
    }));
    missingList.hidden = !missing.length;
  }
  async function updatePayment(write = false) {
    if (!owner() || paymentBusy || (write && (!payDirty() || paySave.disabled))) return;
    const options = write ? {
      method:'PATCH', headers:{'Content-Type':'application/json'},
      body:JSON.stringify({mode:payChoice(),revision:payment.revision})
    } : {};
    paymentBusy = true;
    syncPayment();
    payText(write ? 'Збереження…' : 'Оновлення…');
    try {
      const data = await call(paymentUrl,options);
      if (!['off','sandbox'].includes(data.mode) || !Number.isInteger(data.revision) || data.revision < 1 ||
          !['ready','not_configured','unavailable'].includes(data.readiness?.sandbox) ||
          !Array.isArray(data.readiness.missing) || data.readiness.live !== 'disabled') throw Error('invalid response');
      payment = data;
      paymentStale = false;
      payForm.elements.mode.value = data.mode;
      badge(payStatus,data.mode === 'off' ? 'Вимкнено' :
        data.readiness.sandbox === 'ready' ? 'Тестовий режим' : 'Тест недоступний', data.mode === 'sandbox' ? 'test' : '');
      renderReadiness(data.readiness);
      payText(write ? 'Збережено' : '');
    } catch (e) {
      paymentStale = true;
      if (e.status === 409) {
        payText(e.code === 'not_ready' ? 'Тест недоступний. Оновіть дані.' :
          'Налаштування змінилися. Оновіть дані.',true);
      } else if (e.status === 403) payText('Увійдіть як власник.',true);
      else payText(write ? 'Не вдалося підтвердити збереження. Оновіть дані.' :
        'Налаштування недоступні. Перевірте міграцію 010.',true);
      badge(payStatus,'Статус недоступний');
      renderReadiness({sandbox:'unavailable',missing:[]});
    } finally {
      paymentBusy = false;
      syncPayment();
    }
  }
  payCheck.addEventListener('click',() => {
    if (!payDirty() || paymentStale || confirm('Скасувати незбережені зміни?')) updatePayment();
  });
  payForm.addEventListener('change',() => {payText(''); syncPayment();});
  payForm.addEventListener('submit',e => {e.preventDefault(); updatePayment(true);});
  function message(value, error = false) {
    notice.textContent = value;
    notice.toggleAttribute('data-error', error);
  }
  const dirty = () => saved && switches.some(el => el.checked !== saved.delivery[el.name]);
  const enabled = () => switches.some(el => el.checked);
  function syncForm() {
    byId('carrier-options').disabled = busy || !saved || stale;
    save.disabled = busy || stale || !dirty() || !enabled();
    reload.disabled = busy;
  }
  async function updateDelivery(write = false) {
    if (!owner() || busy || (write && (!dirty() || !enabled() || stale))) return;
    const options = write ? {
      method:'PATCH', headers:{'Content-Type':'application/json'},
      body:JSON.stringify({revision:saved.revision, delivery:Object.fromEntries(switches.map(el => [el.name,el.checked]))})
    } : {};
    busy = true;
    syncForm();
    message(write ? 'Збереження…' : 'Оновлення…');
    try {
      const data = await call('/api/medar-settings',options);
      if (!Number.isInteger(data.revision) || data.revision < 1 ||
          !switches.every(el => typeof data.delivery?.[el.name] === 'boolean') ||
          !switches.some(el => data.delivery[el.name])) throw Error('config');
      saved = data;
      stale = false;
      switches.forEach(el => {el.checked = saved.delivery[el.name];});
      message(write ? 'Збережено' : '');
    } catch (e) {
      if (e.status === 409) {
        stale = true;
        message('Налаштування змінилися. Оновіть дані.', true);
      } else if (e.status === 403) {
        stale = true;
        message('Увійдіть як власник.', true);
      } else {
        if (!write) stale = true;
        message(write ? 'Не вдалося зберегти. Оновіть дані.' : 'Налаштування недоступні.', true);
      }
    } finally {
      busy = false;
      syncForm();
    }
  }
  form.addEventListener('change', () => {
    message(enabled() ? '' : 'Залиште хоча б один спосіб доставки.', !enabled());
    syncForm();
  });
  form.addEventListener('submit', e => {e.preventDefault(); updateDelivery(true);});
  reload.addEventListener('click', () => {
    if (!dirty() || stale || confirm('Скасувати незбережені зміни?')) updateDelivery();
  });
  byId('directory-check').addEventListener('click',async e => {
    if (!owner()) return;
    const check = e.currentTarget;
    check.disabled = true;
    try {
      await Promise.all([['directory-np',MedarDeliveryAPI.searchNpCities],['directory-up',MedarDeliveryAPI.searchUpCities]]
        .map(async ([key, search]) => {
          const node = byId(key);
          badge(node,'Перевірка…');
          try {
            const result = await search('Одеса',true);
            if (!result.items.length) badge(node,'Статус недоступний');
            else if (result.source === 'live-api') badge(node,'API','ok');
            else badge(node,'Локальний довідник','test');
          } catch {badge(node,'Статус недоступний');}
        }));
    } finally {check.disabled = false;}
  });
  function renderFeed() {
    if (!owner()) return;
    const google = adminUi.feed === 'google';
    byId('fbtn-g').setAttribute('aria-pressed', String(google));
    byId('fbtn-p').setAttribute('aria-pressed', String(!google));
    const download = byId('feed-download');
    download.textContent = google ? 'Завантажити XML' : 'Завантажити YML';
    download.disabled = true;
    byId('feed-xml').textContent = '';
    try {
      const result = MedarFeeds.create({channel:adminUi.feed, products:store.products, stock:getStock,
        origin:'https://medarstore.vercel.app/', categories:MedarStore.CATEGORIES});
      byId('feed-note').textContent = 'Локальний каталог · Позицій: ' + result.count +
        (result.skipped ? ' · Пропущено: ' + result.skipped : '');
      byId('feed-xml').textContent = result.text;
      download.disabled = !result.count;
    } catch {byId('feed-note').textContent = 'Фід недоступний';}
  }
  byId('fbtn-g').addEventListener('click', () => {adminUi.feed = 'google'; renderFeed();});
  byId('fbtn-p').addEventListener('click', () => {adminUi.feed = 'prom'; renderFeed();});
  byId('feed-download').addEventListener('click', () => {
    if (!owner() || byId('feed-download').disabled) return;
    const url = URL.createObjectURL(new Blob([byId('feed-xml').textContent], {type:'application/xml;charset=utf-8'}));
    const link = document.createElement('a');
    link.href = url;
    link.download = adminUi.feed === 'google' ? 'medar-google.xml' : 'medar-prom.yml';
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url),30000);
  });
  function activate(id) {
    if (!owner()) return;
    active = id;
    for (const button of controls) {
      const panel = button.getAttribute('aria-controls');
      button.setAttribute('aria-pressed', String(panel === id));
      byId(panel).hidden = panel !== id;
    }
    if (id === 'settings-payment' && !payDirty()) updatePayment();
    if (id === 'settings-delivery' && !dirty()) updateDelivery();
    if (id === 'settings-feeds') renderFeed();
  }
  controls.forEach(button => button.addEventListener('click',() => {
    const next = button.getAttribute('aria-controls');
    if (next !== active) activate(next);
  }));
  window.MedarSettings = {render(visible) {
    if (visible && !open) activate(active);
    else if (visible && active === 'settings-feeds') renderFeed();
    open = visible;
  }};
})();

(() => {
  const panel = document.getElementById('product-import');
  const modal = document.getElementById('add-modal');
  if (!panel || !modal || typeof serverRole === 'undefined' || serverRole !== 'owner') return;
  const block = document.createElement('details');
  block.id = 'prom-stage-details';
  block.setAttribute('name','product-import');
  block.innerHTML = `<summary>Чернетка імпорту з Prom</summary>
    <div class="import-fields text-xs">
      <p id="prom-stage-latest" role="status" hidden></p>
      <label for="prom-stage-file">Підготовлений файл каталогу (.json)
        <input type="file" accept=".json,application/json" id="prom-stage-file" />
      </label>
      <div class="flex flex-wrap gap-2">
        <button type="button" id="prom-stage-inspect" class="px-3 py-2 rounded-xl border border-[#E4E4E7] bg-white text-xs font-bold cursor-pointer" disabled>Перевірити файл</button>
        <button type="button" id="prom-stage-confirm" class="btn-amber px-3 py-2 rounded-xl text-xs font-bold cursor-pointer" disabled>Зберегти чернетку</button>
      </div>
      <output id="prom-stage-result" aria-live="polite">Не публікує товари й не змінює залишки.</output>
    </div>`;
  panel.insertBefore(block,document.getElementById('stage-a-preview'));
  const file = block.querySelector('#prom-stage-file'), inspect = block.querySelector('#prom-stage-inspect');
  const stage = block.querySelector('#prom-stage-confirm'), result = block.querySelector('#prom-stage-result');
  const latest = block.querySelector('#prom-stage-latest');
  for (const button of [inspect,stage]) button.style.minHeight = '44px';
  latest.style.overflowWrap = 'anywhere';
  let batch = null, pending = false, latestRequest = 0, generation = 0;
  const owner = () => adminUi.role === 'owner';
  const digest = /^[a-f\d]{64}$/;
  const uuid = /^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i;
  const notice = 'Не публікує товари й не змінює залишки.';
  const counts = body => `${body.productCount} товарних позицій, ${body.categoryCount} категорій.`;
  const render = () => {
    block.hidden = !owner();
    file.disabled = pending || !owner();
    inspect.disabled = pending || !owner() || file.files.length !== 1;
    stage.disabled = pending || !owner() || !batch;
    for (const button of [inspect,stage]) button.style.opacity = button.disabled ? '.55' : '1';
  };
  const access = new MutationObserver(() => {
    if (!owner() && block.open) block.open = false;
    render();
  });
  const role = document.getElementById('rbac-note');
  if (role) access.observe(role,{attributes:true,attributeFilter:['class']});
  file.addEventListener('change',() => {batch = null; result.textContent = 'Файл не перевірено.'; render();});
  async function request(action,data) {
    const abort = new AbortController();
    const timer = setTimeout(() => abort.abort(),22000);
    try {
      const response = await fetch('/api/medar-prom-staging?action='+action,{
        ...(data ? {method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(data)} : {method:'GET'}),
        credentials:'same-origin',cache:'no-store',redirect:'error',signal:abort.signal
      });
      const body = await response.json().catch(() => null);
      if (!response.ok) throw Object.assign(Error('status'),{status:response.status});
      if (action === 'latest' && body?.state === 'empty') return body;
      if (body?.state !== 'draft' || !digest.test(body.digest || '') ||
          !Number.isSafeInteger(body.productCount) || body.productCount < 1 ||
          !Number.isSafeInteger(body.categoryCount) || body.categoryCount < 0 ||
          (action !== 'inspect' && !uuid.test(body.batchId || ''))) throw Error('invalid receipt');
      return body;
    } finally {clearTimeout(timer);}
  }
  const error = e => ({
    400:'Формат файлу не підходить для імпорту.',
    403:'Імпорт доступний лише власнику. Увійдіть ще раз.',
    404:'Чернетки Prom доступні лише в адмінці Medar на Vercel.',
    409:'Файл змінився. Перевірте його ще раз.',
    413:'Файл завеликий для імпорту.',
    422:'Перевірте записи товарів або категорій у файлі.',
    503:'Чернетки Prom недоступні. Перевірте міграцію 013 у Supabase.'
  }[e.status] || 'Не вдалося зберегти чи перевірити чернетку.');
  async function loadLatest() {
    const task = ++latestRequest;
    latest.textContent = 'Завантаження чернетки…';
    latest.hidden = false;
    try {
      const body = await request('latest');
      if (task !== latestRequest || !block.open || !owner()) return;
      if (body.state === 'empty') {
        latest.textContent = 'Збережених чернеток немає.';
        return;
      }
      const time = typeof body.createdAt === 'string' && Date.parse(body.createdAt);
      const date = Number.isFinite(time)
        ? new Intl.DateTimeFormat('uk-UA',{timeZone:'Europe/Kyiv',dateStyle:'short',timeStyle:'short'}).format(time) + ' · '
        : '';
      latest.textContent = `Остання чернетка: ${date}${counts(body)} Не опубліковано.`;
    } catch (e) {
      if (task === latestRequest && block.open && owner()) latest.textContent = error(e);
    }
  }
  block.addEventListener('toggle',() => {
    if (block.open && owner() && !modal.classList.contains('hidden')) loadLatest();
    else {latestRequest++; latest.hidden = true;}
  });
  modal.addEventListener('product-modal-close',() => {
    generation++;
    latestRequest++;
    block.open = false;
    latest.hidden = true;
    batch = null; file.value = ''; result.textContent = notice;
    render();
  });
  inspect.addEventListener('click',async () => {
    if (pending || !owner() || !block.open || file.files.length !== 1) return;
    const selected = file.files[0], current = generation;
    if (selected.size > 2*1024*1024) {result.textContent = 'Файл завеликий для імпорту.'; return;}
    batch = null; pending = true; render();
    try {
      const payload = JSON.parse(await selected.text());
      const preview = await request('inspect',{payload});
      if (current !== generation || !owner()) return;
      batch = {payload,digest:preview.digest};
      result.textContent = 'До чернетки: ' + counts(preview);
    } catch (e) {
      if (current === generation) result.textContent = e instanceof SyntaxError ? 'Не вдалося прочитати JSON.' : error(e);
    } finally {pending = false; render();}
  });
  stage.addEventListener('click',async () => {
    if (pending || !owner() || !block.open || !batch) return;
    const selected = batch, current = generation;
    pending = true; render();
    try {
      const receipt = await request('stage',{payload:selected.payload,confirmDigest:selected.digest});
      if (receipt.digest !== selected.digest) throw Error('unexpected receipt');
      if (current !== generation || !owner()) return;
      result.textContent = 'Чернетка збережена: ' + counts(receipt) + ' Нічого не опубліковано.';
      batch = null; file.value = '';
      if (block.open) await loadLatest();
    } catch (e) {
      if (current === generation) {
        result.textContent = error(e);
        if (e.status === 409) batch = null;
      }
    } finally {pending = false; render();}
  });
  render();
})();
