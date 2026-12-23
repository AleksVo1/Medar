'use strict';
const { originsFor, ownerFor } = require('./medar-access');
const { readJsonSource, parseJsonSource } = require('./medar-json-body');

const MAX_BODY_BYTES = 1024 * 1024; // 1 MB JSON ceiling for compressed Retina data URIs
const validLogoUrl = v => {
  if (v === null || v === '') return true;
  if (typeof v !== 'string' || v.length > 900000) return false;
  if (/^https:\/\/[^\s"'<>]+$/i.test(v)) return true;
  if (/^\.?\/assets\/[A-Za-z0-9_./%-]+(?:\?[A-Za-z0-9_=&-]+)?$/.test(v)) return true;
  if (/^data:image\/(png|jpeg|jpg|webp|svg\+xml|gif);base64,[A-Za-z0-9+/=]+$/i.test(v)) return true;
  return false;
};

module.exports = async function handleBranding(req, res, send, env, request) {
  const origin = env.SUPABASE_URL?.replace(/\/$/, '');
  const secret = env.MEDAR_DB_SECRET_KEY;

  if (req.method === 'GET') {
    if (!origin || !secret) return send(200, { logoUrl: null, persistent: false });
    try {
      const r = await request(origin + '/rest/v1/medar_store_settings?select=logo_url&id=eq.1', {
        method: 'GET',
        headers: { apikey: secret, Accept: 'application/json' },
        redirect: 'error',
        signal: AbortSignal.timeout(6500)
      });
      if (!r.ok) return send(200, { logoUrl: null, persistent: false });
      const rows = await r.json();
      const logoUrl = typeof rows?.[0]?.logo_url === 'string' && rows[0].logo_url.trim() ? rows[0].logo_url.trim() : null;
      return send(200, { logoUrl, persistent: true });
    } catch {
      return send(200, { logoUrl: null, persistent: false });
    }
  }

  if (req.method === 'PATCH') {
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
      return send(400, { error: 'size_or_input' });
    }
    const logoUrl = body?.logoUrl === undefined ? null : (typeof body.logoUrl === 'string' ? body.logoUrl.trim() : body.logoUrl);
    if (!validLogoUrl(logoUrl)) return send(400, { error: 'invalid_logo_url' });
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
        body: JSON.stringify({ logo_url: logoUrl || null }),
        redirect: 'error',
        signal: AbortSignal.timeout(6500)
      });
      if (!r.ok) return send(503, { error: 'migration_required', status: r.status });
      const updated = await r.json();
      const saved = typeof updated?.[0]?.logo_url === 'string' && updated[0].logo_url.trim() ? updated[0].logo_url.trim() : null;
      return send(200, { ok: true, logoUrl: saved, persistent: true });
    } catch {
      return send(503, { error: 'unavailable' });
    }
  }

  res.setHeader('Allow', 'GET, PATCH');
  return send(405, { error: 'method' });
};
