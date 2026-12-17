// Offline focused storefront smoke. Build public output, then run with Playwright.
'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {chromium}=require('playwright');
const root=path.join(__dirname,'../.medar-output');
const row=(id,name,quantity,salesUnit='piece',categoryId='1')=>({
  id,name,categoryId,priceMinor:15000,salesUnit,availableUnits:quantity,inStock:quantity!==0
});
const catalog={
  categories:[{id:'1',name:'Мед натуральний'},{id:'2',name:'Настоянки'},{id:'3',parentId:'2',name:'Карпатські'}],
  products:[row('prom-1','Мед акації',10),row('prom-2','Мед липовий',0),row('prom-3','Мед ваговий',3,'100g'),
    row('prom-4','Мед гречаний',undefined,'kilogram'),row('prom-5','Карпатська настоянка',0,'piece','3')]
};

async function run(browser,width) {
 const ctx=await browser.newContext({viewport:{width,height:850}}),p=await ctx.newPage();const errors=[];
 p.on('pageerror',e=>errors.push(e.message));
 await ctx.route('**/*',r=>{
  const u=new URL(r.request().url());
  if(u.hostname!=='medar.test')return r.abort();
  if(u.pathname==='/api/medar-prom-catalog')return r.fulfill({json:catalog});
  if(u.pathname.startsWith('/api/'))return r.fulfill({json:{}});
  const f=path.join(root,u.pathname==='/'?'index.html':u.pathname);
  if(!fs.existsSync(f))return r.fulfill({status:404});
  return r.fulfill({path:f});
 });
 try{
  await p.goto('https://medar.test/#/'); await p.locator('#home-bestsellers-grid [data-prom-card]').first().waitFor();
  const home=p.locator('#app-main');
  assert.equal(await home.locator('a[href="#/product/api-course-joints"], button[onclick*="api-course-joints"]').count(),0);
  await home.getByRole('link',{name:'Дивитись усі позиції апітерапії'}).click();
  const apis=p.locator('[data-prom-card]');
  await apis.filter({hasText:'Карпатська настоянка'}).first().waitFor();
  assert.equal(await apis.count(),1);
  assert.match(p.url(),/#\/catalog\?cat=apitherapy$/);
  await p.evaluate(()=>{location.hash='/product/api-course-joints';});
  await p.waitForFunction(()=>location.hash==='#/catalog?cat=apitherapy');
  assert.equal(await p.evaluate(()=>store.cart.length),0);
  await p.evaluate(()=>openSearchModal());
  const query=p.locator('#global-search-input');
  await query.fill('мед');
  const results=p.locator('#search-modal-body');
  const stock=(name)=>results.locator('div').filter({has:p.getByText(name,{exact:true})}).filter({has:p.getByRole('button',{name:'+ У кошик',exact:true})}).last();
  assert.match(await stock('Мед акації').innerText(),/В наявності \(10 шт\.\)/);
  assert.match(await stock('Мед липовий').innerText(),/Немає в наявності/);
  assert.match(await stock('Мед ваговий').innerText(),/В наявності \(300 г\)/);
  assert.match(await stock('Мед гречаний').innerText(),/В наявності/);
  assert.equal(await stock('Мед липовий').getByRole('button',{name:'+ У кошик',exact:true}).isDisabled(),true);
  assert.equal(await stock('Мед акації').getByRole('button',{name:'+ У кошик',exact:true}).isEnabled(),true);
  assert.equal(await results.getByText('шт.',{exact:true}).count(),0);
  const spelling='R & D < 42 > 7 «довідка»';
  await query.fill(spelling);
  const echo=results.locator('[data-search-no-results-query]');
  assert.equal(await echo.textContent(),spelling);
  assert.equal(await echo.locator('*').count(),0);
  assert.deepEqual(errors,[]);
  console.log('PASS '+width+': real Apitherapy navigation, no obsolete add, public availability and sold-out CTAs, literal search text.');
 }finally{await ctx.close();}
}
(async()=>{const b=await chromium.launch({executablePath:process.env.CHROMIUM_PATH,args:['--no-sandbox']});
 try{for(const width of [320,390,1440])await run(b,width);}finally{await b.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
