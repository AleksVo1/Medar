// Optional: build-public.sh, then run with Playwright; QA_BROWSER_CHANNEL=chrome uses installed Chrome.
const {chromium}=require('playwright');
const fs=require('fs'),path=require('path'),assert=require('assert/strict');
const root=path.resolve(__dirname,'..');
const catalog={categories:[{id:'48659107',name:'МЕД натуральний',parentId:null}],products:Array.from({length:34},(_,i)=>({id:i===0?'prom-1089434191':'prom-'+(900000+i),sku:'QA-'+i,categoryId:'48659107',name:'Мед QA '+i,description:'Опис',priceMinor:11000,salesUnit:'piece',imageUrls:[],inStock:true,availableUnits:10}))};
(async()=>{const browser=await chromium.launch({headless:true,...(process.env.QA_BROWSER_CHANNEL?{channel:process.env.QA_BROWSER_CHANNEL}:{})});try{
for(const width of [320,390,1280]){
 const context=await browser.newContext({viewport:{width,height:844}}),page=await context.newPage(),errors=[];
 page.on('pageerror',e=>errors.push(e.message));
 await context.route('**/*',async route=>{
 const u=new URL(route.request().url());if(u.hostname!=='medar.test'){if(u.href.includes('playcanvas'))return route.fulfill({contentType:'text/javascript',body:'window.pc={createGraphicsDevice:async()=>{throw Error("GPU unavailable")},Application:class{constructor(){throw Error("GPU unavailable")}}}'});return route.abort();}
 if(u.pathname==='/blog/')return route.fulfill({contentType:'text/html',body:require(path.join(root,'server/medar-blog-view')).list([])});
 if(u.pathname.startsWith('/api/')){
 let json={};if(u.pathname==='/api/medar-prom-catalog')json=catalog;
 if(u.pathname==='/api/medar-cod')json=u.searchParams.get('action')==='pickup-stock'?{adjustments:[]}:{available:false,mode:'off'};
 if(u.pathname==='/api/medar-settings')json={persistent:true,sets:[]};
 return route.fulfill({json});
 }
 const file=path.join(root,'.medar-output',(/^\/(catalog|product|$)/.test(u.pathname))?'index.html':u.pathname==='/bdzhilka/'?'bdzhilka/index.html':u.pathname);
 if(!fs.existsSync(file))return route.fulfill({status:404});
 return route.fulfill({path:file});
 });
 await page.goto('https://medar.test/catalog?cat=honey');
 await page.waitForFunction(()=>document.querySelectorAll('.medar-product-card').length>0);
 console.log(width,'honey',await page.locator('#cat-count').innerText());
 assert.equal(await page.locator('#cat-count').innerText(),'Знайдено: 34');
 if(width<768){const box=await page.getByRole('button',{name:'Меню',exact:true}).boundingBox();assert.ok(box.x>=0&&box.x+box.width<=width,JSON.stringify(box));}
 await page.locator('#catalog-page-size').focus();await page.keyboard.press('ArrowDown');await page.keyboard.press('ArrowDown');await page.keyboard.press('Enter');
 assert.equal(await page.evaluate(()=>document.activeElement.id),'catalog-page-size');
 await page.goto('https://medar.test/product/prom-1089434191');
 await page.waitForSelector('#medar-pdp-photo');
 await page.waitForFunction(()=>document.getElementById('medar-pdp-photo').naturalWidth>0);
 if(width<768)assert.equal(await page.locator('#medar-bees-3d-canvas').count(),0);
 await page.goto('https://medar.test/blog/');
 await page.waitForSelector('[data-blog-cart-count]');
 assert.equal(await page.locator('a[aria-label="Пошук"]').count(),1);
 assert.equal(await page.locator('nav a[href="/bdzhilka/"]').count(),1);
 await page.goto('https://medar.test/bdzhilka/');
 await page.waitForFunction(()=>document.getElementById('btnStartGame')?.disabled===true);
 assert.match(await page.locator('#errBanner').innerText(),/WebGL 2/);
 assert.deepEqual(errors,[]);console.log('PASS UI',width);await context.close();
}
}finally{await browser.close();}})().catch(e=>{console.error(e);process.exitCode=1});
