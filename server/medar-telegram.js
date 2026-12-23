'use strict';

const esc = s => String(s ?? '').replace(/[&<>]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));

const carrierLabel = c => ({
  novaposhta: 'Нова Пошта',
  ukrposhta: 'Укрпошта',
  pickup: 'Самовивіз (Одеса)'
}[c] || String(c || '—'));

function tgConfig(env = process.env) {
  const token = String(env.MEDAR_TELEGRAM_BOT_TOKEN || env.TELEGRAM_BOT_TOKEN || '').trim();
  const chatId = String(env.MEDAR_TELEGRAM_CHAT_ID || env.TELEGRAM_CHAT_ID || '').trim();
  if (!token || !chatId) return null;
  if (!/^\d{6,15}:[A-Za-z0-9_-]{20,80}$/.test(token)) return null;
  if (!/^(?:-?\d{5,20}|@[A-Za-z0-9_]{5,32})$/.test(chatId)) return null;
  return { token, chatId };
}

async function sendTelegram(env, request, htmlText) {
  const cfg = tgConfig(env);
  if (!cfg) return { ok: false, reason: 'unconfigured' };
  try {
    const resp = await request(`https://api.telegram.org/bot${cfg.token}/sendMessage`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({
        chat_id: cfg.chatId,
        text: htmlText,
        parse_mode: 'HTML',
        disable_web_page_preview: true
      }),
      signal: AbortSignal.timeout(4500)
    });
    if (!resp.ok) return { ok: false, reason: 'telegram_http_' + resp.status };
    return { ok: true };
  } catch {
    return { ok: false, reason: 'network_error' };
  }
}

async function notifyInquiry(env, request, { name, contact, topic, message }) {
  const text = [
    '📩 <b>Нове звернення з сайту Медар</b>',
    '',
    `<b>Тема:</b> ${esc(topic)}`,
    `<b>Ім’я:</b> ${esc(name)}`,
    `<b>Контакт:</b> ${esc(contact)}`,
    '',
    `<b>Повідомлення:</b>`,
    esc(message)
  ].join('\n');
  return sendTelegram(env, request, text);
}

async function notifyOrder(env, request, info = {}) {
  const items = Array.isArray(info.items) ? info.items : [];
  const itemsText = items.length
    ? items.map(it => `• <code>${esc(it.productId || 'item')}</code> × ${Number(it.quantity) || 1}`).join('\n')
    : '—';
  const lines = [
    info.payment === 'card'
      ? '💳 <b>Нове онлайн-замовлення (картка)</b>'
      : '🛒 <b>Нове замовлення (післяплата / самовивіз)</b>',
    ''
  ];
  if (info.orderNumber) lines.push(`<b>Номер:</b> ${esc(info.orderNumber)}`);
  if (info.carrier) lines.push(`<b>Доставка:</b> ${esc(carrierLabel(info.carrier))}`);
  if (info.name) lines.push(`<b>Клієнт:</b> ${esc(info.name)}`);
  if (info.phone) lines.push(`<b>Телефон:</b> ${esc(info.phone)}`);
  if (info.city) lines.push(`<b>Місто:</b> ${esc(info.city)}`);
  if (info.point) lines.push(`<b>Відділення / адреса:</b> ${esc(info.point)}`);
  if (info.amountUah != null) lines.push(`<b>Сума:</b> ${esc(info.amountUah)} ₴`);
  if (info.promoCode) lines.push(`<b>Промокод:</b> ${esc(info.promoCode)}`);
  lines.push('', '<b>Товари:</b>', itemsText);
  return sendTelegram(env, request, lines.join('\n'));
}

async function sendTestMessage(env, request) {
  return sendTelegram(env, request, '✅ <b>Медар: Telegram-бот підключено!</b>\nСюди приходитимуть нові замовлення та питання із сайту.');
}

module.exports = { tgConfig, sendTelegram, notifyInquiry, notifyOrder, sendTestMessage };
