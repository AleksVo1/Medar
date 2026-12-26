'use strict';

const directoryEnd = '\n      </details>';
const customerMount = '<!-- customer-directory-mount -->';
const section = `
        <details id="crm-contact-inbox">
          <summary class="font-extrabold">Звернення з сайту</summary>
          <div class="mci-body">
            <div class="mci-actions">
              <div class="mci-filters" role="group" aria-label="Статус звернення">
                <button type="button" data-filter="all" aria-pressed="true">Усі</button>
                <button type="button" data-filter="new" aria-pressed="false">Нові</button>
                <button type="button" data-filter="done" aria-pressed="false">Опрацьовані</button>
              </div><button id="crm-contact-refresh" type="button">Оновити</button></div>
            <div class="mci-directory">
            <input type="search" id="crm-contact-search" aria-label="Пошук за темою серед завантажених звернень" placeholder="Пошук за темою…" autocomplete="off">
            <p id="crm-contact-status" role="status"></p>
            <ul id="crm-contact-list"></ul>
            <button id="crm-contact-more" type="button" hidden>Далі</button>
            </div>
            <p class="mci-placeholder">Оберіть звернення зі списку</p>
            <section id="crm-contact-card" aria-labelledby="crm-contact-topic" hidden>
              <div class="mci-head">
                <span class="mci-avatar" id="crm-contact-avatar" aria-hidden="true"></span><div><h3 id="crm-contact-topic" tabindex="-1"></h3><small id="crm-contact-date"></small></div>
                <button type="button" id="crm-contact-toggle" hidden></button>
                <button id="crm-contact-close" type="button" aria-label="Закрити">×</button>
              </div>
              <p id="crm-contact-detail-status" role="status"></p>
              <dl id="crm-contact-fields" hidden>
                <div><dt>Ваше ім’я</dt><dd id="crm-contact-name"></dd></div>
                <div><dt>Телефон або Telegram</dt><dd id="crm-contact-value"></dd><dd><button type="button" id="crm-contact-copy">Копіювати</button></dd></div>
                <div><dt>Повідомлення</dt><dd id="crm-contact-message"></dd></div>
              </dl>
            </section>
          </div>
        </details>`;

module.exports = function connectContactInbox(html, enabled) {
  if (!enabled) return html;
  const directory = html.indexOf('<details id="crm-customers">');
  if (directory >= 0) {
    const end = html.indexOf(directoryEnd, directory);
    if (end < 0) throw Error('Admin customer directory boundary missing');
    html = html.slice(0, end) + '\n' + section + html.slice(end);
  } else {
    if (!html.includes(customerMount)) throw Error('Admin customers pane missing');
    html = html.replace(customerMount, `
      <details id="crm-customers" class="mci-standalone">
        <summary class="font-extrabold">Клієнти</summary>` + section + '\n      </details>');
  }
  return html.replace('</head>', '<link rel="stylesheet" href="/admin-preview/crm-contact.css?v=6"><script defer src="/admin-preview/crm-contact.js?v=4"></script></head>');
};
