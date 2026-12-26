'use strict';
// Feature off: preserve the original local POS panel. Feature on: replace only the
// local order table/renderer; stock journal, POS storage, roles and KPIs are untouched.
function between(html, start, end, replacement) {
  const a = html.indexOf(start), b = a < 0 ? -1 : html.indexOf(end, a + start.length);
  if (a < 0 || b < 0) throw Error('Admin orders section missing');
  return html.slice(0,a) + replacement + html.slice(b);
}
module.exports = function connectPickupOrders(html, enabled, posEnabled=false) {
  if (!enabled && !posEnabled) return html;
  if (enabled) html = html.replace('</head>', '<link rel="stylesheet" href="/admin-preview/crm-customers.css?v=customer-profile-4"><script defer src="/checkout/repeat-order.js?v=1"></script><script defer src="/admin-preview/customer-profile.js?v=1"></script><script defer src="/admin-preview/crm-customers.js?v=customer-profile-4"></script></head>');
  if (enabled) html = html.replace('<!-- customer-directory-mount -->', `      <details id="crm-customers">
        <summary class="font-extrabold">Клієнти</summary>
        <p class="crm-meta">Самовивіз</p>
        <div class="crm-customer-columns">
          <section id="crm-customer-directory" aria-label="Контактні дані">
            <div class="mc-toolbar"><label class="mc-search"><span class="mc-sr">Пошук</span><input type="search" id="crm-customer-query" placeholder="Пошук" autocomplete="off" maxlength="120"></label><button type="button" id="crm-customer-refresh">Оновити</button></div>
            <p role="status" id="crm-customer-status"></p>
            <div id="crm-customer-list"></div>
            <button type="button" id="crm-customer-more" hidden>Далі</button>
          </section>
          <p class="mc-placeholder">Оберіть клієнта зі списку</p>
          <section id="crm-customer-card" aria-labelledby="crm-customer-name" hidden>
            <div class="crm-head"><h3 id="crm-customer-name" tabindex="-1"></h3>
              <button type="button" id="crm-customer-back" aria-label="Закрити">×</button></div>
            <p id="crm-customer-phone"></p>
            <h4 class="font-extrabold">Замовлення</h4>
            <p role="status" id="crm-history-status"></p>
            <div id="crm-customer-history"></div>
            <button type="button" id="crm-history-more" hidden>Далі</button>
          </section>
        </div>
      </details>`);
  const pane = '<div id="apanel-ord" class="hidden grid grid-cols-1 lg:grid-cols-12 gap-5">';
  const warehouse = '<div class="lg:col-span-4 admin-card rounded-2xl overflow-hidden">';
  html = between(html, pane, warehouse, pane + `
    <section id="crm-pickups" data-pickup-source="${enabled?'true':'false'}" data-shared-pos-source="${posEnabled?'true':'false'}" aria-labelledby="crm-title">
      <header class="mo-page-head"><div>
        <h1 id="crm-title" tabindex="-1">Замовлення</h1><p>Замовлення із сайту й каси в одному списку.</p></div>
        ${posEnabled ? `<a id="crm-new-receipt" href="#pos" hidden><svg class="mo-icon-svg" aria-hidden="true" focusable="false" viewBox="0 0 24 24"><path d="M12 5v14M5 12h14"/></svg>Новий чек</a>` : ''}
      </header>
      <nav class="mo-navigation" aria-label="Замовлення">
        <div class="mo-views">
          <button type="button" id="crm-list-tab" aria-pressed="true"><svg class="mo-icon-svg" aria-hidden="true" focusable="false" viewBox="0 0 24 24"><path d="M3 7l3-4h12l3 4v12a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2zm0 0h18m-6 4a3 3 0 0 1-6 0"/></svg>Замовлення</button>
          <button type="button" id="crm-stock-tab" aria-pressed="false" hidden><svg class="mo-icon-svg" aria-hidden="true" focusable="false" viewBox="0 0 24 24"><path d="M3 12a9 9 0 1 1 2.6 6.4M3 7v5h5m4-5v5l3 2"/></svg>Рух товарів</button>
        </div>
        <div class="mo-modes"><button type="button" id="crm-list-mode" aria-pressed="true">Список</button><button type="button" id="crm-board-mode" aria-pressed="false">Дошка статусів</button></div>
      </nav>
      <div class="mo-board" id="crm-orders-surface">
        <div class="mo-board-title"><h2>Усі замовлення</h2><span id="crm-order-count" class="mo-count" role="status" aria-atomic="true" hidden></span></div>
        <form class="mo-tools" id="crm-order-tools" role="search" aria-label="Пошук і фільтри замовлень">
          <div class="mo-primary-filters">
            <label class="mo-search"><span class="mo-sr">Номер, клієнт або телефон</span>
              <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><circle cx="10.5" cy="10.5" r="6.7"/><path d="m16 16 4.5 4.5"/></svg>
              <input id="crm-order-query" type="search" placeholder="Номер, клієнт або телефон…" autocomplete="off">
            </label>
            <label class="mo-channel-filter"><span class="mo-sr">Канал</span><select id="crm-order-channel"></select></label>
            <div class="mo-quick" id="crm-order-quick" role="group" aria-label="Стан замовлення">
              <button type="button" data-group="all" aria-pressed="true">Усі</button><button type="button" data-group="waiting" aria-pressed="false">Чекають оплати</button><button type="button" data-group="paid" aria-pressed="false">Оплачені</button><button type="button" data-group="issued" aria-pressed="false">Виконані</button><button type="button" data-group="cancelled" aria-pressed="false">Скасовані</button>
            </div>
          </div>
          <div class="mo-secondary-filters">
            <button class="mo-filter-toggle" id="crm-filter-toggle" type="button" aria-expanded="false" aria-controls="crm-order-filters">
              <svg class="mo-icon-svg" aria-hidden="true" focusable="false" viewBox="0 0 24 24"><path d="M3 7h6m4 0h8M3 17h10m4 0h4"/><circle cx="11" cy="7" r="2.1"/><circle cx="15" cy="17" r="2.1"/></svg>Фільтри<span id="crm-order-filter-count"></span>
            </button>
            <button id="crm-refresh" type="button">Оновити</button>
          </div>
          <div id="crm-order-filters" class="mo-filters" hidden>
            <label>Оплата<select id="crm-order-payment"></select></label><label>Виконання<select id="crm-order-fulfil"></select></label>
          </div>
        </form>
        <p id="crm-feedback" class="crm-meta mo-feedback" role="status"></p>
        <p id="crm-pos-feedback" class="crm-meta mo-feedback" role="status"></p>
        <p id="crm-card-feedback" class="crm-meta mo-feedback" role="status"></p>
        <p id="crm-scope-feedback" class="crm-meta mo-feedback" role="status"></p>
        <div id="crm-orders-list"><div id="admin-ord-body"></div></div>
        <div id="crm-order-empty" class="mo-empty" hidden><h3></h3><p></p><button type="button" id="crm-order-reset">Скинути фільтри</button></div>
        <div class="mo-more" id="crm-order-more-wrap" hidden><button id="crm-more" type="button" hidden>Далі</button></div>
      </div>
      <section id="crm-order-dialog" class="mo-inline" aria-labelledby="crm-order-dialog-title" hidden>
        <div class="mo-dialog-head"><div><span class="mo-overline">Картка замовлення</span><h2 id="crm-order-dialog-title"></h2></div>
          <button id="crm-order-close" class="mo-icon" type="button" aria-label="Закрити картку замовлення">
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><path d="m6 6 12 12M18 6 6 18"/></svg>
          </button>
        </div>
        <p id="crm-order-action-status" role="status" class="crm-meta"></p>
        <div id="crm-order-detail"></div>
      </section>

    </section>
    `);
  html = between(html, "document.getElementById('admin-ord-body').innerHTML =",
    "document.getElementById('admin-log-body').innerHTML", "window.dispatchEvent(new Event('medar:local-orders-render'));\n      ");
  return html.replace("store.orders.unshift({ id: num, date: 'Щойно'", "store.orders.unshift({ id: num, createdAt: new Date().toISOString(), date: 'Щойно'")
    .replace('</head>','<link rel="stylesheet" href="/admin-preview/crm-orders.css?v=orders-grid-6"><script defer src="/admin-preview/crm-orders.js?v=orders-grid-6"></script></head>');
};
