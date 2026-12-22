/* Staff-only client for the existing two POS docks. Never charges a card or writes browser inventory. */
(()=>{
'use strict';
if(!['owner','seller'].includes(typeof serverRole==='string'&&serverRole))return;
const $=id=>document.getElementById(id), root=$('apanel-pos');if(!root||!$('pos-quick-dock'))return;
const key='medar-pos-pending-v1:', units={piece:'шт.',kilogram:'кг','100g':'100 г'};
const fmt=new Intl.NumberFormat('uk-UA',{maximumFractionDigits:2}),money=n=>fmt.format(n/100)+' ₴';
const int=(x,min,max)=>Number.isSafeInteger(x)&&x>=min&&x<=max;
const sku=x=>typeof x==='string'&&/^(?:nuts-mix|prom-[0-9]{1,24})$/.test(x);
const uuid=x=>typeof x==='string'&&/^[a-f\d]{8}-[a-f\d]{4}-4[a-f\d]{3}-[89ab][a-f\d]{3}-[a-f\d]{12}$/i.test(x);
const validItem=i=>i&&sku(i.productId)&&i.variantIndex===0&&Object.hasOwn(units,i.salesUnit)&&typeof i.name==='string'&&i.name.trim()&&i.name.length<=500&&int(i.revision,1,2147483647)&&int(i.unitPriceMinor,1,100000000)&&(i.availableUnits===null||int(i.availableUnits,0,1000000));
const validLine=l=>l&&sku(l.productId)&&l.variantIndex===0&&Object.hasOwn(units,l.salesUnit)&&int(l.expectedUnitPriceMinor,1,100000000)&&int(l.quantity,1,99);
const validBody=b=>b&&uuid(b.requestId)&&['cash','card'].includes(b.paymentMethod)&&Array.isArray(b.items)&&b.items.length>0&&b.items.length<=20&&b.items.every(validLine)&&new Set(b.items.map(l=>l.productId)).size===b.items.length&&int(b.expectedTotalMinor,1,1000000)&&b.expectedTotalMinor===b.items.reduce((a,l)=>a+l.expectedUnitPriceMinor*l.quantity,0);
function matchesReceipt(r,b){
 if(!r||typeof r.id!=='string'||!/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(r.id)||!int(r.sequence,1,999999999999999)||r.number!=='POS-'+r.sequence||r.mode!=='sandbox'||r.paymentState!=='manual_record'||r.paymentMethod!==b.paymentMethod||r.totalMinor!==b.expectedTotalMinor||typeof r.createdAt!=='string'||!Number.isFinite(Date.parse(r.createdAt))||!Array.isArray(r.lines)||r.lines.length!==b.items.length)return false;
 const lines=new Map(r.lines.map(x=>[x?.productId,x]));return lines.size===b.items.length&&b.items.every(x=>{const l=lines.get(x.productId);return l&&l.variantIndex===0&&l.salesUnit===x.salesUnit&&l.quantity===x.quantity&&l.unitPriceMinor===x.expectedUnitPriceMinor&&int(l.revision,1,2147483647)&&typeof l.name==='string'&&l.name.trim();});
}
let scope=null,enabled=false,localMode=false,reading=false,writing=false,blocked=false,epoch=0,pending=null,pay='card',info='',receipt='',pageCursor=null,catalog=new Map(),cart=new Map(),until=0,timer=0,viewed=false;
const stale=()=>!localMode && performance.now()>=until;
const disabled=()=>!enabled||(!localMode&&!scope)||blocked||reading||writing;
const pendingKey=()=>key+scope;
function elem(t,s,cl){const n=document.createElement(t);if(s!==undefined)n.textContent=s;if(cl)n.className=cl;return n;}
function loadLocalFallback(){
 const prods=typeof store==='object'&&Array.isArray(store?.products)?store.products:[];
 if(!prods.length){enabled=false;localMode=false;info='Немає товарів для каси.';catalog.clear();pageCursor=null;until=0;return;}
 const map=new Map();
 for(const p of prods){
  const v=p?.variants?.[0];if(!v)continue;
  const stock=typeof getStock==='function'?Math.max(0,Math.floor(Number(getStock(p,0))||0)):Math.max(0,Math.floor(Number(v.stock)||0));
  const priceMinor=Math.max(1,Math.round((Number(v.price)||0)*100));
  map.set(p.id,{productId:p.id,variantIndex:0,salesUnit:'piece',name:p.name||p.id,revision:1,unitPriceMinor:priceMinor,availableUnits:stock});
 }
 if(!map.size){enabled=false;localMode=false;info='Немає товарів для каси.';catalog.clear();return;}
 localMode=true;enabled=true;scope='local-pos';catalog=map;pageCursor=null;until=Infinity;clearTimeout(timer);
 info='Локальний режим каси (серверна каса не підключена).';
}
function restore(){
 pending=null;try{const s=sessionStorage.getItem(pendingKey());if(s===null)return;const parsed=JSON.parse(s);if(!validBody(parsed))throw Error();pending=parsed;pay=parsed.paymentMethod;}catch{blocked=true;info='Немає актуальних даних';}
}
function remember(body){try{const v=JSON.stringify(body);sessionStorage.setItem(pendingKey(),v);return sessionStorage.getItem(pendingKey())===v;}catch{return false;}}
function forget(){try{sessionStorage.removeItem(pendingKey());return sessionStorage.getItem(pendingKey())===null;}catch{return false;}}
function active(){return !$('apanel-pos').classList.contains('hidden')||!$('apanel-inv').classList.contains('hidden');}
function reset(){
 // A server may have committed before a timeout or re-auth challenge. Only a verified receipt
 // or a definitive non-commit may retire its attempt; a different staff scope cannot load it.
 ++epoch;clearTimeout(timer);
 enabled=false;localMode=false;scope=null;pending=null;cart.clear();catalog.clear();receipt='';info='Немає актуальних даних';reading=false;writing=false;until=0;pageCursor=null;blocked=false;draw();
}
async function call(action,before,body,expectedScope){
 const query=new URLSearchParams({action});if(before)query.set('before',before);
 const response=await fetch('/api/medar-cod?'+query,{method:body?'POST':'GET',headers:body?{Accept:'application/json','Content-Type':'application/json','X-Medar-Pos-Scope':expectedScope}:{Accept:'application/json'},body:body?JSON.stringify(body):undefined,cache:'no-store',mode:'same-origin',credentials:'same-origin',referrerPolicy:'no-referrer',redirect:'error',signal:AbortSignal.timeout(10000)});
 return {code:response.status,json:/^application\/json(?:;|$)/i.test(response.headers.get('content-type')||'')?await response.json():null};
}
async function load(more=false){
 if(reading||writing||!active()||document.visibilityState==='hidden')return;
 if(more&&(!pageCursor||stale()))more=false;
 const gen=epoch;reading=true;draw();
 try{
  const status=await call('pos-status');if(gen!==epoch)return;
  if(status.code===401||status.code===403){reset();return;}
  const s=status.json;if(status.code!==200||s?.enabled!==true||s.available!==true||typeof s.scope!=='string'||!/^[-A-Za-z0-9_]{43}$/.test(s.scope))throw Error();
  localMode=false;
  if(scope!==s.scope){scope=s.scope;cart.clear();receipt='';blocked=false;restore();more=false;}
  enabled=true;
  const cursor=more?pageCursor:null,res=await call('pos-items',cursor);if(gen!==epoch)return;
  if(res.code===401||res.code===403){reset();return;}
  const data=res.json;if(res.code!==200||!Array.isArray(data?.items)||data.items.length>50||!data.items.every(validItem)||new Set(data.items.map(i=>i.productId)).size!==data.items.length||!(data.nextBefore===null||sku(data.nextBefore)&&data.items.at(-1)?.productId===data.nextBefore&&data.nextBefore!==cursor))throw Error();
  const map=more?new Map(catalog):new Map();for(const i of data.items){if(map.has(i.productId))throw Error();map.set(i.productId,i);}
  catalog=map;pageCursor=data.nextBefore;until=performance.now()+25000;clearTimeout(timer);
  timer=setTimeout(()=>{until=0;draw();},25000);
  if(!pending&&!receipt&&!blocked&&(info==='Немає актуальних даних'||info.startsWith('Локальний режим')))info='';
 }catch{if(gen===epoch){loadLocalFallback();}}
 finally{if(gen===epoch){reading=false;draw();}}
}
function cartTotal(){return [...cart.values()].reduce((a,l)=>a+l.quantity*l.unitPriceMinor,0);}
function add(id){
 if(disabled()||pending||stale())return;
 const i=catalog.get(id),q=cart.get(id)?.quantity||0;
 if(!i||!int(i.availableUnits,1,1000000)||q>=i.availableUnits||q>=99||!q&&cart.size>=20||cartTotal()+i.unitPriceMinor>1000000)return;
 const existing=cart.get(id);if(existing&&(existing.unitPriceMinor!==i.unitPriceMinor||existing.salesUnit!==i.salesUnit))return;
 cart.set(id,{...i,quantity:q+1});receipt='';info='';draw();
}
function clear(){if(writing||pending||blocked)return;cart.clear();receipt='';info='';draw();}
function select(method){if(writing||pending||blocked||!['cash','card'].includes(method))return;pay=method;draw();}
function makeBody(){
 if(stale()||!cart.size)return null;
 const items=[];for(const [id,l] of cart){const i=catalog.get(id);if(!i||i.unitPriceMinor!==l.unitPriceMinor||l.salesUnit!==i.salesUnit||i.availableUnits===null||i.availableUnits<l.quantity)return null;
 items.push({productId:id,variantIndex:0,quantity:l.quantity,salesUnit:i.salesUnit,expectedUnitPriceMinor:i.unitPriceMinor});}
 const b={requestId:crypto.randomUUID(),paymentMethod:pay,items,expectedTotalMinor:items.reduce((a,l)=>a+l.expectedUnitPriceMinor*l.quantity,0)};return validBody(b)?b:null;
}
async function submit(){
 if(disabled())return;
 if(localMode){
  if(!cart.size)return;
  const totalMinor=cartTotal();
  const lines=[...cart.values()];
  const num='LPOS-'+Date.now().toString().slice(-6);
  for(const l of lines){
   const p=store?.products?.find(x=>x.id===l.productId);
   if(p?.variants?.[0]&&typeof p.variants[0].stock==='number')p.variants[0].stock=Math.max(0,p.variants[0].stock-l.quantity);
  }
  if(Array.isArray(store?.orders)){
   store.orders.unshift({id:num,createdAt:new Date().toISOString(),date:'Щойно',ch:'Каса Одеса',cust:'Гість бутіку',delivery:'Самовивіз (каса)',items:lines.map(l=>`${l.name} × ${l.quantity}`).join(', '),pay:pay==='cash'?'Готівка':'Картка (Термінал)',paySt:'Оплачено',st:'Видано',total:Math.round(totalMinor)/100});
  }
  if(typeof MedarStore?.save==='function')MedarStore.save(store);
  receipt=num+' · '+money(totalMinor)+' (локально)';
  cart.clear();loadLocalFallback();draw();
  if(typeof renderAdmin==='function')renderAdmin();
  return;
 }
 const b=pending||makeBody();if(!b)return;
 if(!pending){if(!remember(b)){blocked=true;info='Немає актуальних даних';draw();return;}pending=b;}
 writing=true;info='';draw();const gen=epoch;
 try{
  const res=await call('pos-create',null,b,scope);if(gen!==epoch)return;
  if(res.code===409&&res.json?.error==='staff_changed'){reset();void load();return;}
  if(res.code===401||res.code===403){reset();return;}
  if((res.code===201&&res.json?.created===true||res.code===200&&res.json?.created===false)&&matchesReceipt(res.json?.receipt,b)){
    const erased=forget();
    receipt=res.json.receipt.number+' · '+money(res.json.receipt.totalMinor);
    blocked=!erased;
    pending=null;cart.clear();until=0;catalog.clear();pageCursor=null;
    window.dispatchEvent(new Event('medar:orders-changed'));window.dispatchEvent(new Event('medar:pos-created'));
  }else if(res.code===409&&['stock_changed','price_changed','inventory_review'].includes(res.json?.error)||res.code===422&&res.json?.error==='unsupported_item'){
    if(!forget()){blocked=true;info='Немає актуальних даних';return;}
    pending=null;cart.clear();until=0;info='Немає актуальних даних';receipt='';
  }else{info='Спробуйте ще раз.';}
 }catch{if(gen===epoch)info='Спробуйте ще раз.';}
 finally{if(gen===epoch){writing=false;draw();if(!pending&&!blocked)void load();}}
}
function draw(){
 const grid=$('pos-full-grid'),quick=$('pos-quick-dock');if(!grid||!quick)return;
 const focus=document.activeElement,which=[grid,quick].find(el=>el.contains(focus)),prior=focus?.dataset?.posSku;
 const locked=disabled()||!!pending,cartValue=cartTotal();
 function items(el,rows){const frag=document.createDocumentFragment();for(const i of rows){
 const btn=elem('button',undefined,'w-full text-left px-3 py-2.5 rounded-xl border border-[#E8E4DC] bg-[#FAF9F6] hover:border-[#C87A14] text-xs disabled:opacity-40');
 btn.type='button';btn.dataset.posSku=i.productId;btn.disabled=locked||stale()||i.availableUnits===null||i.availableUnits<=(cart.get(i.productId)?.quantity||0)||(cart.get(i.productId)?.quantity||0)>=99||(!cart.has(i.productId)&&cart.size>=20)||cartValue+i.unitPriceMinor>1000000;
 btn.append(elem('strong',i.name,'block truncate'),elem('small',i.productId,'block truncate'),elem('span',money(i.unitPriceMinor)+' · '+(i.availableUnits===null||stale()||!enabled?'—':i.availableUnits+' × '+units[i.salesUnit]),'block tabular'));btn.onclick=()=>add(i.productId);frag.append(btn);}el.replaceChildren(frag);}
 const live=[...catalog.values()];items(quick,live.slice(0,4));items(grid,live);
 const lines=pending?pending.items.map(l=>({name:catalog.get(l.productId)?.name||l.productId,quantity:l.quantity,salesUnit:l.salesUnit,unitPriceMinor:l.expectedUnitPriceMinor})):[...cart.values()];
 const total=lines.reduce((v,l)=>v+l.quantity*l.unitPriceMinor,0);
 for(const id of ['pos-full-list','pos-dock-list']){
  const list=$(id),frag=document.createDocumentFragment();
  if(!lines.length&&!receipt&&!info)frag.append(elem('p','—'));
  for(const l of lines){const r=elem('div',undefined,'flex justify-between items-center px-2.5 py-2 rounded-lg bg-[#FAF9F6]');r.append(elem('span',l.name+' × '+l.quantity+' '+units[l.salesUnit],'min-w-0 truncate pr-2'),elem('strong',money(l.quantity*l.unitPriceMinor),'tabular shrink-0'));frag.append(r);}
  if(receipt||info){const stat=elem('p',receipt||info);stat.setAttribute('role','status');frag.append(stat);}
  list.replaceChildren(frag);
 }
 for(const id of ['pos-full-sum','pos-dock-sum'])$(id).textContent=money(total);
 for(const b of document.querySelectorAll('[data-pos-pay]')){const on=b.dataset.posPay===pay;b.disabled=locked;b.setAttribute('aria-pressed',String(on));b.classList.toggle('bg-[#1C1917]',on);b.classList.toggle('text-white',on);b.classList.toggle('text-[#57534E]',!on);}
 for(const b of document.querySelectorAll('[data-shared-pos-clear]'))b.disabled=locked||!cart.size;
 for(const b of document.querySelectorAll('[data-shared-pos-submit]')){
  b.disabled=disabled()||(!pending&&(stale()||!cart.size||[...cart.values()].some(l=>{const r=catalog.get(l.productId);return !r||r.salesUnit!==l.salesUnit||r.unitPriceMinor!==l.unitPriceMinor||r.availableUnits===null||r.availableUnits<l.quantity;})));
  b.textContent=pending&&!writing?'Спробувати ще раз':'Провести та списати';
 }
 for(const b of document.querySelectorAll('[data-shared-pos-refresh]'))b.disabled=reading||writing;
 const more=$('pos-more');if(more){more.hidden=!pageCursor;more.disabled=reading||writing;}
 if(which&&prior&&!focus.isConnected){
  const buttons=[...which.querySelectorAll('button')],idx=buttons.findIndex(x=>x.dataset.posSku===prior);
  const target=buttons[idx]&&!buttons[idx].disabled?buttons[idx]:buttons.slice(Math.max(0,idx+1)).find(x=>!x.disabled)||buttons.find(x=>!x.disabled)
    ||which.closest('.admin-card')?.querySelector('[data-shared-pos-refresh]:not(:disabled)');
  if(target)target.focus({preventScroll:true});
 }
}
// Orders may open the real register, but must never create a receipt, clear a
// current cart, or replace a pending idempotent submission in order to do so.
function connectReceiptShortcut(){
 const link=$('crm-new-receipt'),orders=$('apanel-ord');
 if(!link||!orders)return;
 let generation=0,inOrders=false,probing=false,lockedOut=false;
 function hide(){
  ++generation;probing=false;link.hidden=true;link.removeAttribute('aria-busy');
 }
 function clean(scope){
  if(pending||cart.size||writing||blocked)return false;
  try{return sessionStorage.getItem(key+scope)===null;}catch{return false;}
 }
 async function verify(navigate=false){
  if(!inOrders||document.hidden||probing||lockedOut)return;
  const gen=++generation;probing=true;link.setAttribute('aria-busy','true');
  try{
   const r=await call('pos-status');if(gen!==generation||!inOrders)return;
   const s=r.json;
   const ready=r.code===200&&s?.enabled===true&&s.available===true&&typeof s.scope==='string'&&/^[-A-Za-z0-9_]{43}$/.test(s.scope)&&clean(s.scope);
   link.hidden=!ready;
   if(navigate){
    if(!ready){$('crm-title')?.focus({preventScroll:true});return;}
    // An already acknowledged receipt is only a display message; an
    // empty newly opened editor should not present it as the current check.
    receipt='';info='';switchAdminTab('pos');$('pos-full-title')?.focus({preventScroll:true});
   }
  }catch{if(gen===generation){link.hidden=true;if(navigate)$('crm-title')?.focus({preventScroll:true});}}
  finally{if(gen===generation){probing=false;link.removeAttribute('aria-busy');}}
 }
 function view(){
  const visible=!orders.classList.contains('hidden');
  if(visible===inOrders)return;
  inOrders=visible;if(!visible){hide();return;}
  void verify();
 }
 link.addEventListener('click',e=>{
  if(e.ctrlKey||e.metaKey||e.shiftKey||e.altKey)return;
  e.preventDefault();if(!link.hidden)void verify(true);
 });
 new MutationObserver(view).observe(orders,{attributes:true,attributeFilter:['class']});
 for(const event of ['medar:staff-logout','medar:staff-access-denied'])window.addEventListener(event,()=>{lockedOut=true;hide();});
 window.addEventListener('pagehide',hide);
 window.addEventListener('pageshow',e=>{if(e.persisted)void verify();});
 document.addEventListener('visibilitychange',()=>{if(inOrders&&!document.hidden)void verify();});
 view();
}
connectReceiptShortcut();
window.MedarSharedPos=Object.freeze({draw,active,add,clear,select,submit,load});
window.addEventListener('medar:staff-logout',()=>reset());window.addEventListener('medar:staff-access-denied',()=>reset());
window.addEventListener('pageshow',()=>void load());window.addEventListener('focus',()=>{if(stale())void load();});
document.addEventListener('visibilitychange',()=>{if(stale())void load();});
const view=new MutationObserver(()=>{const now=active();if(now&&!viewed&&stale())void load();viewed=now;});
for(const p of [root,$('apanel-inv')])view.observe(p,{attributes:true,attributeFilter:['class']});
viewed=active();draw();void load();
})();
