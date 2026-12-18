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
    </section>
    `);
  html = between(html, "document.getElementById('admin-ord-body').innerHTML = store.orders.map",
    "document.getElementById('admin-log-body').innerHTML", "window.dispatchEvent(new Event('medar:local-orders-render'));\n      ");
  return html.replace("store.orders.unshift({ id: num, date: 'Щойно'", "store.orders.unshift({ id: num, createdAt: new Date().toISOString(), date: 'Щойно'")
    .replace('</head>','<link rel="stylesheet" href="/admin-preview/crm-orders.css?v=unified1"><script defer src="/admin-preview/crm-orders.js?v=card1"></script></head>');
};
