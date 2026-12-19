'use strict';
const {readFileSync} = require('node:fs');
const {join} = require('node:path');
const {originsFor, readToken} = require('../server/medar-access');
const connectInventoryCatalog = require('../server/medar-admin-catalog-panel');
const connectMedarAi = require('../server/medar-ai-panel');
const connectPickupOrders = require('../server/medar-admin-orders-panel');
const connectMetrics = require('../server/medar-admin-metrics-panel');
const connectContactInbox = require('../server/medar-admin-contact-panel');
const stage2Customers = require('../server/medar-admin-customers-panel');
const {customersStage2Enabled} = require('../server/medar-customers-rollout');
const renderGifts = require('../server/medar-admin-gifts-panel');
const {giftsStage3Enabled} = require('../server/medar-gifts-rollout');
const renderOverview = require('../server/medar-admin-overview-panel');
const {overviewStage4Enabled} = require('../server/medar-overview-rollout');
const root = join(__dirname, '..', '.github', 'medar-private');
const SESSION = '__Host-medar-session';
const tokenPattern = /^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/;
const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

function handlerFactory(env = process.env, request = fetch) {
  const warned = new Set();
  function warnOnce(reason) {
    if (warned.has(reason)) return;
    warned.add(reason);
    try { console.warn('[medar-admin]', reason); } catch { /* Logging cannot affect access. */ }
  }
  return async (req, res) => {
    res.setHeader('Cache-Control', 'private, no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Content-Security-Policy', "frame-ancestors 'none'; form-action 'self'; base-uri 'none'");
    res.setHeader('Referrer-Policy', 'same-origin');
    res.setHeader('X-Robots-Tag', 'noindex, nofollow');
    function send(status, page, replace = x => x) {
      res.statusCode = status;
      res.setHeader('Content-Type', 'text/html; charset=utf-8');
      if (!page) return res.end();
      const rendered=replace(readFileSync(join(root,page),'utf8'));
      if(page!=='panel.html')return res.end(rendered);
      const operationPanels=renderGifts(stage2Customers(rendered,customersStage2Enabled(env)),giftsStage3Enabled(env));
      return res.end(renderOverview(operationPanels,overviewStage4Enabled(env)));
    }
    const login = (status = 200) => send(status, 'login.html', x => x.replace('__AUTH_ERROR__', status === 200 ? 'hidden' : ''));
    const cookie = (val, maxAge) => res.setHeader('Set-Cookie', `${SESSION}=${val}; Max-Age=${maxAge}; Path=/; Secure; HttpOnly; SameSite=Strict`);
    const redirect = () => { res.statusCode = 303; res.setHeader('Location', '/admin.html'); res.end(); };
    let stage = 'configuration';
    try {
      const origins = originsFor(env);
      const owner = (env.MEDAR_OWNER_IDS || '').split(',').map(x => x.trim()).filter(Boolean);
      const sellers = (env.MEDAR_SELLER_IDS || '').split(',').map(x => x.trim()).filter(Boolean);
      const roleFor = id => owner.includes(id) ? 'owner' : sellers.includes(id) ? 'seller' : null;
      const url = (env.SUPABASE_URL || '').replace(/\/$/, '');
      const key = env.SUPABASE_PUBLISHABLE_KEY;
      if (!/^https:\/\/[a-z0-9-]+\.supabase\.co$/.test(url) || !key?.startsWith('sb_publishable_') ||
          !owner.length || [...owner, ...sellers].some(x => !uuid.test(x)) || owner.some(x => sellers.includes(x))) {
        if (!/^https:\/\/[a-z0-9-]+\.supabase\.co$/.test(url)) warnOnce('configuration: SUPABASE_URL invalid_or_missing');
        if (typeof key !== 'string' || !key.startsWith('sb_publishable_')) warnOnce('configuration: SUPABASE_PUBLISHABLE_KEY invalid_or_missing');
        if (!owner.length) warnOnce('configuration: MEDAR_OWNER_IDS missing');
        if (owner.some(x => !uuid.test(x))) warnOnce('configuration: MEDAR_OWNER_IDS invalid_uuid');
        if (sellers.some(x => !uuid.test(x))) warnOnce('configuration: MEDAR_SELLER_IDS invalid_uuid');
        if (owner.some(x => sellers.includes(x))) warnOnce('configuration: MEDAR_OWNER_IDS/MEDAR_SELLER_IDS overlap');
        return login(503);
      }
      stage = 'session';
      const auth = (path, token, body) => request(url + '/auth/v1/' + path, {
        method: body ? 'POST' : 'GET',
        headers: {apikey:key, ...(token ? {Authorization:'Bearer ' + token} : {}), ...(body ? {'content-type':'application/json'} : {})},
        body: body ? JSON.stringify(body) : undefined, redirect:'error', signal:AbortSignal.timeout(6000)
      });
      if (req.method === 'GET') {
        const token = readToken(req);
        if (!token) return login();
        const check = await auth('user', token);
        if (check.status >= 500 || check.status === 429) return login(503);
        const user = check.ok ? await check.json() : null;
        const role = user?.email_confirmed_at && roleFor(user.id);
        if (!role) { cookie('', 0); return login(401); }
        const pickup = env.MEDAR_CRM_PICKUP_ENABLED === 'true';
        const contact = env.MEDAR_CONTACT_ENABLED === 'true';
        const pos = env.MEDAR_CHECKOUT_MODE === 'sandbox' && env.MEDAR_CRM_POS_ENABLED === 'true' && env.MEDAR_CRM_POS_DISABLED !== 'true';
        stage = 'render-panel';
        return send(200, 'panel.html', x => connectContactInbox(
          connectPickupOrders(connectInventoryCatalog(connectMedarAi(connectMetrics(x, pickup))), pickup, pos), contact
        ).replace('__MEDAR_SERVER_ROLE__', role).replace('__MEDAR_COMMENTS_ENABLED__', String(Boolean(env.MEDAR_DB_SECRET_KEY?.startsWith('sb_secret_')))));
      }
      if (req.method !== 'POST') { res.setHeader('Allow', 'GET, POST'); return send(405); }
      if (!origins.has(req.headers.origin) || !/^application\/x-www-form-urlencoded(?:;|$)/i.test(req.headers['content-type'] || '')) return send(403);
      stage = 'sign-in';
      // Vercel may preparse form bodies. Support its object, raw string, or a normal Node request.
      let payload = req.body;
      if (payload == null) {
        let size = 0, chunks = [];
        for await (const c of req) {
          size += Buffer.byteLength(c);
          if (size > 2048) return send(413);
          chunks.push(Buffer.from(c));
        }
        payload = Buffer.concat(chunks).toString('utf8');
      }
      const data = typeof payload === 'string' ? new URLSearchParams(payload) : payload;
      const get = key => data instanceof URLSearchParams ? (data.getAll(key).length === 1 ? data.get(key) : null) : data?.[key];
      if (get('action') === 'logout') { cookie('', 0); return send(204); }
      const email = get('email'), password = get('password');
      if (typeof email !== 'string' || email.length > 254 || !/^[^\s@]+@[^\s@]+$/.test(email) ||
          typeof password !== 'string' || !password.length || password.length > 128) return login(400);
      const attempt = await auth('token?grant_type=password', null, {email:email.trim(), password});
      if (attempt.status === 429) return login(429);
      if (attempt.status >= 500) return login(503);
      if (!attempt.ok) return login(401);
      const {access_token: token, expires_in: expiry, user} = await attempt.json();
      if (!user?.email_confirmed_at || !roleFor(user.id) || typeof token !== 'string' || token.length > 3500 ||
          !tokenPattern.test(token) || !Number.isInteger(expiry) || expiry <= 0) return login(401);
      cookie(token, Math.min(expiry, 900));
      return redirect();
    } catch {
      warnOnce('unexpected: ' + stage);
      return login(503);
    }
  };
}

module.exports = handlerFactory();
module.exports.handlerFactory = handlerFactory;
