// After scripts/build-public.sh. Offline, no accounts, database or checkout requests.
'use strict';
const assert=require('node:assert/strict'), fs=require('node:fs'), path=require('node:path');
const {chromium}=require('playwright');
const dist=path.join(__dirname,'../.medar-output');
async function verify(browser,width){
 const ctx=await browser.newContext({viewport:{width,height:850}}),p=await ctx.newPage();let requests=0;
 const rows=[['prom-1','A',2,'piece'],['prom-2','B',1,'kilogram'],['prom-3','C',0,'piece'],['prom-4','D',3,'100g']].map(([id,name,availableUnits,salesUnit])=>({id,name,availableUnits,salesUnit,inStock:availableUnits>0,priceMinor:9900,categoryId:'1'}));
 const errors=[];p.on('pageerror',e=>errors.push(e.message));
 await ctx.route('**/*',r=>{
  const url=new URL(r.request().url()); if(url.hostname!=='medar.test')return r.abort();
  if(url.pathname==='/api/medar-prom-catalog'){requests++;return r.fulfill({json:{categories:[{id:'1',name:'Мед'}],products:rows}});}
  if(url.pathname.startsWith('/api/'))return r.fulfill({json:{}});
  const f=path.join(dist,url.pathname==='/'?'index.html':url.pathname);
  if(!fs.existsSync(f))return r.fulfill({status:404});
  return r.fulfill({path:f});
 });
 try{
  await p.goto('https://medar.test/#/');const first=p.locator('#home-bestsellers-grid [data-product-id="prom-1"]');
  await first.waitFor();
  assert.match(await first.innerText(),/2 шт\./);
  await first.evaluate(el=>{el.identityMarker=true;});
  await p.evaluate(()=>{window.dispatchEvent(new Event('focus'));window.dispatchEvent(new Event('focus'));toggleFaq(1);refreshCatalog();});
  assert(await first.evaluate(el=>el.identityMarker));assert.equal(requests,1);
  await p.evaluate(()=>location.hash='/product/prom-4');
  await p.getByText('В наявності (300 г)',{exact:true}).and(p.locator('[data-prom-detail] span:visible')).first().waitFor();
  await p.evaluate(()=>location.hash='/product/prom-1');
  await p.locator('[data-prom-detail]').waitFor();
  assert.equal(await p.evaluate(()=>canRequest(getP('prom-1'),0,3)),false);
  await p.evaluate(()=>{addProductToCart('prom-1',0,1,true);location.hash='/cart';});
  const rail=p.locator('#cart-upsell-rail'); await rail.waitFor();assert.equal(await rail.locator('button').count(),2);
  assert.equal(await rail.locator('a[href="#/product/prom-3"], a[href="#/product/prom-1"]').count(),0);
  await rail.locator('button').first().click();assert.equal(await rail.locator('button').count(),1);
  await rail.locator('button').first().click();assert.equal(await rail.count(),0);
  assert.equal(await p.getByText('Додати до замовлення',{exact:true}).count(),0);
  assert.deepEqual(errors,[]);console.log('PASS stock units, limits, stable home DOM and request count, real upsell and empty state at '+width);
 }finally{await ctx.close();}
}
(async()=>{const b=await chromium.launch({executablePath:process.env.CHROMIUM_PATH,args:['--no-sandbox']});try{for(const w of [320,1440])await verify(b,w);}finally{await b.close();}})().catch(e=>{console.error(e);process.exitCode=1;});
