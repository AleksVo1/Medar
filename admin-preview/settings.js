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
    const timer = setTimeout(() => abort.abort(), 13500);
    try {
      const res = await fetch(url, {...options, cache:'no-store', redirect:'error', signal:abort.signal});
      if (!res.ok) throw Object.assign(Error('status'), {status:res.status});
      return await res.json();
    } finally { clearTimeout(timer); }
  }
  async function checkPayment() {
    const check = byId('payment-check'), status = byId('payment-status');
    if (!owner() || check.disabled) return;
    check.disabled = true;
    badge(status,'Перевірка…');
    try {
      const data = await call('/api/medar-checkout?action=availability');
      if (data.available === true && data.mode === 'sandbox') badge(status,'Тестовий режим','test');
      else if (data.available === false && data.mode === 'off') badge(status,'Не підключено');
      else badge(status,'Статус недоступний');
    } catch { badge(status,'Статус недоступний'); }
    finally { check.disabled = false; }
  }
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
  byId('payment-check').addEventListener('click',checkPayment);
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
    if (id === 'settings-payment') checkPayment();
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
