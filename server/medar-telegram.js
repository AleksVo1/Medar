'use strict';

const esc = s => String(s ?? '').replace(/[&<>]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));

const carrierLabel = c => ({
  novaposhta: 'Нова Пошта',
  ukrposhta: 'Укрпошта',
  pickup: 'Самовивіз (Одеса)'
}[c] || String(c || '—'));

const formatUah = minor => {
  const num = Number(minor) / 100;
  return Number.isInteger(num) ? String(num) : num.toFixed(2);
};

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

async function enrichOrderItems(env, request, items, promoDiscountMinor = 0) {
  const origin = String(env.SUPABASE_URL || '').replace(/\/$/, '');
  const secret = String(env.MEDAR_DB_SECRET_KEY || '').trim();
  if (!origin || !secret || !items.length) return { items, amountUah: undefined };
  const ids = [...new Set(items.map(it => String(it?.productId || '').trim()).filter(id => /^[A-Za-z0-9_-]{1,64}$/.test(id)))];
  if (!ids.length) return { items, amountUah: undefined };
  try {
    const [prodRes, setRes] = await Promise.allSettled([
      request(`${origin}/rest/v1/medar_products?select=id,name,price_kop&id=in.(${ids.map(encodeURIComponent).join(',')})`, {
        method: 'GET',
        headers: { apikey: secret, Accept: 'application/json' },
        redirect: 'error',
        signal: AbortSignal.timeout(3500)
      }),
      request(`${origin}/rest/v1/medar_store_settings?select=product_discounts&id=eq.1`, {
        method: 'GET',
        headers: { apikey: secret, Accept: 'application/json' },
        redirect: 'error',
        signal: AbortSignal.timeout(3500)
      })
    ]);
    const prodMap = new Map();
    if (prodRes.status === 'fulfilled' && prodRes.value.ok) {
      const rows = await prodRes.value.json();
      if (Array.isArray(rows)) rows.forEach(r => { if (r?.id) prodMap.set(String(r.id), r); });
    }
    let discounts = {};
    if (setRes.status === 'fulfilled' && setRes.value.ok) {
      const rows = await setRes.value.json();
      if (rows?.[0]?.product_discounts && typeof rows[0].product_discounts === 'object') {
        discounts = rows[0].product_discounts;
      }
    }
    let subtotalMinor = 0;
    let hasAllPrices = true;
    const enriched = items.map(it => {
      const qty = Math.max(1, Number(it.quantity) || 1);
      const p = prodMap.get(String(it.productId || ''));
      const name = p?.name || it.name || it.productId || 'Товар';
      const baseKop = Number(p?.price_kop);
      if (Number.isFinite(baseKop) && baseKop > 0) {
        const pctRaw = Number(discounts?.[p.id]);
        const pct = Number.isInteger(pctRaw) && pctRaw >= 1 && pctRaw <= 99 ? pctRaw : 0;
        const unitKop = pct > 0 ? Math.max(1, Math.round(baseKop * (100 - pct) / 100)) : baseKop;
        const lineKop = unitKop * qty;
        subtotalMinor += lineKop;
        return { name, quantity: qty, lineKop, pct };
      }
      hasAllPrices = false;
      return { name, quantity: qty, lineKop: null, pct: 0 };
    });
    const promo = Math.max(0, Number(promoDiscountMinor) || 0);
    const totalMinor = hasAllPrices && subtotalMinor > 0 ? Math.max(0, subtotalMinor - promo) : null;
    return { items: enriched, amountUah: totalMinor != null ? formatUah(totalMinor) : undefined };
  } catch {
    return { items, amountUah: undefined };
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
  if (!tgConfig(env)) return { ok: false, reason: 'unconfigured' };
  const rawItems = Array.isArray(info.items) ? info.items : [];
  const enriched = await enrichOrderItems(env, request, rawItems, info.discountMinor);
  const items = enriched.items;
  const amountUah = info.amountUah != null ? info.amountUah : enriched.amountUah;

  const itemsText = items.length
    ? items.map(it => {
        const label = esc(it.name || it.productId || 'Товар');
        const qty = Number(it.quantity) || 1;
        const pricePart = it.lineKop != null ? ` — ${formatUah(it.lineKop)} ₴` : '';
        const pctPart = it.pct > 0 ? ` (−${it.pct}%)` : '';
        return `• ${label} × ${qty}${pctPart}${pricePart}`;
      }).join('\n')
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
  if (amountUah != null) lines.push(`<b>Сума:</b> <b>${esc(amountUah)} ₴</b>`);
  if (info.promoCode) lines.push(`<b>Промокод:</b> ${esc(info.promoCode)}`);
  lines.push('', '<b>Товари:</b>', itemsText);
  return sendTelegram(env, request, lines.join('\n'));
}

async function sendTestMessage(env, request) {
  return sendTelegram(env, request, '✅ <b>Медар: Telegram-бот підключено!</b>\nСюди приходитимуть нові замовлення та питання із сайту.');
}

module.exports = { tgConfig, sendTelegram, notifyInquiry, notifyOrder, sendTestMessage };
