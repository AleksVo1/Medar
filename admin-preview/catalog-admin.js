(()=>{
'use strict';
// Shared inventory is persisted by the server, never copied to browser stock or POS.
const $=id=>document.getElementById(id);
const modal=$('edit-product-modal'), status=$('admin-catalog-status');
if(!modal||!status||!['owner','seller'].includes(serverRole))return;
const message=$('admin-catalog-message'),retry=$('admin-catalog-retry');
const form=modal.querySelector('form'),saveButton=form.querySelector('button[type=submit]');
const deleteButton=form.querySelector('button[onclick^="deleteProduct"]'), editStatus=$('ep-product-status');
const categoriesMenu=$('ep-cat-menu'),editPrice=$('ep-price');
const stock=$('ep-published-stock'),cost=$('ep-published-cost'),inventoryBlock=stock.closest('[data-catalog-inventory]');
const editBreakdown=$('ep-stock-breakdown');
const supportsInventory=p=>Object.hasOwn(p,'stockQuantityMilli')&&Object.hasOwn(p,'costMinor');
const nullableInteger=(n,max)=>n===null||(Number.isSafeInteger(n)&&n>=0&&n<=max);
const units=new Map([['piece','шт.'],['kilogram','кг'],['100g','100 г']]);
const catId=/^\d{1,24}$/;
const productId=/^(?:nuts-mix|prom-\d{1,24})$/;
const cdn=/^https:\/\/images\.prom\.ua\/[A-Za-z0-9_./%~-]+\.(?:jpg|jpeg|png|webp|gif|avif)$/;
const matches=(pattern,value)=>typeof value==='string'&&pattern.test(value);
const allowedImage=(url,id)=>typeof url==='string'&&(
 (matches(cdn,url)&&!url.includes('..'))||(
 matches(productId,id)&&url.startsWith('/api/medar-prom-catalog?photo='+id+'.')&&
 /^[0-9a-f]{64}\.jpg$/.test(url.slice(('/api/medar-prom-catalog?photo='+id+'.').length))
 ));
const allowedPrice=price=>Number.isSafeInteger(price)&&price>=0&&price<=100000000;
const allowedRevision=value=>Number.isSafeInteger(value)&&value>=1;
const priceFormat=new Intl.NumberFormat('uk-UA',{maximumFractionDigits:2});
const qtyFormat=new Intl.NumberFormat('uk-UA',{maximumFractionDigits:3});
const fallbackPhoto='/assets/logo_medar.webp';
const staleRows=new Map();
const manage=()=>serverRole==='owner'&&adminUi.role==='owner';
const fail=()=>{throw Error('invalid catalog')};
let catalog={categories:new Map(),items:new Map(),skus:new Set()},pending=null,editing=null,mutating=false,accessGeneration=0;

const warehouse=new Map();
const stockTTL=25000;
let stockRows=new Map(),stockUntil=0,stockRequest=null,stockExpiry=0,lastStockAttempt=-Infinity;
const clock=()=>performance.now();
// Private, bounded atomic reads: only rendered SKUs in view (plus the currently edited SKU).
const ownerCap=50,ownerGap=650;
let ownerMode='probe',ownerRows=new Map(),ownerUntil=0,ownerTimer=0,ownerExpiry=0,ownerKey='';
let ownerLast=-Infinity,ownerRead=null,ownerQueued=false,ownerFresh=false,ownerBlocked=false,ownerEpoch=0;
let observedRows=new Set(),inView=new Set();
const ownerObserver=typeof IntersectionObserver==='function'?new IntersectionObserver(entries=>{
 let changed=false;
 for(const e of entries){
  if(!observedRows.has(e.target)||!e.target.isConnected)continue;
  if(e.isIntersecting&&e.intersectionRatio>0){
   if(!inView.has(e.target)){inView.add(e.target);changed=true;}
  }else changed=inView.delete(e.target)||changed;
 }
 if(changed)scheduleOwner();
}):null;
const ownerActive=()=>manage()&&catalog.owner&&!mutating&&document.visibilityState==='visible';
function inventoryVisible(){return !$('apanel-inv')?.classList.contains('hidden');}
function ownerScope(){
 const selected=new Map();
 if(!ownerActive())return selected;
 function add(id){
  const p=catalog.items.get(id);
  if(p&&matches(productId,p.id)&&allowedRevision(p.revision)&&selected.size<ownerCap)selected.set(p.id,p);
 }
 if(editing&&!editing.stale)add(editing.item.id);
 if(!inventoryVisible())return selected;
 const shown=[...(ownerObserver?inView:observedRows)].filter(r=>r.isConnected).map(node=>({node,rect:node.getBoundingClientRect()}));
 shown.sort((a,b)=>a.rect.top-b.rect.top);
 for(const {node,rect} of shown){
  if(rect.height>0&&rect.bottom>0&&rect.top<innerHeight&&rect.right>0&&rect.left<innerWidth)add(node.dataset.publishedId);
  if(selected.size>=ownerCap)break;
 }
 return selected;
}
const fingerprint=p=>[p.id,p.revision,p.published,p.salesUnit].join(':');
const scopeKey=scope=>[...scope.values()].map(fingerprint).sort().join('|');
function watchOwnerRows(container){
 ownerObserver?.disconnect();observedRows=new Set();inView=new Set();
 if(manage()&&catalog.owner){
  for(const row of container.querySelectorAll('[data-published-id]')){
   observedRows.add(row);ownerObserver?.observe(row);
  }
 }
 scheduleOwner();
}
function clearOwnerRows(){
 clearTimeout(ownerExpiry);ownerRows=new Map();ownerUntil=0;ownerKey='';
}
function invalidateOwner({reset=false}={}){
 ownerEpoch++;ownerRead?.abort();ownerQueued=false;ownerFresh=false;clearTimeout(ownerTimer);ownerTimer=0;clearOwnerRows();
 if(reset){ownerMode='probe';ownerBlocked=false;ownerLast=-Infinity;}
}
function applyOwnerSnapshot(mode,rows=new Map(),ttl=0,key=''){
 clearOwnerRows();ownerMode=mode;ownerRows=rows;ownerKey=key;
 if(ttl>0){
  ownerUntil=clock()+ttl;
  ownerExpiry=setTimeout(()=>{clearOwnerRows();repaintStock();scheduleOwner({fresh:true});},ttl);
 }
 repaintStock();
}
function readOwnerProjection(data,scope){
 const snapshotMs=typeof data?.snapshotAt==='string'&&/T.*(Z|[+-]\d\d:\d\d)$/.test(data.snapshotAt)?Date.parse(data.snapshotAt):NaN;
 const age=Date.now()-snapshotMs;
 if(data?.mode!=='sandbox'||!Number.isFinite(age)||age < -5000||age>=stockTTL||
   !Array.isArray(data.rows)||data.rows.length>scope.size)fail();
 const rows=new Map(),seen=new Set(),count=n=>Number.isSafeInteger(n)&&n>=0;
 for(const row of data.rows){
  const id=row?.productId,p=scope.get(id);
  if(!p||seen.has(id))fail();
  seen.add(id);
  if(!allowedRevision(row.revision)||row.revision<p.revision||row.published!==p.published||row.salesUnit!==p.salesUnit||
    !nullableInteger(row.stockQuantityMilli,1000000000)||!count(row.reservedUnits)||!count(row.issuedUnits)||
    !(row.availableUnits===null||count(row.availableUnits)&&row.availableUnits<=1000000)||
    ((!p.published||row.stockQuantityMilli===null||p.salesUnit==='piece'&&row.stockQuantityMilli%1000!==0)&&row.availableUnits!==null))continue;
  rows.set(id,{key:fingerprint(p),physical:row.stockQuantityMilli,reserved:row.reservedUnits,issued:row.issuedUnits,available:row.availableUnits});
 }
 return {rows,ttl:stockTTL-Math.max(0,age)};
}
function scheduleOwner({normal=false,fresh=false}={}){
 if(normal)ownerBlocked=false;
 if(!ownerActive()||ownerBlocked)return;
 ownerFresh||=fresh||normal;
 if(ownerRead){ownerQueued=true;return;}
 clearTimeout(ownerTimer);
 ownerTimer=setTimeout(()=>{ownerTimer=0;void refreshOwnerSnapshot();},Math.max(120,ownerGap-(clock()-ownerLast)));
}
async function refreshOwnerSnapshot(){
 if(ownerRead||ownerBlocked||!ownerActive())return;
 const requested=ownerScope(),key=scopeKey(requested),forced=ownerFresh;
 ownerFresh=false;
 if(!requested.size||(!forced&&ownerKey===key&&clock()<ownerUntil))return;
 const generation=ownerEpoch,ctl=new AbortController();
 ownerRead=ctl;ownerLast=clock();
 const timeout=setTimeout(()=>ctl.abort(),6500);
 const params=new URLSearchParams({action:'stock',ids:[...requested.keys()].sort().join(',')});
 try{
  const response=await fetch('/api/medar-products-admin?'+params,{method:'GET',credentials:'same-origin',cache:'no-store',mode:'same-origin',redirect:'error',signal:ctl.signal});
  if(generation!==ownerEpoch)return;
  if(response.status===401||response.status===403){
   window.dispatchEvent(new Event('medar:staff-access-denied'));return;
  }
  if(response.status===404){
   const error=await response.json().catch(()=>null);
   if(generation!==ownerEpoch)return;
   if(error?.error!=='not_found')fail();
   ownerBlocked=true;applyOwnerSnapshot('legacy');void refreshSharedStock();return;
  }
  if(!response.ok)fail();
  const data=await response.json();
  if(generation!==ownerEpoch)return;
  if(key!==scopeKey(ownerScope())){ownerQueued=true;return;}
  const snapshot=readOwnerProjection(data,requested);
  applyOwnerSnapshot('atomic',snapshot.rows,snapshot.ttl,key);
 }catch{
  if(generation===ownerEpoch){ownerBlocked=true;applyOwnerSnapshot('unavailable');}
 }finally{
  clearTimeout(timeout);
  if(ownerRead===ctl){
   ownerRead=null;
   if(ownerQueued){ownerQueued=false;scheduleOwner();}
  }
 }
}
function refreshAvailability(force=false,normal=false){
 if(serverRole==='seller'||catalog.owner===false||ownerMode==='legacy')void refreshSharedStock(force);
 if(manage()&&catalog.owner){
  if(force){invalidateOwner();repaintStock();}
  scheduleOwner({normal,fresh:force});
 }
}

function changeStockSnapshot(rows,until=0){
 stockRows=rows;stockUntil=until;
 clearTimeout(stockExpiry);
 if(until)stockExpiry=setTimeout(()=>{
  stockRows=new Map();stockUntil=0;repaintStock();
 },Math.max(0,until-clock()));
 repaintStock();
}
function pickSnapshot(data,canReadReserve){
 if(!Array.isArray(data?.adjustments))fail();
 const rows=new Map(),validUnits=n=>Number.isSafeInteger(n)&&n>=0&&n<=1000000;
 for(const entry of data.adjustments){
  if(!matches(productId,entry?.productId)||rows.has(entry.productId)||!validUnits(entry.availableUnits))fail();
  const breakdown=Object.hasOwn(entry,'reservedUnits')||Object.hasOwn(entry,'issuedUnits');
  if(breakdown&&(!validUnits(entry.reservedUnits)||!validUnits(entry.issuedUnits)))fail();
  rows.set(entry.productId,{available:entry.availableUnits,reserved:breakdown&&canReadReserve?entry.reservedUnits:null,issued:breakdown&&canReadReserve?entry.issuedUnits:null});
 }
 return rows;
}
function stockReadings(p,owner){
 const fallback=!owner||ownerMode==='legacy';
 const exact=!fallback&&clock()<ownerUntil?ownerRows.get(p.id):null;
 const atomic=exact?.key===fingerprint(p)?exact:null;
 const current=fallback&&p.published&&clock()<stockUntil?stockRows.get(p.id):null;
 const physical=owner?(fallback?warehouse.get(p.id):atomic?.physical):null;
 const rawPhysical=Number.isSafeInteger(physical)&&(p.salesUnit!=='piece'||physical%1000===0)?physical/1000:null;
 const reserved=owner?(fallback?current?.reserved:atomic?.reserved)??null:null;
 const issued=owner?(fallback?current?.issued:atomic?.issued)??null:null;
 return {
  physical:rawPhysical!=null?(issued!=null?Math.max(0,rawPhysical-issued):rawPhysical):null,
  reserved,
  sellable:p.published?(fallback?current?.available:atomic?.available)??null:null,
  note:p.published?(fallback?current:atomic?.available!=null)?'':'Немає актуальних даних':'Приховано з сайту'
 };
}
const stockValue=(p,quantity)=>quantity==null?'—':qtyFormat.format(quantity)+(p.salesUnit==='100g'?' × ':' ')+units.get(p.salesUnit);
function drawStock(node,p,owner,reading=stockReadings(p,owner)){
 const {physical,reserved,sellable,note}=reading;
 const signature=JSON.stringify([p.salesUnit,owner,physical,reserved,sellable,note]);
 if(node.dataset.stockDisplay===signature&&node.childElementCount)return;
 node.dataset.stockDisplay=signature;
 const list=element('dl','med-stock-list');
 function add(key,label,n){
  const pair=element('div','med-stock-pair'),dd=element('dd','med-stock-value',stockValue(p,n));
  dd.setAttribute('data-stock-'+key,'');dd.classList.toggle('med-stock-unknown',n==null);
  pair.append(element('dt','med-stock-name',label),dd);list.append(pair);
 }
 if(owner){add('physical','Доступно до замовлення',sellable);add('reserved','Зарезервовано',reserved);}
 else{add('sellable','Доступно до замовлення',sellable);}
 const caption=element('p','med-stock-note',note);caption.dataset.stockNote='';caption.hidden=!note;
 node.replaceChildren(list,caption);
}
function drawStockCell(td,p,owner){
 const reading=stockReadings(p,owner);
 if(reading.sellable==null)delete td.dataset.sharedSellable;else td.dataset.sharedSellable=String(reading.sellable);
 drawStock(td,p,owner,reading);
}
function drawEditorStock(){
 const p=editing&&manage()&&catalog.owner?catalog.items.get(editing.item.id):null;
 editBreakdown.hidden=!p;
 if(p)drawStock(editBreakdown,p,true);else editBreakdown.replaceChildren();
}
function repaintStock(){
 for(const tr of document.querySelectorAll('#admin-inv-body [data-published-id]')){
  const p=catalog.items.get(tr.dataset.publishedId),td=tr.querySelector('[data-stock-cell]');
  if(p&&td)drawStockCell(td,p,manage()&&catalog.owner);
 }
 drawEditorStock();
}

function readItem(row,categories,owner){
 if(!matches(productId,row?.id)||typeof row.name!=='string'||typeof row.sku!=='string'||
    typeof row.description!=='string'||!categories.has(row.categoryId)||!units.has(row.salesUnit)||
    !allowedPrice(row.priceMinor)||!Array.isArray(row.imageUrls)||row.imageUrls.length>50||
    !row.imageUrls.every(url=>allowedImage(url,row.id))||
    (owner&&(typeof row.published!=='boolean'||!allowedRevision(row.revision)||
     (supportsInventory(row)&&(!nullableInteger(row.stockQuantityMilli,1000000000)||!nullableInteger(row.costMinor,100000000))))))fail();
 return {id:row.id,sku:row.sku,name:row.name,description:row.description,priceMinor:row.priceMinor,
  categoryId:row.categoryId,imageUrls:row.imageUrls.slice(),salesUnit:row.salesUnit,
  published:owner?row.published:true,revision:owner?row.revision:null,
  ...(owner&&supportsInventory(row)?{stockQuantityMilli:row.stockQuantityMilli,costMinor:row.costMinor}:{}),
  search:(row.name+' '+row.sku).toLowerCase()
 };
}
function readCatalog(data,owner){
 if(!Array.isArray(data?.products)||!Array.isArray(data.categories))fail();
 const tree=new Map(),items=new Map(),skus=new Set();
 for(const row of data.categories){
  if(!matches(catId,row?.id)||tree.has(row.id)||
     !(row.parentId===null||matches(catId,row.parentId))||typeof row.name!=='string')fail();
  tree.set(row.id,{...row});
 }
 for(const cat of tree.values()){
  const path=[],seen=new Set();
  let root=cat;
  for(;;){
   if(seen.has(root.id))fail();
   seen.add(root.id);path.unshift(root.name);
   if(root.parentId===null)break;
   root=tree.get(root.parentId);if(!root)fail();
  }
  cat.label=path.join(' → ');
  cat.apitherapy=/^настоянк|^апітерапі/iu.test(root.name.trim());
 }
 for(const row of data.products){
  const item=readItem(row,tree,owner);
  if(items.has(item.id))fail();
  items.set(item.id,item);if(item.sku)skus.add(item.sku);
 }
 return {categories:tree,items,skus,owner};
}
async function request(path,method,signal,body){
 const result=await fetch(path,{
  method,credentials:path==='/api/medar-prom-catalog'?'omit':'same-origin',cache:'no-store',redirect:'error',signal,
  ...(body?{headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}:{})
 });
 if(!result.ok)throw Object.assign(Error('catalog'),{status:result.status});
 return result.json();
}
function setStatus(text='',startOver=false){
 status.hidden=!text; message.textContent=text;retry.hidden=!startOver;
}
async function refresh(){
 if(mutating)return;
 pending?.abort();
 const controller=new AbortController();pending=controller;
 const timer=setTimeout(()=>controller.abort(),12000);
 const signal=controller.signal, owner=serverRole==='owner';
 if(serverRole==='seller')void refreshSharedStock();
 setStatus('Завантажуємо каталог…');
 try{
  let projection,fallback=false;
  try{
   const data=await request(owner?'/api/medar-products-admin':'/api/medar-prom-catalog','GET',signal);
   projection=readCatalog(data,owner);
  }catch(err){
   if(!owner||![401,403,404,503].includes(err.status))throw err;
   fallback=true;
   if(pending!==controller)return;
   // Do not keep author-only rows visible after loss of authorization.
   warehouse.clear();
   if(err.status===401||err.status===403)discardOwnerProjection();
   projection=readCatalog(await request('/api/medar-prom-catalog','GET',signal),false);
  }
  if(pending!==controller)return;
  catalog=projection;staleRows.clear();warehouse.clear();
  if(owner&&!fallback)for(const item of projection.items.values())if(supportsInventory(item))warehouse.set(item.id,item.stockQuantityMilli);
  renderAdmin();drawEditorStock();refreshAvailability(false,true);
  if(fallback)setStatus('Редагування каталогу недоступне.',true);else setStatus();
 }catch{
  if(pending===controller){
   warehouse.clear();invalidateOwner();repaintStock();setStatus('Не вдалося завантажити каталог.',true);
  }
 }finally{
  clearTimeout(timer);if(pending===controller)pending=null;
 }
}
const visible=p=>p.published||manage();
const enabled=p=>manage()&&allowedRevision(p?.revision)&&!mutating&&staleRows.get(p.id)!==p.revision;
function element(tag,css,text){
 const e=document.createElement(tag);e.className=css;
 if(text!==undefined)e.textContent=text;
 return e;
}
function action(klass,name,title,fn){
 const b=element('button',klass,name);b.type='button';b.title=title;b.onclick=fn;return b;
}
function isLowStock(p){
 if(window.__medarLiveLowIds instanceof Set)return window.__medarLiveLowIds.has(p.id);
 const reading=stockReadings(p,catalog.owner&&serverRole==='owner');
 if(typeof reading.sellable==='number')return reading.sellable<5;
 if(typeof reading.physical==='number')return reading.physical<5;
 const milli=typeof p.stockQuantityMilli==='number'?p.stockQuantityMilli:warehouse.get(p.id);
 return typeof milli==='number'?milli<5000:false;
}
function syncGroupFilterOptions(){
 const sel=$('admin-inv-group');
 if(!sel)return;
 const prev=sel.value;
 const entries=[...catalog.categories.values()].sort((a,b)=>a.label.localeCompare(b.label,'uk'));
 const frag=document.createDocumentFragment();
 const allOpt=document.createElement('option');allOpt.value='';allOpt.textContent='Усі групи';frag.append(allOpt);
 for(const cat of entries){
  const opt=document.createElement('option');opt.value=cat.id;opt.textContent=cat.label;frag.append(opt);
 }
 sel.replaceChildren(frag);
 sel.value=catalog.categories.has(prev)?prev:'';
}
function inCategoryBranch(catId,targetId){
 let cur=catId;const seen=new Set();
 while(cur&&!seen.has(cur)){
  if(cur===targetId)return true;
  seen.add(cur);
  cur=catalog.categories.get(cur)?.parentId||null;
 }
 return false;
}
function stockSortValue(p){
 const reading=stockReadings(p,catalog.owner&&serverRole==='owner');
 if(typeof reading.sellable==='number')return reading.sellable;
 if(typeof reading.physical==='number')return reading.physical;
 const milli=typeof p.stockQuantityMilli==='number'?p.stockQuantityMilli:warehouse.get(p.id);
 return typeof milli==='number'?milli/1000:-1;
}
function appendRows(container,query,filter,owner){
 syncGroupFilterOptions();
 const inlineQ=($('admin-inv-search')?.value||'').trim().toLowerCase();
 const q=inlineQ||(query||'').trim().toLowerCase();
 const topQ=$('admin-q');if(topQ&&document.activeElement===$('admin-inv-search')&&topQ.value!==$('admin-inv-search').value)topQ.value=$('admin-inv-search').value;
 const invQ=$('admin-inv-search');if(invQ&&document.activeElement===topQ&&invQ.value!==topQ.value)invQ.value=topQ.value;
 const group=$('admin-inv-group')?.value||'';
 const sortMode=$('admin-inv-sort')?.value||'default';
 const shownEl=$('admin-inv-shown');
 if(filter!=='all'&&filter!=='apitherapy'&&filter!=='low'){if(shownEl)shownEl.textContent='';watchOwnerRows(container);return;}
 const list=[];
 for(const p of catalog.items.values()){
  const catLabel=(catalog.categories.get(p.categoryId)?.label||'').toLowerCase();
  if(!visible(p)||(q&&!p.search.includes(q)&&!catLabel.includes(q))||
     (group&&!inCategoryBranch(p.categoryId,group))||
     (filter==='apitherapy'&&!catalog.categories.get(p.categoryId)?.apitherapy)||
     (filter==='low'&&!isLowStock(p)))continue;
  list.push(p);
 }
 if(sortMode==='name-asc')list.sort((a,b)=>a.name.localeCompare(b.name,'uk'));
 else if(sortMode==='name-desc')list.sort((a,b)=>b.name.localeCompare(a.name,'uk'));
 else if(sortMode==='price-asc')list.sort((a,b)=>(a.priceMinor||0)-(b.priceMinor||0));
 else if(sortMode==='price-desc')list.sort((a,b)=>(b.priceMinor||0)-(a.priceMinor||0));
 else if(sortMode==='stock-asc')list.sort((a,b)=>stockSortValue(a)-stockSortValue(b));
 else if(sortMode==='stock-desc')list.sort((a,b)=>stockSortValue(b)-stockSortValue(a));
 else if(sortMode==='sku-asc')list.sort((a,b)=>(a.sku||'').localeCompare(b.sku||'','uk'));
 if(shownEl)shownEl.textContent=`Показано: ${list.length}`;
 const fragment=document.createDocumentFragment();
 for(const p of list){
  const canEdit=owner&&allowedRevision(p.revision);
  const row=element('tr','hover:bg-[#FAF9F6]');row.setAttribute('role','row');row.dataset.publishedId=p.id;
  const heading=row.insertCell();heading.setAttribute('role','cell');heading.className='py-3 px-4';
  const line=element('div','flex items-center gap-3');
  const img=element('img','w-10 h-10 rounded-xl bg-[#F5F5F7] object-contain p-1 shrink-0');
  img.alt='';img.loading='lazy';img.referrerPolicy='no-referrer';
  img.addEventListener('error',()=>{img.src=fallbackPhoto;},{once:true});
  img.src=p.imageUrls[0]||fallbackPhoto;
  const labels=element('div','');labels.style.overflowWrap='anywhere';
  const name=canEdit?action('font-bold text-[#18181B] text-left hover:underline cursor-pointer',p.name,'Редагувати товар',()=>open(p.id)):
   element('div','font-bold text-[#18181B]',p.name);
  const disabled=!enabled(p);
  if(canEdit){name.disabled=disabled;name.dataset.catalogAction='name';}
  const sku=element('div','text-[#71717A] font-mono text-[11px]',[p.sku,units.get(p.salesUnit)].filter(Boolean).join(' • '));
  labels.append(name,sku);line.append(img,labels);heading.append(line);
  function cell(text='',css='text-[#71717A]'){
   const td=row.insertCell();td.setAttribute('role','cell');td.className='py-3 px-3 '+css;td.textContent=text;return td;
  }
  const priceCell=cell(priceFormat.format(p.priceMinor/100)+' ₴','font-bold tabular');
  const dPct=getSavedDiscount(p.id);
  if(dPct>0){
   const pill=element('span','ml-1.5 inline-block px-1.5 py-0.5 rounded bg-[#FEF3C7] text-[#92400E] text-[10px] font-bold','Акція −'+dPct+'%');
   priceCell.append(pill);
  }
  const quantityCell=cell('','tabular');quantityCell.dataset.stockCell='';
  drawStockCell(quantityCell,p,owner&&manage()&&catalog.owner);
  if(owner)cell(p.costMinor==null||!p.priceMinor?'—':Math.round((p.priceMinor-p.costMinor)/p.priceMinor*100)+'%');
  const channel=cell(canEdit?'':p.published?'Сайт':'—'),actions=cell(canEdit?'':'—','text-right text-[#71717A]');
  if(canEdit){
   const sw=action('flex items-center gap-1.5 cursor-pointer text-[11px]','', 'Показувати на сайті',()=>void update(p,changes(p,{published:!p.published}),'PATCH','site'));
   sw.dataset.catalogAction='site';sw.disabled=disabled;sw.setAttribute('role','switch');sw.setAttribute('aria-checked',String(p.published));
   sw.append(element('span','toggle-pill '+(p.published?'toggle-on':'toggle-off')),element('span','','Сайт'));
   channel.append(sw);
   const buttons=element('div','inline-flex items-center justify-end gap-1.5');
   const edit=action('px-2.5 py-1.5 rounded-lg bg-[#F4F3EF] hover:bg-[#EAE8E2] text-[#18181B] font-semibold cursor-pointer','Ред.','Редагувати товар і фото',()=>open(p.id));
   const del=action('px-2 py-1.5 rounded-lg bg-[#FEE2E2] hover:bg-[#FECACA] text-[#B91C1C] font-bold cursor-pointer','✕','Видалити товар',()=>remove(p.id,false));
   edit.dataset.catalogAction='edit';del.dataset.catalogAction='remove';edit.disabled=del.disabled=disabled;
   buttons.append(edit,del);actions.append(buttons);
  }
  fragment.append(row);
 }
 container.append(fragment);watchOwnerRows(container);
}
function lineImages(text){
 return text.split(/\r?\n/).map(line=>line.trim()).filter(Boolean);
}
function editMessage(text=''){
 editStatus.textContent=text;editStatus.hidden=!text;
}
function showCategoryOptions(p){
 const entries=[...catalog.categories.values()].sort((a,b)=>a.label.localeCompare(b.label,'uk'));
 const fragment=document.createDocumentFragment();
 for(const cat of entries){
  const option=action('', '', cat.label,()=>selectEditCat(cat.id,cat.label));
  option.dataset.epCatOpt=cat.id;option.append(element('span','',cat.label),element('span','shrink-0',''));
  fragment.append(option);
 }
 categoriesMenu.replaceChildren(fragment);
 selectEditCat(p.categoryId,catalog.categories.get(p.categoryId).label);
}
function focusRow(p,kind='edit'){
 const target=document.querySelector(`[data-published-id="${p.id}"] [data-catalog-action="${kind}"]`)||$('admin-q');
 target?.focus({preventScroll:true});
}
const gallery=window.MedarProductPhotos({
 live:()=>Boolean(manage()&&editing&&!editing.stale&&!modal.classList.contains('hidden')),
 allowedImage, metadata:()=>({name:$('ep-name').value.trim(),category:Array.from(catalog.categories.get($('ep-cat').value)?.name||'').slice(0,120).join(''),pack:'',provider:resolveAiProvider()}),
 busy:pending=>{if(editing&&!editing.stale&&!mutating)saveButton.disabled=pending;}
});
const DISC_KEY='medar-product-discounts-v1';
let discountsMap={};
try{const raw=JSON.parse(localStorage.getItem(DISC_KEY)||'{}');if(raw&&typeof raw==='object'&&!Array.isArray(raw))discountsMap=raw;}catch{}
const getSavedDiscount=id=>{const n=Number(discountsMap?.[id]);return Number.isInteger(n)&&n>=1&&n<=99?n:0;};
function persistLocalDiscounts(){try{localStorage.setItem(DISC_KEY,JSON.stringify(discountsMap));}catch{}}
async function loadDiscounts(){
 try{
  const r=await fetch('/api/medar-settings?section=discounts',{cache:'no-store',credentials:'same-origin'});
  if(r.ok){
   const data=await r.json();
   if(data&&typeof data.discounts==='object'&&data.discounts){
    discountsMap={...(data.persistent?{}:discountsMap),...data.discounts};
    persistLocalDiscounts();
    renderAdmin();
   }
  }
 }catch{}
}
async function saveDiscount(id,pct){
 const prev=getSavedDiscount(id);
 if(pct===prev)return false;
 if(pct===0)delete discountsMap[id];
 else discountsMap[id]=pct;
 persistLocalDiscounts();
 try{
  const r=await fetch('/api/medar-settings?section=discounts',{
   method:'PATCH',credentials:'same-origin',
   headers:{'Content-Type':'application/json',Accept:'application/json'},
   body:JSON.stringify({productId:id,percent:pct})
  });
  if(r.ok){
   const data=await r.json();
   if(data&&typeof data.discounts==='object'&&data.discounts){discountsMap=data.discounts;persistLocalDiscounts();}
   window.MedarStore?.notifyAdminSync?.('discounts');
   return true;
  }
  const err=await r.json().catch(()=>({}));
  if(typeof toast==='function'){
   toast(err?.error==='grant_required'?'Потрібно виконати GRANT UPDATE(product_discounts) у Supabase.':'Не вдалося зберегти акцію на сервері ('+r.status+').','warn');
  }
 }catch{
  if(typeof toast==='function')toast('Помилка мережі при збереженні акції.','warn');
 }
 return false;
}
void loadDiscounts();
let translationsMap={};
function getSavedTranslation(id){
 const t=translationsMap?.[id];
 return {nameRu:typeof t?.nameRu==='string'?t.nameRu:'',descriptionRu:typeof t?.descriptionRu==='string'?t.descriptionRu:''};
}
async function loadTranslations(){
 try{
  const r=await fetch('/api/medar-settings?section=translations',{method:'GET',cache:'no-store',credentials:'same-origin',headers:{Accept:'application/json'}});
  if(r.ok){
   const data=await r.json();
   if(data&&typeof data.products==='object'&&data.products)translationsMap=data.products;
  }
 }catch{}
}
async function saveTranslation(id,nameRu,descriptionRu){
 const cleanName=String(nameRu||'').trim();
 const cleanDesc=String(descriptionRu||'').trim();
 try{
  const r=await fetch('/api/medar-settings?section=translations',{
   method:'PATCH',credentials:'same-origin',
   headers:{'Content-Type':'application/json',Accept:'application/json'},
   body:JSON.stringify({productId:id,nameRu:cleanName,descriptionRu:cleanDesc})
  });
  if(r.ok){
   if(cleanName||cleanDesc)translationsMap[id]={nameRu:cleanName,descriptionRu:cleanDesc};
   else delete translationsMap[id];
   window.MedarStore?.notifyAdminSync?.('translations');
   return true;
  }
  const err=await r.json().catch(()=>({}));
  if(typeof toast==='function'){
   toast(err?.error==='migration_required'?'Потрібно виконати міграцію 202612230006_product_ru_translations.sql у Supabase.':'Не вдалося зберегти RU-переклад ('+r.status+').','warn');
  }
 }catch{
  if(typeof toast==='function')toast('Помилка мережі при збереженні RU-перекладу.','warn');
 }
 return false;
}
function bindAiRuButton(){
 const btn=$('ep-ai-ru-btn');
 if(!btn||btn.dataset.bound==='1')return;
 btn.dataset.bound='1';
 btn.addEventListener('click',async()=>{
  const name=($('ep-name')?.value||'').trim();
  const description=($('ep-desc')?.value||'').trim();
  const statusEl=$('ep-ru-status');
  if(!name){if(typeof toast==='function')toast('Спочатку вкажіть українську назву товару.','warn');return;}
  const prev=btn.textContent;
  btn.disabled=true;btn.textContent='Перекладаємо…';
  if(statusEl){statusEl.hidden=false;statusEl.textContent='Генерація перекладу…';}
  try{
   const r=await fetch('/api/medar-settings?section=translations',{
    method:'POST',credentials:'same-origin',
    headers:{'Content-Type':'application/json',Accept:'application/json'},
    body:JSON.stringify({name,description})
   });
   const data=await r.json().catch(()=>({}));
   if(!r.ok){
    const msg=data?.error==='not_configured'?'На сервері не налаштовано GEMINI_API_KEY або OPENAI_API_KEY.':'Не вдалося перекласти ('+r.status+').';
    if(statusEl)statusEl.textContent=msg;
    if(typeof toast==='function')toast(msg,'warn');
    return;
   }
   if($('ep-name-ru')&&data.nameRu)$('ep-name-ru').value=data.nameRu;
   if($('ep-desc-ru')&&typeof data.descriptionRu==='string')$('ep-desc-ru').value=data.descriptionRu;
   if(statusEl)statusEl.textContent='Переклад заповнено. Натисніть «Зберегти», щоб зберегти в БД.';
   if(typeof toast==='function')toast('RU-переклад готовий! Перевірте та збережіть товар.','ok');
  }catch{
   if(statusEl)statusEl.textContent='Помилка мережі при перекладі.';
  }finally{
   btn.disabled=false;btn.textContent=prev;
  }
 });
}
void loadTranslations();
function open(id){
 const p=catalog.items.get(id);
 if(!p)return false; // Ordinary products continue through the existing editor.
 if(!enabled(p))return true;
 if(editing)close();
 editing={item:p,stale:false};modal.dataset.sharedProduct='';
 $('ep-id').value=p.id;
 $('ep-modal-title').textContent='Редагування: '+p.name;
 $('ep-modal-sku-hint').textContent='SKU: '+p.sku;
 $('ep-name').value=p.name;$('ep-sku').value=p.sku;$('ep-sku').readOnly=true;
 $('ep-desc').value=p.description;$('ep-site').checked=p.published;
 gallery.open(p);
 editPrice.value=(p.priceMinor/100).toFixed(2);editPrice.required=true;
 const discField=$('ep-discount');if(discField)discField.value=String(getSavedDiscount(p.id));
 const tr=getSavedTranslation(p.id);
 if($('ep-name-ru'))$('ep-name-ru').value=tr.nameRu;
 if($('ep-desc-ru'))$('ep-desc-ru').value=tr.descriptionRu;
 const ruStatus=$('ep-ru-status');if(ruStatus){ruStatus.hidden=true;ruStatus.textContent='';}
 bindAiRuButton();
 inventoryBlock.hidden=!supportsInventory(p);
 stock.disabled=cost.disabled=inventoryBlock.hidden;
 stock.step=p.salesUnit==='piece'?'1':'0.001';
 stock.inputMode=p.salesUnit==='piece'?'numeric':'decimal';
 $('ep-published-stock-unit').textContent=' ('+units.get(p.salesUnit)+')';
 stock.value=p.stockQuantityMilli==null?'':String(p.stockQuantityMilli/1000);
 cost.value=p.costMinor==null?'':(p.costMinor/100).toFixed(2);
 showCategoryOptions(p);editMessage();saveButton.disabled=false;deleteButton.disabled=false;
 drawEditorStock();modal.classList.remove('hidden');modal.firstElementChild.scrollTop=0;scheduleOwner();
 $('ep-name').focus({preventScroll:true});
 return true;
}
function close(force=false){
 if(!editing)return;
 if(mutating&&!force)return false;
 const p=editing.item;
 editing=null;gallery.close();delete modal.dataset.sharedProduct;
 $('ep-sku').readOnly=false;editPrice.required=false;saveButton.disabled=false;deleteButton.disabled=false;
 stock.disabled=cost.disabled=true;inventoryBlock.hidden=true;stock.value='';cost.value='';drawEditorStock();
 closeEditCatMenu();categoriesMenu.replaceChildren();populateAdminCatMenus();editMessage();
 focusRow(p);scheduleOwner();
}
function discardOwnerProjection(){
 accessGeneration++;warehouse.clear();invalidateOwner({reset:true});
 catalog={categories:new Map(),items:new Map(),skus:new Set()};
 if(editing){close(true);modal.classList.add('hidden');}
 renderAdmin();drawEditorStock();
}
function changes(p,fields={}){
 return {id:p.id,revision:p.revision,name:p.name,description:p.description,
  priceMinor:p.priceMinor,categoryId:p.categoryId,imageUrls:p.imageUrls,published:p.published,
  ...(supportsInventory(p)?{stockQuantityMilli:p.stockQuantityMilli,costMinor:p.costMinor}:{}),...fields};
}
const identical=(a,b)=>['name','description','priceMinor','categoryId','published','stockQuantityMilli','costMinor'].every(key=>a[key]===b[key])&&
 a.imageUrls.length===b.imageUrls.length&&a.imageUrls.every((image,i)=>image===b.imageUrls[i]);
function scaledOrNull(field,digits){
 if(!field.validity.valid){field.reportValidity();return undefined;}
 if(field.value==='')return null;
 const m=/^(\d{1,7})(?:\.(\d{1,3}))?$/.exec(field.value);
 if(!m||(m[2]?.length||0)>digits)return undefined;
 return Number(m[1])*10**digits+Number((m[2]||'').padEnd(digits,'0'));
}
function save(){
 if(!editing)return false;
 const {item:p,stale}=editing;
 if(stale||!enabled(p))return true;
 const name=$('ep-name').value.trim(),desc=$('ep-desc').value;
 const description=desc===p.description.replace(/\r\n?/g,'\n')?p.description:desc;
 const categoryId=$('ep-cat').value;
 if(!name||[...name].length>200){editMessage('Назва має містити від 1 до 200 символів.');return true;}
 if([...description].length>12000){editMessage('Опис має містити не більше 12 000 символів.');return true;}
 if(!catalog.categories.has(categoryId)){editMessage('Оберіть категорію.');return true;}
 const raw=editPrice.value;const [whole,fraction='']=raw.split('.');
 const priceMinor=Number(whole)*100+Number(fraction.padEnd(2,'0'));
 if(!/^\d{1,7}(?:\.\d{1,2})?$/.test(raw)||!allowedPrice(priceMinor)||priceMinor<1){
  editMessage('Вкажіть ціну від 0,01 до 1 000 000 грн.');return true;
 }
 const discRaw=Number($('ep-discount')?.value||0);
 const discPct=Number.isFinite(discRaw)?Math.max(0,Math.min(99,Math.round(discRaw))):0;
 const discChanged=discPct!==getSavedDiscount(p.id);
 const prevTr=getSavedTranslation(p.id);
 const nextNameRu=($('ep-name-ru')?.value||'').trim();
 const nextDescRu=($('ep-desc-ru')?.value||'').trim();
 const trChanged=nextNameRu!==prevTr.nameRu||nextDescRu!==prevTr.descriptionRu;
 const snapshot=gallery.snapshot();
 if(!snapshot)return true;
 const imageUrls=snapshot.map(photo=>photo.url||null);
 const inventory={};
 if(supportsInventory(p)){
  inventory.stockQuantityMilli=scaledOrNull(stock,3);inventory.costMinor=scaledOrNull(cost,2);
  if(inventory.stockQuantityMilli===undefined||inventory.costMinor===undefined){
   const field=inventory.stockQuantityMilli===undefined?stock:cost;
   field.focus();return true;
  }
 }
 const next=changes(p,{name,description,priceMinor,categoryId,imageUrls,published:$('ep-site').checked,...inventory});
 if(identical(next,p)){
  if(discChanged){
   void saveDiscount(p.id,discPct).then(ok=>{renderAdmin();if(ok)toast(discPct>0?`Акцію −${discPct}% застосовано (ціна в адмінці без змін).`:'Акцію прибрано.','ok');});
  }
  if(trChanged){
   void saveTranslation(p.id,nextNameRu,nextDescRu).then(ok=>{if(ok)toast('RU-переклад товару збережено.','ok');});
  }
  closeEditProductModal();return true;
 }
 if(discChanged)void saveDiscount(p.id,discPct);
 if(trChanged)void saveTranslation(p.id,nextNameRu,nextDescRu);
 void update(p,next,'PATCH','edit',true,snapshot);
 return true;
}
function remove(id,fromModal){
 const p=fromModal&&editing?.item.id===id?editing.item:catalog.items.get(id);
 if(!p)return false;
 if(!enabled(p)||(fromModal&&editing?.stale))return true;
 if(window.confirm(`Видалити товар «${p.name}» (${p.sku}) з каталогу та вітрини?`))
  void update(p,{id,revision:p.revision},'DELETE','remove',fromModal);
 return true;
}
async function update(p,body,method,focus,fromModal=false,photoSnapshot=null){
 if(!enabled(p))return;
 mutating=true;const accessAtStart=accessGeneration;invalidateOwner();
 pending?.abort();pending=null;setStatus();
 const restore=[];
 if(fromModal){
  for(const field of form.elements)if(!field.disabled){restore.push(field);field.disabled=true;}
  closeEditCatMenu();modal.setAttribute('aria-busy','true');editMessage();
 }
 renderAdmin();
 let success=false,reload=false,lostAccess=false;
 try{
  if(photoSnapshot){
   const imageUrls=await gallery.resolveForSave(p.id,photoSnapshot);
   if(accessAtStart!==accessGeneration||editing?.item!==p||!manage())throw Error('editor changed');
   body={...body,imageUrls};
  }
  const reply=await request('/api/medar-products-admin',method,AbortSignal.timeout(12000),body);
  if(accessAtStart!==accessGeneration)return;
  if(method==='DELETE'){
   if(reply?.id!==p.id||reply.revision!==p.revision+1||reply.archived!==true)fail();
   catalog.items.delete(p.id);catalog.skus.delete(p.sku);warehouse.delete(p.id);
  }else{
   const updated=readItem(reply?.product,catalog.categories,true);
   if(updated.id!==p.id||updated.revision!==p.revision+1||updated.sku!==p.sku||updated.published!==body.published||
    !identical(updated,body))fail();
   catalog.items.set(p.id,updated);
   if(supportsInventory(updated))warehouse.set(p.id,updated.stockQuantityMilli);else warehouse.delete(p.id);
  }
  success=true;
  window.MedarStore?.notifyAdminSync?.('catalog');
  if(method==='DELETE')toast(`Товар «${p.name}» видалено з каталогу.`);
  else if(focus==='site')toast(body.published?'Товар показано на сайті.':'Товар приховано з сайту.');
  else toast(`Товар «${p.name}» збережено.`);
 }catch(error){
  if(accessAtStart!==accessGeneration)return;
  lostAccess=[401,403].includes(error.status);
  reload=lostAccess||[404,409].includes(error.status);
  const text=error.status===409?'Товар уже змінився. Відкрийте його знову.':
   error.status===404?'Товар більше недоступний.':
   lostAccess?'Редагування недоступне. Увійдіть ще раз.':
   [400,422].includes(error.status)?'Перевірте назву, опис, ціну, категорію та фото. HTML не підходить.':
   'Не вдалося підтвердити зміни. Спробуйте ще раз.';
  if(reload)staleRows.set(p.id,p.revision);
  if(fromModal&&editing){editMessage(text);editing.stale=reload;}else toast(text,'warn');
 }finally{
  mutating=false;
  restore.forEach(field=>field.disabled=false);
  modal.removeAttribute('aria-busy');
  if(fromModal&&editing?.stale)saveButton.disabled=deleteButton.disabled=true;
  const currentAccess=accessAtStart===accessGeneration;
  if(currentAccess&&lostAccess)discardOwnerProjection();
  else renderAdmin();
  if(currentAccess){
   if(success&&fromModal)closeEditProductModal();
   else if(!fromModal&&!lostAccess)focusRow(p,focus);
   if(reload)void refresh();
   if(success)refreshAvailability(true);else if(!reload)scheduleOwner({fresh:true});
  }
 }
}
$('ep-img-preview').addEventListener('error',e=>{
 if(editing&&e.target.getAttribute('src')!==fallbackPhoto)e.target.src=fallbackPhoto;
});
async function refreshSharedStock(force=false){
 if(!force&&(stockRequest||clock()-lastStockAttempt<10000))return;
 if(force)changeStockSnapshot(new Map());
 stockRequest?.abort();
 const controller=new AbortController();stockRequest=controller;lastStockAttempt=clock();
 const timer=setTimeout(()=>controller.abort(),6500);
 try{
  const response=await fetch('/api/medar-cod?action=pickup-stock',{credentials:'omit',cache:'no-store',mode:'same-origin',redirect:'error',signal:controller.signal});
  if(!response.ok)fail();
  const snapshot=pickSnapshot(await response.json(),serverRole==='owner');
  if(stockRequest===controller)changeStockSnapshot(snapshot,clock()+stockTTL);
 }catch{
  if(stockRequest===controller)changeStockSnapshot(new Map());
 }finally{
  clearTimeout(timer);
  if(stockRequest===controller)stockRequest=null;
 }
}
const refreshInventoryStock=(normal=false)=>{
 if(document.visibilityState==='visible'&&(inventoryVisible()||editing))refreshAvailability(false,normal===true);
};
window.addEventListener('focus',refreshInventoryStock);
document.addEventListener('visibilitychange',refreshInventoryStock);
document.addEventListener('scroll',()=>{if(!ownerObserver)scheduleOwner();},{passive:true,capture:true});
window.addEventListener('resize',()=>{if(!ownerObserver)scheduleOwner();},{passive:true});
window.addEventListener('medar:orders-changed',()=>refreshAvailability(true));
window.addEventListener('medar:staff-access-denied',()=>{
 if(serverRole!=='owner')return;
 pending?.abort();pending=null;
 stockRequest?.abort();stockRequest=null;lastStockAttempt=-Infinity;
 discardOwnerProjection();changeStockSnapshot(new Map());
 setStatus('Редагування каталогу недоступне.',true);
});
window.addEventListener('pagehide',()=>{
 stockRequest?.abort();stockRequest=null;lastStockAttempt=-Infinity;invalidateOwner({reset:true});changeStockSnapshot(new Map());
});
window.addEventListener('pageshow',refreshInventoryStock);
new MutationObserver(refreshInventoryStock).observe($('apanel-inv'),{attributes:true,attributeFilter:['class']});
setInterval(()=>refreshInventoryStock(true),15000);
window.MedarAdminCatalog=Object.freeze({
 refresh,open,close,save,remove,appendRows,
 count:()=>[...catalog.items.values()].filter(visible).length,
 localRows:list=>list.filter(p=>!catalog.items.has(p.id)&&!catalog.skus.has(p.sku)),
});
inventoryBlock.hidden=true;stock.disabled=cost.disabled=true;
retry.onclick=refresh;void refresh();
})();
