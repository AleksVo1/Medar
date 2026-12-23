'use strict';
const { originsFor, ownerFor } = require('./medar-access');
const readSmallJson = require('./medar-small-json');

const validId = id => typeof id === 'string' && /^[A-Za-z0-9_-]{1,64}$/.test(id);
const sanitize = raw => {
  const out = {};
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out;
  for (const [k, v] of Object.entries(raw)) {
    const n = Number(v);
    if (validId(k) && Number.isInteger(n) && n >= 1 && n <= 99) out[k] = n;
  }
  return out;
};

module.exports = async function handleProductDiscounts(req, res, send, env, request) {
  const origin = env.SUPABASE_URL?.replace(/\/$/, '');
  const secret = env.MEDAR_DB_SECRET_KEY;
  if (!origin || !secret) return send(200, { discounts: {}, persistent: false });

  if (req.method === 'GET') {
    try {
      const r = await request(origin + '/rest/v1/medar_store_settings?select=product_discounts&id=eq.1', {
        method: 'GET',
        headers: { apikey: secret, Authorization: 'Bearer ' + secret, Accept: 'application/json' },
        redirect: 'error',
        signal: AbortSignal.timeout(6500)
      });
      if (!r.ok) return send(200, { discounts: {}, persistent: false });
      const rows = await r.json();
      return send(200, { discounts: sanitize(rows?.[0]?.product_discounts), persistent: true });
    } catch {
      return send(200, { discounts: {}, persistent: false });
    }
  }

  if (req.method === 'PATCH') {
    if (!originsFor(env).has(req.headers.origin) ||
        !/^application\/json(?:;|$)/i.test(req.headers['content-type'] || '')) {
      return send(403, { error: 'origin' });
    }
    let body;
    try {
      body = await readSmallJson(req);
    } catch {
      return send(400, { error: 'input' });
    }
    const productId = body?.productId;
    const rawPct = Number(body?.percent);
    if (!validId(productId) || !Number.isInteger(rawPct) || rawPct < 0 || rawPct > 99) {
      return send(400, { error: 'input' });
    }
    let owner;
    try {
      owner = await ownerFor(req, res, env, request);
    } catch {
      return send(503, { error: 'unavailable' });
    }
    if (!owner || (env.MEDAR_SELLER_IDS || '').split(',').some(id => id.trim() === owner)) {
      return send(403, { error: 'owner' });
    }
    try {
      const curResp = await request(origin + '/rest/v1/medar_store_settings?select=product_discounts&id=eq.1', {
        method: 'GET',
        headers: { apikey: secret, Authorization: 'Bearer ' + secret, Accept: 'application/json' },
        redirect: 'error',
        signal: AbortSignal.timeout(6500)
      });
      if (!curResp.ok) return send(503, { error: 'migration_required' });
      const rows = await curResp.json();
      const map = sanitize(rows?.[0]?.product_discounts);
      if (rawPct === 0) delete map[productId];
      else map[productId] = rawPct;

      const patchResp = await request(origin + '/rest/v1/medar_store_settings?id=eq.1', {
        method: 'PATCH',
        headers: {
          apikey: secret,
          Authorization: 'Bearer ' + secret,
          'Content-Type': 'application/json',
          Accept: 'application/json',
          Prefer: 'return=representation'
        },
        body: JSON.stringify({ product_discounts: map }),
        redirect: 'error',
        signal: AbortSignal.timeout(6500)
      });
      if (!patchResp.ok) return send(503, { error: 'migration_required' });
      const updated = await patchResp.json();
      return send(200, { discounts: sanitize(updated?.[0]?.product_discounts), persistent: true });
    } catch {
      return send(503, { error: 'unavailable' });
    }
  }

  res.setHeader('Allow', 'GET, PATCH');
  return send(405, { error: 'method' });
};
