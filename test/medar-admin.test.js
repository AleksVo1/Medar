'use strict';
const assert = require('node:assert/strict');
const {test} = require('node:test');
const {handlerFactory} = require('../api/medar-admin');
const owner = '11111111-1111-4111-8111-111111111111';
const seller = '22222222-2222-4222-8222-222222222222';
const token = 'test.fake.fixture';
const origin = 'https://medar.example';
const env = {SUPABASE_URL:'https://example.supabase.co', SUPABASE_PUBLISHABLE_KEY:'sb_publishable_fixture', MEDAR_OWNER_IDS:owner,MEDAR_SELLER_IDS:seller,MEDAR_ORIGINS:origin};
const user = id => ({id,email_confirmed_at:'2026-12-17'});
const form = {email:'test@example.org',password:'SyntheticPassword1234'};
const cookie = '__Host-medar-session=' + token;

async function run({environment = env,method = 'GET',headers = {},body,respond,report = () => {}} = {}) {
  const out = {headers:{},setHeader(k,v){this.headers[k]=v},end(b=''){this.body=b}};
  await handlerFactory(environment, async (...args) => {
    assert.ok(respond,'unexpected outbound request');
    return respond(...args);
  },Date.now,report)({method,headers,body},out);
  return out;
}
const post = {method:'POST',headers:{origin,'content-type':'application/x-www-form-urlencoded'},body:form};
test('signed-out HTML contains only the real login form, no panel', async () => {
  const r=await run();assert.equal(r.statusCode,200);assert.match(r.body,/name="email"/);assert.match(r.body,/name="password"/);
  assert.doesNotMatch(r.body,/apanel-inv|medar_admin_auth_role/);assert.match(r.headers['Cache-Control'],/no-store/);
});
test('missing config fails closed; password remains untouched', async () => {const r=await run({environment:{}});assert.equal(r.statusCode,503);assert.doesNotMatch(r.body,/apanel-inv/);});
test('pre-auth 503 logs only allowlisted configuration names and categories and does not call Supabase', async () => {
  const baseline=await run({environment:{}});
  for(const [patch,issue] of [
    [{SUPABASE_URL:undefined},'SUPABASE_URL missing'],
    [{SUPABASE_URL:'https://custom.example/secret?token=sensitive'},'SUPABASE_URL invalid_url'],
    [{SUPABASE_PUBLISHABLE_KEY:undefined},'SUPABASE_PUBLISHABLE_KEY missing'],
    [{SUPABASE_PUBLISHABLE_KEY:'sb_secret_do_not_log'},'SUPABASE_PUBLISHABLE_KEY invalid_prefix'],
    [{MEDAR_OWNER_IDS:'  '},'MEDAR_OWNER_IDS missing'],
    [{MEDAR_OWNER_IDS:'secret-owner\nlog-injection'},'MEDAR_OWNER_IDS invalid_uuid'],
    [{MEDAR_SELLER_IDS:'secret-seller'},'MEDAR_SELLER_IDS invalid_uuid'],
    [{MEDAR_SELLER_IDS:owner},'MEDAR_SELLER_IDS overlaps_owner'],
    [{MEDAR_ADMIN_SESSION_KEY:''},'MEDAR_ADMIN_SESSION_KEY invalid_format'],
    [{MEDAR_ADMIN_SESSION_KEY:'a'.repeat(43)},'MEDAR_ADMIN_SESSION_KEY invalid_format']
  ]){
    const environment={...env,...patch}, logs=[];
    let authCalls=0;
    const options={environment,respond:()=>{authCalls++;return new Response('',{status:500});},report:msg=>logs.push(msg)};
    for(const input of [{},post]){
      const r=await run({...input,...options});
      assert.equal(r.statusCode,503);assert.deepEqual(r.headers,baseline.headers);assert.equal(r.body,baseline.body);
    }
    assert.deepEqual(logs,[1,2].map(()=> '[medar-admin] configuration: '+issue));
    assert.equal(authCalls,0);
  }
  const logs=[];
  const r=await run({...post,report:msg=>logs.push(msg),respond:()=>new Response('',{status:500})});
  assert.equal(r.statusCode,503);assert.deepEqual(logs,[]); // not a configuration failure
});
test('owner sign-in sets only a secure HttpOnly cookie and redirects', async () => {
  const r=await run({...post,respond:(url,opts)=>{assert.match(url,/grant_type=password/);assert.deepEqual(JSON.parse(opts.body),form);return Response.json({access_token:token,expires_in:3600,user:user(owner)})}});
  assert.equal(r.statusCode,303);assert.equal(r.headers.Location,'/admin.html');assert.match(r.headers['Set-Cookie'],/Max-Age=900; Path=\/; Secure; HttpOnly; SameSite=Strict/);assert.equal(r.body,'');
});
test('bad password, absent role, and provider rate limit do not create sessions', async () => {
  for(const [status,response] of [[401,new Response('',{status:400})],[401,Response.json({access_token:token,expires_in:300,user:user('unknown')})],[429,new Response('',{status:429})]]){
    const r=await run({...post,respond:()=>response});assert.equal(r.statusCode,status);assert.equal(r.headers['Set-Cookie'],undefined);
  }
});
test('cross-origin POST is rejected without calling Auth', async () => {assert.equal((await run({...post,headers:{...post.headers,origin:'https://other.example'}})).statusCode,403);});
test('owner and seller role come from verified Auth user ID on every GET', async () => {
  for(const [id,role] of [[owner,'owner'],[seller,'seller']]){
    const r=await run({headers:{cookie},respond:(url,opts)=>{assert.match(url,/\/user$/);assert.equal(opts.headers.Authorization,'Bearer '+token);return Response.json(user(id))}});
    assert.equal(r.statusCode,200);assert.match(r.body,new RegExp("role: '"+role+"'"));assert.doesNotMatch(r.body,/auth-pin-input|__MEDAR_SERVER_ROLE__/);
    for (const id of ['ep-site','ep-price','ep-published-photos','ep-product-status','ep-stock-breakdown'])
      assert.equal(r.body.split('id="' + id + '"').length,2);
    assert.match(r.body, /<script src="\/admin-preview\/catalog-admin\.js\?v=photos2" defer><\/script>/);
    assert.match(r.body, /<link rel="stylesheet" href="\/admin-preview\/catalog-stock\.css\?v=photos1">/);
    assert.match(r.body, /p\.ch\.site = document\.getElementById\('ep-site'\)\.checked/);
    assert.match(r.body, /window\.MedarAdminCatalog\?\.open\(id\)/);
  }
});
test('expired or removed account does not receive administrative HTML', async () => {
  for(const response of [new Response('',{status:401}),Response.json(user('removed'))]){const r=await run({headers:{cookie},respond:()=>response});assert.equal(r.statusCode,401);assert.match(r.headers['Set-Cookie'],/Max-Age=0/);assert.doesNotMatch(r.body,/apanel-inv/);}
});
test('logout clears browser cookie without exposing data', async () => {const r=await run({...post,body:{action:'logout'}});assert.equal(r.statusCode,204);assert.match(r.headers['Set-Cookie'],/Max-Age=0/);assert.equal(r.body,'');});

