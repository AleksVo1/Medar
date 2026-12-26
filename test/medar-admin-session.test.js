'use strict';

const assert = require('node:assert/strict');
const {test} = require('node:test');
const admin = require('../api/medar-admin').handlerFactory;
const crm = require('../api/medar-cod').handlerFactory;
const contact = require('../api/medar-contact').handlerFactory;
const settings = require('../api/medar-settings').handlerFactory;
const ai = require('../api/medar-ai').handlerFactory;
const blog = require('../api/medar-blog').handlerFactory;
const catalog = require('../api/medar-catalog').handlerFactory;
const products = require('../api/medar-products-admin').handlerFactory;
const staging = require('../api/medar-prom-staging').handlerFactory;

const now = Date.parse('2026-12-19T14:00:00Z');
const minute = 60_000, day = 24 * 60 * minute;
const site = 'https://fixture-shop.example', db = 'https://fixture.supabase.co';
const owner = '11111111-1111-4111-8111-111111111111', seller = '22222222-2222-4222-8222-222222222222';
const fixtureSessionKey = Buffer.alloc(32,22).toString('base64url');
const pass = {email:'fixture@example.invalid', password:'synthetic-password'};
const productionHeaders={host:'medarstore.vercel.app',origin:'https://medarstore.vercel.app'};
const ownerOnly=['payment','promo','delivery','ai','blog','moderation','products','staging'];
const routes = new Map([
  ['admin', [admin, '/api/medar-admin']],
  ['orders', [crm, '/api/medar-cod?action=orders']],
  ['inbox', [contact, '/api/medar-contact?action=inbox']],
  ['pos', [crm, '/api/medar-cod?action=pos-status']],
  ['customers', [crm, '/api/medar-cod?action=crm-customers-status']],
  ['gifts', [crm, '/api/medar-cod?action=gift-status']],
  ['overview', [crm, '/api/medar-cod?action=overview']],
  ['payment', [settings, '/api/medar-settings?section=payment']],
  ['promo', [settings, '/api/medar-settings?section=promo']],
  ['delivery', [settings, '/api/medar-settings',{'content-type':'application/json'}]],
  ['ai', [ai, '/api/medar-ai',productionHeaders]],
  ['blog', [blog, '/api/medar-blog?mode=admin']],
  ['moderation', [catalog, '/api/medar-catalog?action=moderation']],
  ['products', [products, '/api/medar-products-admin',productionHeaders]],
  ['staging', [staging, '/api/medar-prom-staging?action=latest',productionHeaders]]
]);

function headers(resp,name) {
  const result=resp.headers[name.toLowerCase()];
  return Array.isArray(result)?result:result?[result]:[];
}
function maxAge(raw) {
  const match=raw.match(/(?:^|;\s*)Max-Age=(\d+)(?:;|$)/i);
  return match ? Number(match[1]) : null;
}

