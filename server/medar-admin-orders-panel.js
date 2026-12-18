'use strict';
// Public HTML never contains this section. Both legacy POS history and its totals stay separate.
module.exports = function connectPickupOrders(html, enabled) {
  if (!enabled) return html;
  const anchor = '<div id="apanel-ord" class="hidden grid grid-cols-1 lg:grid-cols-12 gap-5">';
  if (!html.includes(anchor)) throw Error('Admin orders section missing');
  return html.replace(anchor,anchor+`
    <section id="crm-pickups" class="admin-card rounded-2xl lg:col-span-12" aria-labelledby="crm-title">
      <div class="crm-head"><h2 id="crm-title" class="text-sm font-extrabold">Самовивіз · Тестовий режим</h2>
        <button id="crm-refresh" type="button">Оновити</button></div>
      <p id="crm-feedback" role="status" aria-live="polite"></p>
      <div id="crm-orders-list"></div>
      <button id="crm-more" type="button" hidden>Далі</button>
    </section>`).replace('</head>',
      '<link rel="stylesheet" href="/admin-preview/crm-orders.css"><script defer src="/admin-preview/crm-orders.js"></script></head>');
};