test('stable production domain is accepted when the generated Vercel URL is different', async () => {
  const environment = {...env, MEDAR_ORIGINS:'', VERCEL_ENV:'production',
    VERCEL_URL:'medar-generated.vercel.app', VERCEL_PROJECT_PRODUCTION_URL:'shop.example.org'};
  for (const origin of ['https://medarstore.vercel.app', 'https://shop.example.org', 'https://medar-generated.vercel.app']) {
    const r = await run({...post, environment, headers:{...post.headers,origin},
      respond:()=>Response.json({access_token:token,expires_in:300,user:user(owner)})});
    assert.equal(r.statusCode,303);
  }
});
test('automatic production aliases are not trusted on Preview', async () => {
  const environment = {...env, MEDAR_ORIGINS:'', VERCEL_ENV:'preview',
    VERCEL_URL:'preview.vercel.app', VERCEL_PROJECT_PRODUCTION_URL:'shop.example.org'};
  for (const origin of ['https://medarstore.vercel.app', 'https://shop.example.org']) {
    assert.equal((await run({...post,environment,headers:{...post.headers,origin}})).statusCode,403);
  }
});

test('inbox mounts once under existing customers and preserves orders and staff roles', async () => {
  for (const id of [owner,seller]) {
    const environment = {...env,MEDAR_CONTACT_ENABLED:'true',MEDAR_CRM_PICKUP_ENABLED:'true'};
    const r = await run({environment,headers:{cookie},respond:()=>Response.json(user(id))});
    assert.equal(r.statusCode,200);
    assert.equal(r.body.match(/id="crm-contact-inbox"/g)?.length,1);
    assert.match(r.body, /id="crm-customers"[\s\S]+id="crm-customer-list"[\s\S]+<details id="crm-contact-inbox">[\s\S]+<summary class="font-extrabold">Звернення з сайту<\/summary>/);
    assert.match(r.body, /id="crm-orders-list"/);
    assert.match(r.body, /crm-contact\.js\?v=\d+/);
    assert.match(r.body, /id="crm-contact-card" aria-labelledby="crm-contact-topic" hidden/);
  }
});
test('customers inbox works with pickup off and does not replace the legacy orders table', async () => {
  const r = await run({environment:{...env,MEDAR_CONTACT_ENABLED:'true'},headers:{cookie},respond:()=>Response.json(user(owner))});
  assert.equal(r.statusCode,200);
  assert.match(r.body, /<details id="crm-customers" class="mci-standalone">[\s\S]+<details id="crm-contact-inbox">/);
  assert.match(r.body, /<tbody id="admin-ord-body"/);
  assert.doesNotMatch(r.body, /id="crm-customer-directory"|id="crm-pickups"/);
});
test('contact off and signed-out requests never mount the inbox in admin HTML', async () => {
  for (const r of [
    await run({environment:{...env,MEDAR_CONTACT_ENABLED:'true'}}),
    await run({environment:{...env,MEDAR_CONTACT_ENABLED:'true'},headers:{cookie},respond:()=>Response.json(user('removed'))}),
    await run({environment:{...env,MEDAR_CRM_PICKUP_ENABLED:'true'},headers:{cookie},respond:()=>Response.json(user(owner))})
  ]) {
    assert.doesNotMatch(r.body, /crm-contact-inbox|crm-contact\.js|Звернення з сайту/);
  }
});