function fixture(t) {
  t.mock.timers.enable({apis:['Date'],now});
  let serial=0, identity=owner, confirmed=true, refreshStatus=200, userStatus=200;
  const access=new Map(), refresh=new Set(), jar=new Map(), calls=[], refreshFixtures=[];
  const env={
    SUPABASE_URL:db, SUPABASE_PUBLISHABLE_KEY:'sb_publishable_fixture',
    MEDAR_DB_SECRET_KEY:'sb_secret_fixture', MEDAR_ORIGINS:site,
    MEDAR_COD_TEST_ORIGIN:site, MEDAR_CHECKOUT_MODE:'sandbox',
    MEDAR_CRM_PICKUP_ENABLED:'true', MEDAR_CONTACT_ENABLED:'true',MEDAR_CRM_OVERVIEW_ENABLED:'true',
    MEDAR_OWNER_IDS:owner, MEDAR_SELLER_IDS:seller, MEDAR_ADMIN_SESSION_KEY:fixtureSessionKey, VERCEL_ENV:'production'
  };
  const user = () => ({id:identity,email_confirmed_at:confirmed?'2026-12-17T00:00:00Z':null});
  const issue = () => {
    const sec=Math.floor(Date.now()/1000), exp=sec+900;
    const encode = x => Buffer.from(JSON.stringify(x)).toString('base64url');
    const value = encode({typ:'JWT'})+'.'+encode({sub:identity,iat:sec,exp})+'.fixture'+(++serial);
    const next = 'synthetic-refresh-token-'+serial;
    access.set(value,exp*1000);refresh.add(next);refreshFixtures.push(next);
    return {access_token:value,refresh_token:next,expires_in:900,expires_at:exp,token_type:'bearer',user:user()};
  };
  async function request(raw,opts={}) {
    const url=new URL(raw), path=url.pathname, body=opts.body&&JSON.parse(opts.body);
    const auth=new Headers(opts.headers);
    assert.equal(url.origin,db,'fixture never fetches real services');
    const kind=path==='/auth/v1/token'?url.searchParams.get('grant_type'):
      path==='/auth/v1/user'?'user':path==='/auth/v1/logout'?'logout':path;
    calls.push({kind, body, auth:auth.get('authorization')});
    switch(kind) {
      case 'password':
        assert.deepEqual(body,pass);
        return Response.json(issue());
      case 'refresh_token':
        if (refreshStatus!==200) return Response.json({error:'fixture refresh rejected'},{status:refreshStatus});
        if (!refresh.delete(body?.refresh_token)) return Response.json({error:'invalid refresh fixture'},{status:400});
        return Response.json(issue());
      case 'user': {
        if (userStatus!==200) return Response.json({error:'fixture identity unavailable'},{status:userStatus});
        const token=auth.get('authorization')?.replace(/^Bearer /,'');
        if (!access.has(token)||access.get(token)<=Date.now())return new Response(null,{status:401});
        return Response.json(user());
      }
      case 'logout':
        assert.equal(url.searchParams.get('scope'),'local');
        assert.match(auth.get('authorization')||'',/^Bearer /);
        refresh.clear();access.clear();return new Response(null,{status:204});
      case '/rest/v1/rpc/medar_cod_pickup_list_v1': return Response.json({orders:[],nextBefore:null});
      case '/rest/v1/rpc/medar_contact_inbox_v2': return Response.json({inquiries:[],nextBefore:null,counts:{new:0,done:0}});
      case '/rest/v1/rpc/medar_cod_overview_v1': return Response.json({
        mode:'sandbox',range:{days:1,startDay:'2026-12-19',endDay:'2026-12-19',
          startsAt:'2026-12-18T22:00:00Z',endsBefore:'2026-12-19T22:00:00Z',timeZone:'Europe/Kyiv'},
        webCreated:{pickupCount:0,cardCount:0,deliveryCount:0,orderCount:0},
        channels:{issuedPickupCount:0,recordedPosCount:0},
        attention:{newPickupCount:0,readyPickupCount:0,pendingReviewCount:body?.p_owner?0:null},
        popular:[],realRevenueMinor:null,realProfitMinor:null
      });
      case '/rest/v1/medar_payment_settings': return Response.json([{mode:'off',revision:1}]);
      case '/rest/v1/medar_payment_credentials': return Response.json([{provider:'rozetkapay',revision:1,envelope:null}]);
      case '/rest/v1/medar_promo_settings': return Response.json([{enabled:false,code:'',percent:10,revision:1}]);
      case '/rest/v1/medar_store_settings': return Response.json([body]);
      case '/rest/v1/medar_blog_articles':
      case '/rest/v1/medar_product_comments':
      case '/rest/v1/medar_prom_import_batches': return Response.json([]);
      case '/rest/v1/rpc/medar_products_admin_list_v2': return Response.json({products:[],categories:[]});
      default: throw Error('unexpected fixture request '+kind);
    }
  }
  const cookieHeader=()=>[...jar].filter(([,cookie])=>cookie.until>Date.now())
    .map(([k,cookie])=>k+'='+cookie.value).join('; ');
  function save(resp) {
    for (const raw of headers(resp,'set-cookie')) {
      const part=raw.split(';',1)[0], eq=part.indexOf('='), k=part.slice(0,eq), v=part.slice(eq+1);
      const age=maxAge(raw);
      if (!v||age===0)jar.delete(k);else jar.set(k,{value:v,until:age===null?Infinity:Date.now()+age*1000});
    }
  }
  async function hit(route,options={}) {
    const [factory,url,routeHeaders={}]=routes.get(route);
    const method=options.method||(route==='delivery'?'PATCH':'GET');
    const body=options.body||(route==='delivery'?{revision:1,delivery:{pickup:true,novaposhta:false,ukrposhta:false}}:undefined);
    const cookie=Object.hasOwn(options,'cookie')?options.cookie:cookieHeader();
    const out={headers:{},setHeader(k,v){this.headers[k.toLowerCase()]=v;},
      getHeader(k){return this.headers[k.toLowerCase()];},end(body=''){this.body=body;}};
    await factory(env,request)({method,url,body,headers:{
      host:new URL(site).host,origin:site,'sec-fetch-site':'same-origin',...(cookie?{cookie}:{}),
      ...(options.method==='POST'?{'content-type':'application/x-www-form-urlencoded'}:{}),
      ...routeHeaders,...options.headers
    }},out);
    if (options.save!==false)save(out);
    return out;
  }
  return {env,calls,issue,hit,cookieHeader,refreshFixtures,
    login:()=>hit('admin',{method:'POST',body:pass}),
    logout:()=>hit('admin',{method:'POST',body:{action:'logout'}}),
    at:ticks=>t.mock.timers.setTime(now+ticks),
    actAs:(id,emailConfirmed=true)=>{identity=id;confirmed=emailConfirmed;},
    refreshFailure:status=>{refreshStatus=status;},
    userFailure:status=>{userStatus=status;}
  };
}

