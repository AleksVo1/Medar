'use strict';
// Feature off: preserve the original local POS panel. Feature on: replace only the
// local order table/renderer; stock journal, POS storage, roles and KPIs are untouched.
function between(html, start, end, replacement) {
  const a = html.indexOf(start), b = a < 0 ? -1 : html.indexOf(end, a + start.length);
  if (a < 0 || b < 0) throw Error('Admin orders section missing');
  return html.slice(0,a) + replacement + html.slice(b);
}
module.exports = function connectPickupOrders(html, enabled) {
  if (!enabled) return html;
  html = html.replace('</head>', '<link rel="stylesheet" href="/admin-preview/crm-customers.css?v=1"><script defer src="/checkout/repeat-order.js?v=1"></script><script defer src="/admin-preview/crm-customers.js?v=1"></script></head>');
  const pane = '<div id="apanel-ord" class="hidden grid grid-cols-1 lg:grid-cols-12 gap-5">';
  const warehouse = '<div class="lg:col-span-4 admin-card rounded-2xl overflow-hidden">';
  html = between(html, pane, warehouse, pane + `
    <section id="crm-pickups" class="admin-card rounded-2xl" aria-labelledby="crm-title">
      <div class="crm-head"><h2 id="crm-title" class="font-extrabold">Замовлення</h2>
        <button id="crm-refresh" type="button">Оновити</button></div>
      <p id="crm-feedback" role="status" aria-live="polite"></p>
      <p id="crm-card-feedback" class="crm-meta" role="status" aria-live="polite"></p>
      <div id="crm-orders-list"><div id="admin-ord-body"></div></div>
      <button id="crm-more" type="button" hidden>Далі</button>
      <details id="crm-customers">
        <summary class="font-extrabold">Контактні дані</summary>
        <p class="crm-meta">Самовивіз · Тестовий режим</p>
        <div class="crm-customer-columns">
          <section id="crm-customer-directory" aria-label="Контактні дані">
            <button type="button" id="crm-customer-refresh">Оновити</button>
            <p role="status" id="crm-customer-status"></p>
            <div id="crm-customer-list"></div>
            <button type="button" id="crm-customer-more" hidden>Далі</button>
          </section>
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
      </details>
    </section>
    `);
  html = between(html, "document.getElementById('admin-ord-body').innerHTML = store.orders.map",
    "document.getElementById('admin-log-body').innerHTML", "window.dispatchEvent(new Event('medar:local-orders-render'));\n      ");
  return html.replace("store.orders.unshift({ id: num, date: 'Щойно'", "store.orders.unshift({ id: num, createdAt: new Date().toISOString(), date: 'Щойно'")
    .replace('</head>','<link rel="stylesheet" href="/admin-preview/crm-orders.css?v=unified1"><script defer src="/admin-preview/crm-orders.js?v=customers1"></script></head>');
};
