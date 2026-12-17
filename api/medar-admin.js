'use strict';
const {readFileSync} = require('node:fs');
const {join} = require('node:path');
const root = join(__dirname, '..', '.github', 'medar-private');
const SESSION = '__Host-medar-session';
const tokenPattern = /^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/;
const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

function handlerFactory(env = process.env, request = fetch) {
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
      return res.end(replace(readFileSync(join(root, page), 'utf8')));
    }
    const login = (status = 200) => send(status, 'login.html', x => x.replace('__AUTH_ERROR__', status === 200 ? 'hidden' : ''));
    const cookie = (val, maxAge) => res.setHeader('Set-Cookie', `${SESSION}=${val}; Max-Age=${maxAge}; Path=/; Secure; HttpOnly; SameSite=Strict`);
    const redirect = () => { res.statusCode = 303; res.setHeader('Location', '/admin.html'); res.end(); };
    const readToken = () => {
      const hits = (req.headers.cookie || '').split(';').map(x => x.trim()).filter(x => x.startsWith(SESSION + '='));
      const token = hits.length === 1 ? hits[0].slice(SESSION.length + 1) : '';
      return token.length <= 3500 && tokenPattern.test(token) ? token : '';
    };
    try {
      const origins = new Set((env.MEDAR_ORIGINS || '').split(',').map(x => x.trim()).filter(Boolean));
      if (env.VERCEL_URL) origins.add('https://' + env.VERCEL_URL);
      // The generated deployment URL can differ from the project's public alias.
      // Vercel exposes the production alias on Preview too; trust it only in production.
      if (env.VERCEL_ENV === 'production' || env.VERCEL_TARGET_ENV === 'production') {
        origins.add('https://medarstore.vercel.app');
        if (env.VERCEL_PROJECT_PRODUCTION_URL) {
          origins.add('https://' + env.VERCEL_PROJECT_PRODUCTION_URL);
        }
      }
      const owner = (env.MEDAR_OWNER_IDS || '').split(',').map(x => x.trim()).filter(Boolean);
      const sellers = (env.MEDAR_SELLER_IDS || '').split(',').map(x => x.trim()).filter(Boolean);
      const roleFor = id => owner.includes(id) ? 'owner' : sellers.includes(id) ? 'seller' : null;
      const url = (env.SUPABASE_URL || '').replace(/\/$/, '');
      const key = env.SUPABASE_PUBLISHABLE_KEY;
      if (!/^https:\/\/[a-z0-9-]+\.supabase\.co$/.test(url) || !key?.startsWith('sb_publishable_') ||
          !owner.length || [...owner, ...sellers].some(x => !uuid.test(x)) || owner.some(x => sellers.includes(x))) return login(503);
      const auth = (path, token, body) => request(url + '/auth/v1/' + path, {
        method: body ? 'POST' : 'GET',
        headers: {apikey:key, ...(token ? {Authorization:'Bearer ' + token} : {}), ...(body ? {'content-type':'application/json'} : {})},
        body: body ? JSON.stringify(body) : undefined, redirect:'error', signal:AbortSignal.timeout(6000)
      });
      if (req.method === 'GET') {
        const token = readToken();
        if (!token) return login();
        const check = await auth('user', token);
        if (check.status >= 500 || check.status === 429) return login(503);
        const user = check.ok ? await check.json() : null;
        const role = user?.email_confirmed_at && roleFor(user.id);
        if (!role) { cookie('', 0); return login(401); }
        return send(200, 'panel.html', x => x.replace('__MEDAR_SERVER_ROLE__', role));
      }
      if (req.method !== 'POST') { res.setHeader('Allow', 'GET, POST'); return send(405); }
      if (!origins.has(req.headers.origin) || !/^application\/x-www-form-urlencoded(?:;|$)/i.test(req.headers['content-type'] || '')) return send(403);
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
      return login(503);
    }
  };
}

module.exports = handlerFactory();
module.exports.handlerFactory = handlerFactory;