function verifyPrivateCookies(result) {
  const set=headers(result,'set-cookie');
  assert.ok(set.length,'expected one or more private session cookies');
  for (const c of set) {
    assert.match(c,/^__Host-/);
    for (const attr of [/;\s*HttpOnly(?:;|$)/i,/;\s*Secure(?:;|$)/i,/;\s*Path=\/(?:;|$)/i,/;\s*SameSite=Strict(?:;|$)/i])assert.match(c,attr);
    assert.doesNotMatch(c,/;\s*Domain=/i);
  }
  return set;
}

test('valid login has a private refreshable session bounded to 24 hours, not a day-long access JWT',async t=>{
  const f=fixture(t), login=await f.login();
  assert.equal(login.statusCode,303);
  assert.equal(headers(login,'location')[0],'/admin.html');
  const set=verifyPrivateCookies(login);
  assert.ok(set.some(c=>maxAge(c)===86_400),'browser must be able to keep the session for 24 hours');
  assert.ok(set.every(c=>maxAge(c)<=86_400));
  assert.ok(set.some(c=>c.startsWith('__Host-medar-access=')&&maxAge(c)<=900));
  for (const token of f.refreshFixtures)assert.ok(set.every(c=>!c.includes(token)),'raw refresh secret must not be sent to the browser');
  const panel=await f.hit('admin');
  assert.equal(panel.statusCode,200);assert.match(panel.body,/id="workspace"/);
  for (const token of f.refreshFixtures)assert.ok(!JSON.stringify([login.body,headers(login,'location'),panel.body]).includes(token));
  assert.ok(!f.calls.some(c=>c.kind==='refresh_token'),'fresh access credential should not need renewal');
});

test('expired short access renews on actual admin and protected API reads, but not past initial 24h',async t=>{
  const f=fixture(t);
  assert.equal((await f.login()).statusCode,303);
  for (const [route,time] of [['orders',16*minute],['inbox',35*minute],['payment',54*minute],['admin',day-1_000]]) {
    f.at(time);
    const start=f.calls.length;
    assert.ok(!f.cookieHeader().includes('__Host-medar-access='));
    const res=await f.hit(route);
    assert.equal(res.statusCode,200,route);
    const cookies=verifyPrivateCookies(res);
    assert.ok(cookies.every(c=>maxAge(c)<=Math.ceil((day-time)/1000)),route+' extended the absolute limit');
    assert.ok(!cookies.some(c=>c.startsWith('__Host-medar-anchor=')),route+' must preserve the original anchor');
    assert.ok(f.calls.slice(start).some(c=>c.kind==='refresh_token'),route+' did not renew expired access');
    assert.ok(f.calls.slice(start).some(c=>c.kind==='user'),route+' did not recheck membership');
    for (const token of f.refreshFixtures)assert.ok(!String(res.body).includes(token),route);
  }
  const lastCookie=f.cookieHeader();
  f.at(day);
  const start=f.calls.length;
  for (const route of routes.keys()) {
    const res=await f.hit(route,{cookie:lastCookie,save:false});
    if (route==='admin')assert.doesNotMatch(res.body,/id="workspace"/);
    else assert.ok([401,403].includes(res.statusCode),route);
  }
  assert.ok(!f.calls.slice(start).some(c=>c.kind==='refresh_token'||c.kind.startsWith('/rest/')),
    'expired session cannot be renewed or access protected data');
});

test('staff membership is rechecked and seller cannot perform owner-only access after renewal',async t=>{
  const f=fixture(t);
  f.actAs(seller);
  assert.equal((await f.login()).statusCode,303);
  f.at(16*minute);
  const res=await f.hit('orders');
  assert.equal(res.statusCode,200);
  for (const route of ownerOnly) {
    const start=f.calls.length;
    const denied=await f.hit(route);
    assert.ok([401,403].includes(denied.statusCode),route+' not restricted to owner');
    assert.ok(!f.calls.slice(start).some(c=>c.kind.startsWith('/rest/')),route);
  }
  for(const route of ['orders','inbox','pos','customers','gifts','overview']) {
    const start=f.calls.length;
    assert.equal((await f.hit(route)).statusCode,200,route);
    assert.ok(f.calls.slice(start).some(c=>c.kind==='user'),route);
  }
  f.env.MEDAR_SELLER_IDS='';
  for(const route of ['orders','inbox','pos','customers','gifts','overview']) {
    const start=f.calls.length;
    const result=await f.hit(route,{cookie:f.cookieHeader(),save:false});
    assert.ok([401,403].includes(result.statusCode),route);
    assert.ok(!f.calls.slice(start).some(c=>c.kind.startsWith('/rest/')),route);
  }
  assert.doesNotMatch((await f.hit('admin')).body,/id="workspace"/);
});

