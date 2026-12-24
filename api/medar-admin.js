'use strict';
const {readFileSync} = require('node:fs');
const {join} = require('node:path');
const {originsFor, rolesFor, resolveStaff} = require('../server/medar-access');
const session = require('../server/medar-admin-session');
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

// Diagnostics only: the existing settings and roles validators still decide
// access. Never serialize an environment variable, request, or exception.
function configurationIssues(env) {
  const issues=[];
  const missing=value=>value===undefined||value==='';
  const url=env.SUPABASE_URL,key=env.SUPABASE_PUBLISHABLE_KEY,seal=env.MEDAR_ADMIN_SESSION_KEY;
  if(missing(url))issues.push('SUPABASE_URL missing');
  else if(typeof url!=='string'||!/^https:\/\/[a-z0-9-]+\.supabase\.co\/?$/.test(url))issues.push('SUPABASE_URL invalid_url');
  if(missing(key))issues.push('SUPABASE_PUBLISHABLE_KEY missing');
  else if(typeof key!=='string'||!key.startsWith('sb_publishable_'))issues.push('SUPABASE_PUBLISHABLE_KEY invalid_prefix');
  if(seal!==undefined && (typeof seal!=='string'||!/^[A-Za-z0-9_-]{43}$/.test(seal)||
      Buffer.from(seal,'base64url').toString('base64url')!==seal))issues.push('MEDAR_ADMIN_SESSION_KEY invalid_format');
  const uuid=/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
  const list=value=>typeof value==='string'?value.split(',').map(v=>v.trim().toLowerCase()).filter(Boolean):[];
  const owners=list(env.MEDAR_OWNER_IDS),sellers=list(env.MEDAR_SELLER_IDS);
  if(!owners.length)issues.push('MEDAR_OWNER_IDS missing');
  else if(owners.some(id=>!uuid.test(id)))issues.push('MEDAR_OWNER_IDS invalid_uuid');
  if(sellers.some(id=>!uuid.test(id)))issues.push('MEDAR_SELLER_IDS invalid_uuid');
  else if(sellers.some(id=>owners.includes(id)))issues.push('MEDAR_SELLER_IDS overlaps_owner');
  return issues;
}
function handlerFactory(env = process.env, request = fetch, clock = Date.now, report = msg => console.warn(msg)) {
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
      const operationPanels=renderGifts(stage2Customers(rendered,customersStage2Enabled(env)),env.MEDAR_CRM_GIFTS_DISABLED!=='true');
      return res.end(renderOverview(operationPanels,overviewStage4Enabled(env)));
    }
    const login = (status = 200) => send(status, 'login.html', x => x.replace('__AUTH_ERROR__', status === 200 ? 'hidden' : ''));
    const redirect = () => { res.statusCode = 303; res.setHeader('Location', '/admin.html'); res.end(); };
    try {
      const origins = originsFor(env);
      const roleFor = rolesFor(env);
      const cfg = session.settings(env);
      const configurationUnavailable = () => {
        const issues=configurationIssues(env);
        report('[medar-admin] configuration: '+(issues.length?issues.join('; '):'unavailable'));
        return login(503);
      };
      if (req.method === 'GET') {
        if (!cfg || !roleFor) return configurationUnavailable();
        const identity = await resolveStaff(req,res,env,request,{clock});
        if(identity.error==='missing')return login();
        if(identity.error==='unavailable')return login(503);
        if(identity.error){if(!cfg.sealKey)session.clear(req,res,cfg);return login(401);}
        const {role}=identity;
        const pickup = env.MEDAR_CRM_PICKUP_ENABLED === 'true';
        const contact = env.MEDAR_CONTACT_ENABLED === 'true';
        const pos = env.MEDAR_CHECKOUT_MODE === 'sandbox' && env.MEDAR_CRM_POS_ENABLED === 'true' && env.MEDAR_CRM_POS_DISABLED !== 'true';
        return send(200, 'panel.html', x => connectContactInbox(
          connectPickupOrders(connectInventoryCatalog(connectMedarAi(connectMetrics(x, pickup))), pickup, pos), contact
        ).replace('__MEDAR_SERVER_ROLE__', role).replace('__MEDAR_COMMENTS_ENABLED__', String(Boolean(env.MEDAR_DB_SECRET_KEY?.startsWith('sb_secret_')))));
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
      if (get('action') === 'logout') {
        if(!cfg){session.clear(req,res,cfg);res.setHeader('X-Medar-Session-Cleared','1');return send(503);}
        return send(await session.stop(req,res,cfg,request,clock)?204:503);
      }
      if (!cfg || !roleFor) return configurationUnavailable();
      const email = get('email'), password = get('password');
      if (typeof email !== 'string' || email.length > 254 || !/^[^\s@]+@[^\s@]+$/.test(email) ||
          typeof password !== 'string' || !password.length || password.length > 128) return login(400);
      const attempt = await session.auth(cfg,request,'token?grant_type=password',{body:{email:email.trim(),password}});
      if (attempt.status === 429) return login(429);
      if (attempt.status >= 500) return login(503);
      if (!attempt.ok) return login(401);
      const selected = session.pair(await attempt.json(),Boolean(cfg.sealKey));
      if(!selected?.user.email_confirmed_at || !roleFor(selected.user.id))return login(401);
      session.start(res,cfg,selected,clock);
      return redirect();
    } catch {
      return login(503);
    }
  };
}

module.exports = handlerFactory();
module.exports.handlerFactory = handlerFactory;
