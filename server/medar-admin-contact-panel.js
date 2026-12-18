'use strict';

const directoryEnd = '\n      </details>\n    </section>';
const ordersPane = '<div id="apanel-ord" class="hidden grid grid-cols-1 lg:grid-cols-12 gap-5">';
const section = `
        <details id="crm-contact-inbox">
          <summary class="font-extrabold">Звернення з сайту</summary>
          <div class="mci-body">
            <div class="mci-actions"><button id="crm-contact-refresh" type="button">Оновити</button></div>
            <p id="crm-contact-status" role="status"></p>
            <ul id="crm-contact-list"></ul>
            <button id="crm-contact-more" type="button" hidden>Далі</button>
            <section id="crm-contact-card" aria-labelledby="crm-contact-topic" hidden>
              <div class="mci-head">
                <h3 id="crm-contact-topic" tabindex="-1"></h3>
                <button id="crm-contact-close" type="button" aria-label="Закрити">×</button>
              </div>
              <p id="crm-contact-detail-status" role="status"></p>
              <dl id="crm-contact-fields" hidden>
                <div><dt>Ваше ім’я</dt><dd id="crm-contact-name"></dd></div>
                <div><dt>Телефон або Telegram</dt><dd id="crm-contact-value"></dd></div>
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
    if (!html.includes(ordersPane)) throw Error('Admin orders pane missing');
    html = html.replace(ordersPane, ordersPane + `
      <details id="crm-customers" class="mci-standalone">
        <summary class="font-extrabold">Клієнти</summary>` + section + '\n      </details>');
  }
  return html.replace('</head>', '<link rel="stylesheet" href="/admin-preview/crm-contact.css?v=1"><script defer src="/admin-preview/crm-contact.js?v=1"></script></head>');
};