test('same-site logout clears all session cookies and locally signs out at the provider',async t=>{
  const f=fixture(t);
  assert.equal((await f.login()).statusCode,303);
  const signout=await f.logout();
  assert.equal(signout.statusCode,204);
  const cleared=verifyPrivateCookies(signout);
  for (const name of ['__Host-medar-access','__Host-medar-anchor','__Host-medar-credentials'])
    assert.ok(cleared.some(c=>c.startsWith(name+'=')));
  assert.ok(headers(signout,'set-cookie').every(c=>maxAge(c)===0));
  assert.ok(f.calls.some(c=>c.kind==='logout'));
  assert.equal(f.cookieHeader(),'');
  assert.doesNotMatch((await f.hit('admin')).body,/id="workspace"/);
  assert.equal((await f.hit('orders')).statusCode,401);
});

test('legacy access is not upgraded in-place when the 24h rollout turns on',async t=>{
  const f=fixture(t);
  const key=f.env.MEDAR_ADMIN_SESSION_KEY;
  delete f.env.MEDAR_ADMIN_SESSION_KEY;
  const old=await f.login();
  assert.equal(old.statusCode,303);
  const legacyHeader=f.cookieHeader();
  assert.ok(legacyHeader.startsWith('__Host-medar-session='));
  assert.match((await f.hit('admin')).body,/id="workspace"/);
  assert.equal((await f.hit('orders')).statusCode,200);
  f.env.MEDAR_ADMIN_SESSION_KEY=key;
  const start=f.calls.length;
  assert.doesNotMatch((await f.hit('admin',{cookie:legacyHeader,save:false})).body,/id="workspace"/);
  assert.equal((await f.hit('orders',{cookie:legacyHeader,save:false})).statusCode,401);
  assert.ok(!f.calls.slice(start).some(c=>c.kind==='refresh_token'||c.kind.startsWith('/rest/')));
  assert.equal((await f.login()).statusCode,303);
  assert.match((await f.hit('admin')).body,/id="workspace"/);
});

test('24-hour mode is opt-in; a missing key retains the previous short sign-in lease',async t=>{
  const f=fixture(t);
  delete f.env.MEDAR_ADMIN_SESSION_KEY;
  const signed=await f.login();
  assert.equal(signed.statusCode,303);
  const set=verifyPrivateCookies(signed);
  assert.equal(set.filter(c=>maxAge(c)>0).length,1);
  assert.ok(set.some(c=>c.startsWith('__Host-medar-session=')&&maxAge(c)===900));
  assert.equal(maxAge(set.find(c=>maxAge(c)>0)),900);
  f.at(16*minute);
  assert.doesNotMatch((await f.hit('admin')).body,/id="workspace"/);
  assert.ok(!f.calls.some(c=>c.kind==='refresh_token'));
});

test('a transient renewal outage is retryable without extending the session; permanent denial needs login',async t=>{
  const f=fixture(t);
  assert.equal((await f.login()).statusCode,303);
  f.at(16*minute);
  const cookies=f.cookieHeader();
  f.refreshFailure(503);
  assert.equal((await f.hit('admin')).statusCode,503);
  assert.equal(f.cookieHeader(),cookies);
  f.refreshFailure(400);
  const denied=await f.hit('admin');
  assert.doesNotMatch(denied.body,/id="workspace"/);
  assert.equal(f.cookieHeader(),'');
});

test('a misconfigured opt-in key never issues a success cookie',async t=>{
  const f=fixture(t);
  f.env.MEDAR_ADMIN_SESSION_KEY='invalid-fixture-key';
  const invalid=await f.login();
  assert.equal(invalid.statusCode,503);
  assert.equal(f.cookieHeader(),'');
  assert.equal(f.calls.length,0);
});

test('all owner-only handlers retain authorization for an established renewed operator session',async t=>{
  const f=fixture(t);
  assert.equal((await f.login()).statusCode,303);
  f.at(16*minute);
  for (const route of ownerOnly) {
    const from=f.calls.length;
    const result=await f.hit(route);
    assert.equal(result.statusCode,200,route+' '+result.body);
    assert.ok(f.calls.slice(from).some(c=>c.kind==='user'),route+' did not verify staff identity');
    for (const token of f.refreshFixtures)assert.ok(!String(result.body).includes(token),route);
  }
});
