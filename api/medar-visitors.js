'use strict';
const { createHmac } = require('crypto');
const { staffIdentity } = require('../server/medar-auth');

function kyivDay(date = new Date()) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Europe/Kyiv',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit'
  }).formatToParts(date);
  const byType = Object.fromEntries(parts.map(p => [p.type, p.value]));
  return `${byType.year}-${byType.month}-${byType.day}`;
}

function clientIp(req) {
  const fwd = String(req.headers?.['x-forwarded-for'] || '').split(',')[0].trim();
  const real = String(req.headers?.['x-real-ip'] || '').trim();
  const raw = fwd || real || String(req.socket?.remoteAddress || '').trim();
  return raw.slice(0, 64);
}

function send(res, status, body) {
  res.statusCode = status;
  res.setHeader('Cache-Control', 'private, no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Robots-Tag', 'noindex, nofollow');
  if (body === null) { res.end(); return; }
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.end(JSON.stringify(body));
}

function handlerFactory(deps = {}) {
  const env = deps.env || process.env;
  const fetchImpl = deps.fetch || globalThis.fetch;

  async function rpc(name, body) {
    const base = String(env.SUPABASE_URL || '').replace(/\/+$/, '');
    const key = String(env.MEDAR_DB_SECRET_KEY || env.SUPABASE_SERVICE_ROLE_KEY || '').trim();
    if (!base || !key) throw Object.assign(Error('unconfigured'), { status: 503 });
    const res = await fetchImpl(`${base}/rest/v1/rpc/${name}`, {
      method: 'POST',
      headers: {
        apikey: key,
        Authorization: `Bearer ${key}`,
        'Content-Type': 'application/json',
        Accept: 'application/json'
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(8000)
    });
    if (!res.ok) throw Object.assign(Error('rpc_failed'), { status: res.status });
    const text = await res.text();
    return text ? JSON.parse(text) : null;
  }

  return async function handler(req, res) {
    const method = req.method || 'GET';
    const base = String(env.SUPABASE_URL || '').trim();
    const secret = String(env.MEDAR_DB_SECRET_KEY || env.SUPABASE_SERVICE_ROLE_KEY || '').trim();

    if (method === 'POST') {
      if (!base || !secret) return send(res, 204, null);
      const ip = clientIp(req);
      if (!ip) return send(res, 204, null);
      const day = kyivDay();
      const visitorKey = createHmac('sha256', secret).update(`${day}:${ip}`).digest('hex');
      try {
        await rpc('medar_record_visitor', { p_day: day, p_key: visitorKey });
      } catch {
        // Never disrupt storefront traffic if analytics migration isn't applied yet.
      }
      return send(res, 204, null);
    }

    if (method === 'GET') {
      const identity = await staffIdentity(req, env, fetchImpl);
      if (!identity || !['owner', 'seller'].includes(identity.role)) {
        return send(res, 401, { error: 'unauthorized' });
      }
      if (!base || !secret) return send(res, 503, { error: 'unavailable' });
      const url = new URL(req.url || '/', 'https://medar.local');
      const daysRaw = Number(url.searchParams.get('days') || '7');
      const days = [1, 7, 30].includes(daysRaw) ? daysRaw : 7;
      try {
        const stats = await rpc('medar_visitor_stats', { p_days: days, p_today: kyivDay() });
        return send(res, 200, stats || { days, today: 0, week: 0, month: 0, total: 0, series: [] });
      } catch {
        return send(res, 503, { error: 'unavailable' });
      }
    }

    res.setHeader('Allow', 'GET, POST');
    return send(res, 405, { error: 'method_not_allowed' });
  };
}

module.exports = handlerFactory();
module.exports.handlerFactory = handlerFactory;
