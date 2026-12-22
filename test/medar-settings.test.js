'use strict';
const {test} = require('node:test');
const assert = require('node:assert/strict');
const settings = require('../api/medar-settings');
const directory = require('../api/medar-delivery');
const feeds = require('../admin-preview/feeds');

const origin = 'https://test.example.org';
const env = {
  MEDAR_ORIGINS:origin, SUPABASE_URL:'https://fixture.supabase.co',
  SUPABASE_PUBLISHABLE_KEY:'sb_publishable_fixture', MEDAR_DB_SECRET_KEY:'sb_secret_fixture',
  MEDAR_OWNER_IDS:'11111111-1111-4111-8111-111111111111',
  MEDAR_NP_API_KEY:'np-fixture', MEDAR_UP_TOKEN:'up-fixture'
};
const headers = {origin, 'content-type':'application/json', cookie:'__Host-medar-session=a.b.c'};
const submit = {revision:4,delivery:{novaposhta:true,ukrposhta:true,pickup:false}};
const owner = {id:env.MEDAR_OWNER_IDS,email_confirmed_at:'2026-12-17'};
async function exercise(route, req, respond, config = env) {
  const res = {headers:{},setHeader(k,v){this.headers[k]=v;},end(s){this.data=JSON.parse(s);}};
  const calls = [];
  const request = async (url,opts) => {
    calls.push({url:new URL(url),opts});
    return respond(calls.length);
  };
  await route.handlerFactory(config,request)({headers,...req},res);
  return {code:res.statusCode,data:res.data,calls,headers:res.headers};
}
const patch = (body = submit) => ({method:'PATCH',body});
const lookup = body => ({method:'POST',body});
test('public settings return only delivery and revision, no cache or secrets', async () => {
  const res = await exercise(settings,{method:'GET',headers:{}},
    () => Response.json([{...submit.delivery,revision:4,internal:'private'}]));
  assert.equal(res.code,200);
  assert.deepEqual(res.data,submit);
  assert.equal(res.headers['Cache-Control'],'no-store');
  assert.equal(res.calls[0].url.searchParams.get('id'),'eq.1');
});
test('settings never report default success on database errors or missing singleton', async () => {
  for (const result of [new Response('secret details',{status:403}),Response.json([]),Response.json([{...submit.delivery,revision:-1}])]) {
    const res = await exercise(settings,{method:'GET'},()=>result);
    assert.equal(res.code,503);assert.deepEqual(res.data,{error:'unavailable'});
  }
});
test('settings save uses server owner and atomic compare-and-swap', async () => {
  const updated = {...submit.delivery,revision:5};
  const res = await exercise(settings,patch(JSON.stringify(submit)),n=>Response.json(n===1?owner:[updated]));
  assert.equal(res.code,200);
  assert.deepEqual(res.data,{...submit,revision:5});
  assert.equal(res.calls[0].url.pathname,'/auth/v1/user');
  const db = res.calls[1];
  assert.equal(db.url.searchParams.get('revision'),'eq.4');
  assert.deepEqual(JSON.parse(db.opts.body),updated);
  assert.equal(db.opts.redirect,'error');
  assert.equal((await exercise(settings,patch(),n=>Response.json(n===1?owner:[]))).code,409);
});
test('invalid shape, empty delivery, nonboolean, wrong method, cross-origin and oversized requests do not reach providers', async () => {
  for (const req of [
    patch({...submit,role:'owner'}),patch({...submit,revision:0}),patch({delivery:{},revision:1}),
    patch({...submit,delivery:{...submit.delivery,extra:true}}),
    patch({...submit,delivery:{...submit.delivery,pickup:'1'}}),
    patch({...submit,delivery:{novaposhta:false,ukrposhta:false,pickup:false}}),
    {...patch(),headers:{...headers,origin:'https://elsewhere.example'}},
    {...patch(),headers:{...headers,'content-type':'text/plain'}},
    {...patch(),headers:{...headers,'content-length':'1025'}},
    {...patch(),method:'PUT'}
  ]) {
    const res=await exercise(settings,req);assert.ok(res.code>=400 && res.code<500);assert.equal(res.calls.length,0);
  }
});
test('unconfirmed account, seller or lost session cannot change delivery', async () => {
  for (const user of [{...owner,email_confirmed_at:null},{...owner,id:'22222222-2222-4222-8222-222222222222'}]) {
    const res=await exercise(settings,patch(),()=>Response.json(user));
    assert.equal(res.code,403);assert.equal(res.calls.length,1);
  }
  const conflict=await exercise(settings,patch(),()=>Response.json(owner),{...env,MEDAR_SELLER_IDS:owner.id});
  assert.equal(conflict.code,403); assert.equal(conflict.calls.length,0);
  const out=await exercise(settings,{...patch(),headers:{...headers,cookie:''}});
  assert.equal(out.code,403);assert.equal(out.calls.length,0);
});
test('directory accepts only private fixed read operations and bounded inputs',async()=>{
  for (const body of [
    {action:'unknown',q:''}, {action:'npCities',q:'x'.repeat(97)},
    {action:'npCities',q:'Одеса',url:'https://invalid.example'},
    {action:'npCities',q:'Одеса',apiKey:'unwanted'},
    {action:'npPoints',cityRef:'other',type:'courier',q:''},
    {action:'upBranches',cityId:'1&another',city:'Одеса',q:'65123'}
  ]) {
    const res=await exercise(directory,lookup(body));assert.equal(res.code,400);assert.equal(res.calls.length,0);
  }
  const res=await exercise(directory,{...lookup({action:'npCities',q:'Одеса'}),headers:{...headers,origin:'https://other.invalid'}});
  assert.equal(res.code,403);assert.equal(res.calls.length,0);
});
test('NP searches whitelist mapped fields and omit bearer, merchant and internal fields',async()=>{
  const cityRef='db5c88d0-391c-11dd-90d9-001a92567626';
  const res=await exercise(directory,lookup({action:'npCities',q:'Одеса'}),()=>Response.json({
    success:true,data:[{Description:'Одеса',Ref:cityRef,extra:'private'}],key:'private'
  }));
  assert.deepEqual(res.data.items,[{name:'Одеса',ref:cityRef,sub:'Україна'}]);
  const {url,opts}=res.calls[0];assert.equal(url.href,'https://api.novaposhta.ua/v2.0/json/');
  assert.equal(JSON.parse(opts.body).apiKey,env.MEDAR_NP_API_KEY);assert.equal(opts.redirect,'error');
  assert.equal(JSON.stringify(res.data).includes('private'),false);
  for(const type of ['postomat','branch','courier']){
    const r=await exercise(directory,lookup({action:'npPoints',q:'',type,cityRef}),()=>Response.json({
      success:true,data:[{Description:'А',CategoryOfWarehouse:'Postomat'},{Description:'Б',CategoryOfWarehouse:'Branch'}]
    }));
    const request=JSON.parse(r.calls[0].opts.body);
    assert.equal(request.calledMethod,type==='courier'?'getStreet':'getWarehouses');
    if(type!=='courier')assert.deepEqual(r.data.items.map(it=>it.label),[type==='branch'?'Б':'А']);
  }
});
test('Ukrposhta supports current city_ua, singleton entries, exact postcode, city and active branch filters',async()=>{
  const cities=await exercise(directory,lookup({action:'upCities',q:'Одеса'}),
    ()=>Response.json({Entries:{Entry:{CITY_ID:22668,CITY_UA:'Одеса'}}}));
  assert.equal(cities.calls[0].url.searchParams.get('city_ua'),'Одеса');
  assert.equal(cities.data.items[0].upCityId,'22668');
  const req=lookup({action:'upBranches',q:'65123',city:'Одеса',cityId:'22668'});
  const row={POSTINDEX:'65123',CITY_UA:'Одеса',ADDRESS:'Академіка Сахарова, 16'};
  const result=await exercise(directory,req,()=>Response.json({Entries:{Entry:[
    row,{...row,LOCK_CODE:1},{...row,IS_SECURITY:'1'},{...row,CITY_UA:'Київ'},{...row,POSTINDEX:'65111'}
  ]}}));
  assert.equal(result.calls[0].url.searchParams.get('postindex'),'65123');
  assert.equal(result.data.items.length,1);assert.equal(result.data.items[0].index,'65123');
  assert.ok(!JSON.stringify(result.data).includes(env.MEDAR_UP_TOKEN));
  const local=await exercise(directory,req,null,{...env,MEDAR_UP_TOKEN:''});
  assert.equal(local.calls.length,0);assert.equal(local.data.source,'directory');
});
test('manual exports escape XML, include more than five variants and do not export credentials or local-only images',()=>{
  const p={sku:'A1',name:'Мед & <мʼята>',id:'honey',img:'/assets/honey.webp',cat:'honey',desc:'<опис>',ch:{google:true,prom:true,site:true},
    variants:Array.from({length:8},(_,i)=>({label:i+' мл',volKey:String(i),price:10+i}))};
  const args={products:[p,{...p,sku:'A2',img:'data:image/jpeg;base64,private'},{...p,sku:'A3',cat:'apitherapy'}],
    stock:(_,i)=>i,origin:'https://example.org/',categories:[{id:'honey',label:'Мед'},{id:'apitherapy',label:'Настоянки'}]};
  const google=feeds.create({...args,channel:'google'}),prom=feeds.create({...args,channel:'prom'});
  assert.equal(google.count,7);assert.equal(prom.count,16);assert.equal(google.skipped,7);
  assert.ok(!google.text.includes('A3-') && !prom.text.includes('private'));
  assert.match(google.text,/&amp; &lt;мʼята&gt;/);assert.match(google.text,/variant=7/);
  assert.match(prom.text,/quantity_in_stock>0</);assert.match(prom.text,/available="false"/);
});
test('owner can read and update freeShippingUah threshold via medar-settings', async () => {
  const getRes = await exercise(settings, {method:'GET', headers:{}},
    () => Response.json([{...submit.delivery, revision:4, free_shipping_kop:150000}]));
  assert.equal(getRes.code, 200);
  assert.equal(getRes.data.delivery.freeShippingUah, 1500);

  const body = {revision:4, delivery:{...submit.delivery, freeShippingUah:1500}};
  const patchRes = await exercise(settings, patch(JSON.stringify(body)),
    n => Response.json(n === 1 ? owner : [{...submit.delivery, revision:5, free_shipping_kop:150000}]));
  assert.equal(patchRes.code, 200);
  assert.equal(patchRes.data.delivery.freeShippingUah, 1500);
  assert.equal(JSON.parse(patchRes.calls[1].opts.body).free_shipping_kop, 150000);

  const bad = {revision:4, delivery:{...submit.delivery, freeShippingUah:-1}};
  assert.equal((await exercise(settings, patch(JSON.stringify(bad)), () => Response.json(owner))).code, 400);
});

