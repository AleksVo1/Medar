'use strict';
const { originsFor, ownerFor } = require('./medar-access');
const { readJsonSource, parseJsonSource } = require('./medar-json-body');

const MAX_BODY_BYTES = 131072;
const validId = v => typeof v === 'string' && /^[A-Za-z0-9_-]{1,64}$/.test(v);
const cleanStr = (v, max) => (typeof v === 'string' ? v.trim().slice(0, max) : '');

function sanitizeSets(raw) {
  if (!Array.isArray(raw)) return [];
  const out = [];
  const seen = new Set();
  for (const s of raw.slice(0, 100)) {
    if (!s || typeof s !== 'object' || !validId(s.id) || seen.has(s.id)) continue;
    const name = cleanStr(s.name, 160);
    if (!name) continue;
    const items = [];
    if (Array.isArray(s.items)) {
      for (const it of s.items.slice(0, 25)) {
        if (!it || typeof it !== 'object' || !validId(it.productId)) continue;
        const qty = Math.max(1, Math.min(99, Math.round(Number(it.qty) || 1)));
        const priceUah = Math.max(0, Math.min(1000000, Math.round((Number(it.priceUah) || 0) * 100) / 100));
        items.push({
          productId: it.productId,
          name: cleanStr(it.name, 200) || it.productId,
          qty,
          priceUah,
          img: cleanStr(it.img, 500)
        });
      }
    }
    if (!items.length) continue;
    seen.add(s.id);
    const retailTotal = Math.round(items.reduce((sum, it) => sum + it.priceUah * it.qty, 0) * 100) / 100;
    const priceRaw = Number(s.priceUah);
    const priceUah = Number.isFinite(priceRaw) && priceRaw >= 0
      ? Math.round(priceRaw * 100) / 100
      : Math.round(retailTotal * 0.9);
    const boxStyle = ['kraft', 'wood', 'espresso', 'vector'].includes(s.boxStyle) ? s.boxStyle : 'kraft';
    out.push({
      id: s.id,
      name,
      description: cleanStr(s.description, 600),
      badge: cleanStr(s.badge, 40),
      nameRu: cleanStr(s.nameRu, 160),
      descriptionRu: cleanStr(s.descriptionRu, 600),
      badgeRu: cleanStr(s.badgeRu, 40),
      boxStyle,
      showGiftBox: s.showGiftBox !== false,
      showItemPrices: s.showItemPrices === true,
      priceUah,
      retailTotal,
      published: s.published !== false,
      items
    });
  }
  return out;
}

module.exports = async function handleGiftSets(req, res, send, env, request) {
  const origin = env.SUPABASE_URL?.replace(/\/$/, '');
  const secret = env.MEDAR_DB_SECRET_KEY;

  if (req.method === 'GET') {
    if (!origin || !secret) return send(200, { sets: [], persistent: false });
    try {
      const r = await request(origin + '/rest/v1/medar_store_settings?select=gift_sets&id=eq.1', {
        method: 'GET',
        headers: { apikey: secret, Accept: 'application/json' },
        redirect: 'error',
        signal: AbortSignal.timeout(6500)
      });
      if (!r.ok) return send(200, { sets: [], persistent: false });
      const rows = await r.json();
      return send(200, { sets: sanitizeSets(rows?.[0]?.gift_sets), persistent: true });
    } catch {
      return send(200, { sets: [], persistent: false });
    }
  }

  if (req.method === 'PATCH' || req.method === 'PUT') {
    if (!originsFor(env).has(req.headers.origin) ||
        !/^application\/json(?:;|$)/i.test(req.headers['content-type'] || '')) {
      return send(403, { error: 'origin' });
    }
    let owner;
    try { owner = await ownerFor(req, res, env, request); } catch { return send(503, { error: 'unavailable' }); }
    if (!owner || (env.MEDAR_SELLER_IDS || '').split(',').some(id => id.trim() === owner)) {
      return send(403, { error: 'owner' });
    }
    let body;
    try {
      let raw = await readJsonSource(req, MAX_BODY_BYTES);
      if (Buffer.isBuffer(raw)) raw = raw.toString('utf8');
      if (typeof raw !== 'string' && Buffer.byteLength(JSON.stringify(raw)) > MAX_BODY_BYTES) throw Error('size');
      body = parseJsonSource(raw, MAX_BODY_BYTES);
    } catch {
      return send(400, { error: 'input' });
    }
    const sets = sanitizeSets(body?.sets);
    if (!origin || !secret) return send(503, { error: 'unavailable' });
    try {
      const r = await request(origin + '/rest/v1/medar_store_settings?id=eq.1', {
        method: 'PATCH',
        headers: {
          apikey: secret,
          'Content-Type': 'application/json',
          Accept: 'application/json',
          Prefer: 'return=representation'
        },
        body: JSON.stringify({ gift_sets: sets }),
        redirect: 'error',
        signal: AbortSignal.timeout(6500)
      });
      if (!r.ok) return send(503, { error: 'migration_required', status: r.status });
      const updated = await r.json();
      return send(200, { ok: true, sets: sanitizeSets(updated?.[0]?.gift_sets), persistent: true });
    } catch {
      return send(503, { error: 'unavailable' });
    }
  }

  res.setHeader('Allow', 'GET, PATCH, PUT');
  return send(405, { error: 'method' });
};
