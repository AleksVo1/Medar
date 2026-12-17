// Optional browser regression: run sh scripts/build-public.sh first, then run this script with Playwright installed.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {chromium}=require('playwright');
const root=path.resolve(__dirname,'..'), key='medar_platform_state_v5';
const row=(id,name,inStock,priceMinor=19990)=>({id,name,inStock,priceMinor,categoryId:'1',salesUnit:'piece'});
async function run(b,width) {
 let rows=[row('nuts-mix','Горіхи',true),row('prom-55','Немає товару',false)], available=true, postResult=201, requests=[],errors=[];
 const ctx=await b.newContext({viewport:{width,height:880}}),p=await ctx.newPage();
 p.on('pageerror',err=>errors.push(err.message));
 await ctx.route('**/*',async r=>{
  const u=new URL(r.request().url());
  if(u.hostname!=='medar.test')return r.abort();
  if(u.pathname.startsWith('/api/')){
   let body={},status=200;const a=u.searchParams.get('action');
   if(u.pathname==='/api/medar-prom-catalog')body={categories:[{id:'1',name:'Мед'}],products:rows};
   else if(u.pathname==='/api/medar-cod'||u.pathname==='/api/medar-checkout'){
    requests.push({route:u.pathname,a,method:r.request().method(),body:r.request().postDataJSON()});
    if(a==='catalog-availability')body={available,mode:available?'sandbox':'off'};
    if(a==='availability')body={available:true,mode:'sandbox'};
    if(a==='catalog-start'){status=postResult;body=status>=400?{error:'insufficient_stock'}:{id:'abcd12345678901234567890',mode:'sandbox',status:'unpaid'};}
    if(a==='status')body={mode:'sandbox',status:'unpaid'};
   }return r.fulfill({status,json:body});
  }
  let file=path.join(root,'.medar-output',u.pathname==='/'?'index.html':u.pathname);
  if(!fs.existsSync(file))return r.fulfill({status:404});
  await r.fulfill({body:fs.readFileSync(file),contentType:({'.js':'application/javascript','.html':'text/html','.css':'text/css','.webp':'image/webp'})[path.extname(file)]||'application/octet-stream'});
 });
 const go=async hash=>{await p.goto('https://medar.test/#/'+hash);};
 const cart=()=>p.evaluate(k=>JSON.parse(localStorage.getItem(k)).cart,key);
 const enabled=async s=>{await p.waitForFunction(selector=>document.querySelector(selector)&&!document.querySelector(selector).disabled,s);};
 const btn='[data-prom-detail] button[onclick^="addProductToCart"]';const mark=m=>console.log(width,m);
 try{
 await go('catalog');let tile=p.locator('[data-prom-card]').filter({has:p.locator('a[href="#/product/nuts-mix"]')});await tile.waitFor();
 assert(await tile.getByTitle('Додати у кошик').isEnabled());
 assert(await p.locator('[data-prom-card]').filter({has:p.locator('a[href="#/product/prom-55"]')}).getByTitle('Додати у кошик').isDisabled());
 await tile.getByTitle('Додати у кошик').click();assert.equal((await cart())[0].qty,1);mark('catalog positive/zero CTA');
 await go('product/nuts-mix');await enabled(btn);
 await p.locator('[data-prom-detail] button[onclick^="ui.prodQty++"]').click();await p.locator(btn).first().click();
 assert.equal((await cart())[0].qty,3);
 await go('cart');await p.getByRole('button',{name:'✕'}).first().waitFor();await p.locator('button[onclick="changeCartQty(0,1)"]').click();assert.equal((await cart())[0].qty,4);
 await p.reload();await p.locator('button[onclick="changeCartQty(0,-1)"]').click();assert.equal((await cart())[0].qty,3);
 mark('detail, increment, decrement, direct cart reload');
 await go('product/nuts-mix');await enabled(btn);await p.locator('button[onclick^="buyNowProduct"]').first().click();
 await enabled('#card-checkout-submit');assert.equal((await cart())[0].qty,4);
 assert(await p.locator('input[value=cod][name=payment]').isChecked());assert(await p.locator('input[value=card][name=payment]').isDisabled());
 await p.reload();await enabled('#card-checkout-submit'); await p.evaluate(()=>setCarrier('pickup'));await enabled('#card-checkout-submit');
 const contact=async()=>{await p.locator('#checkout-contact-name').fill('Тест Тест');await p.locator('#checkout-contact-phone').fill('0500000000');};
 await contact();postResult=409;await p.locator('#card-checkout-submit').click();
 await p.getByText('Немає в наявності',{exact:true}).waitFor();assert.equal((await cart())[0].qty,4);const first=requests.find(x=>x.a==='catalog-start');assert.equal(first.body.carrier,'pickup');assert.deepEqual(first.body.items,[{productId:'nuts-mix',variantIndex:0,quantity:4}]);assert.equal(Object.keys(first.body).sort().join(','),'carrier,items,requestId');
 postResult=201;await p.locator('#card-checkout-submit').click();await p.getByText('Тестове замовлення збережено. Не оплачено й не відправлено.').waitFor();assert.equal((await cart()).length,0);
 assert.equal(requests.filter(x=>x.a==='catalog-start')[1].body.requestId,first.body.requestId);assert(!requests.some(x=>x.route==='/api/medar-checkout' && x.method==='POST'));mark('sandbox pickup, reject, same-key retry, success, status, cart cleared');
 await go('product/nuts-mix');await enabled(btn);await p.locator(btn).first().click();
 available=false;await go('checkout');await p.reload();await p.getByText('Тестове замовлення без передоплати поки недоступне.').waitFor();assert(await p.locator('#card-checkout-submit').isDisabled());
 rows=rows.filter(x=>x.id!=='nuts-mix');await go('cart');await p.reload();await p.getByText('Товар недоступний',{exact:true}).waitFor();await p.locator('button[onclick="removeCartItem(0)"]').click();assert.equal((await cart()).length,0);mark('unavailable endpoint, hidden cart line removal');
 rows=[row('nuts-mix','Горіхи',true)];available=true;
 await p.evaluate(k=>{
  const data=JSON.parse(localStorage.getItem(k));
  data.products=[{id:'local-stock',name:'Локальна позиція',sub:'',sku:'local',cat:'honey',catName:'Мед',img:'',ch:{site:true},variants:[{price:29,stock:4,label:'шт.'}]}];
  data.cart=[{type:'prod',prodId:'local-stock',vIdx:0,qty:1},{type:'prod',prodId:'nuts-mix',vIdx:0,qty:1}];localStorage.setItem(k,JSON.stringify(data));
 },key);
 await go('checkout');await p.reload();await p.getByText('Для тестового замовлення оберіть товари з каталогу без промокоду та індивідуального набору.').waitFor();assert(await p.locator('#card-checkout-submit').isDisabled());assert.equal((await cart()).length,2);
 await go('cart');await p.locator('button[onclick="removeCartItem(1)"]').click();await go('checkout');await enabled('#card-checkout-submit');
 assert(await p.locator('input[value=card][name=payment]').isEnabled());mark('mixed cart blocked, both lines preserved, legacy checkout restored');
 assert.deepEqual(errors,[]);
 }finally{await ctx.close();}
}
(async()=>{const b=await chromium.launch({executablePath:process.env.CHROMIUM_PATH,args:['--no-sandbox']});try{for(const w of [320,1440])await run(b,w);}finally{await b.close();}})().catch(err=>{console.error(err);process.exitCode=1;});
