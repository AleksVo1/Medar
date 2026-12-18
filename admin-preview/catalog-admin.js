(()=>{
'use strict';
// Shared inventory is persisted by the server, never copied to browser stock or POS.
const $=id=>document.getElementById(id);
const modal=$('edit-product-modal'), status=$('admin-catalog-status');
if(!modal||!status||!['owner','seller'].includes(serverRole))return;
const message=$('admin-catalog-message'),retry=$('admin-catalog-retry');
const form=modal.querySelector('form'),saveButton=form.querySelector('button[type=submit]');
const deleteButton=form.querySelector('button[onclick^="deleteProduct"]'), editStatus=$('ep-product-status');
const categoriesMenu=$('ep-cat-menu'),photos=$('ep-published-photos'),editPrice=$('ep-price');
const stock=$('ep-published-stock'),cost=$('ep-published-cost'),inventoryBlock=stock.closest('[data-catalog-inventory]');
const supportsInventory=p=>Object.hasOwn(p,'stockQuantityMilli')&&Object.hasOwn(p,'costMinor');
const nullableInteger=(n,max)=>n===null||(Number.isSafeInteger(n)&&n>=0&&n<=max);
const units=new Map([['piece','шт.'],['kilogram','кг'],['100g','100 г']]);
const catId=/^\d{1,24}$/;
const productId=/^(?:nuts-mix|prom-\d{1,24})$/;
const cdn=/^https:\/\/images\.prom\.ua\/[A-Za-z0-9_./%~-]+\.(?:jpg|jpeg|png|webp|gif|avif)$/;
const matches=(pattern,value)=>typeof value==='string'&&pattern.test(value);
const allowedImage=url=>matches(cdn,url)&&!url.includes('..');
const allowedPrice=price=>Number.isSafeInteger(price)&&price>=0&&price<=100000000;
const allowedRevision=value=>Number.isSafeInteger(value)&&value>=1;
const priceFormat=new Intl.NumberFormat('uk-UA',{maximumFractionDigits:2});
const qtyFormat=new Intl.NumberFormat('uk-UA',{maximumFractionDigits:3});
const fallbackPhoto='/assets/logo_medar.webp';
const staleRows=new Map();
const manage=()=>serverRole==='owner'&&adminUi.role==='owner';
const fail=()=>{throw Error('invalid catalog')};
let catalog={categories:new Map(),items:new Map(),skus:new Set()},pending=null,editing=null,mutating=false;

function readItem(row,categories,owner){
 if(!matches(productId,row?.id)||typeof row.name!=='string'||typeof row.sku!=='string'||
    typeof row.description!=='string'||!categories.has(row.categoryId)||!units.has(row.salesUnit)||
    !allowedPrice(row.priceMinor)||!Array.isArray(row.imageUrls)||row.imageUrls.length>50||
    !row.imageUrls.every(allowedImage)||
    (owner&&(typeof row.published!=='boolean'||!allowedRevision(row.revision)||
     (supportsInventory(row)&&(!nullableInteger(row.stockQuantityMilli,1000000000)||!nullableInteger(row.costMinor,100000000))))))fail();
 return {id:row.id,sku:row.sku,name:row.name,description:row.description,priceMinor:row.priceMinor,
  categoryId:row.categoryId,imageUrls:row.imageUrls.slice(),salesUnit:row.salesUnit,
  published:owner?row.published:true,revision:owner?row.revision:null,
  ...(owner&&supportsInventory(row)?{stockQuantityMilli:row.stockQuantityMilli,costMinor:row.costMinor}:{}),
  ...(!owner&&Number.isSafeInteger(row.availableUnits)&&row.availableUnits>=0?{availableUnits:row.availableUnits}:{}),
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
 return {categories:tree,items,skus};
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
 void refreshSharedStock();
 setStatus('Завантажуємо каталог…');
 try{
  let projection,fallback=false;
  try{
   const data=await request(owner?'/api/medar-products-admin':'/api/medar-prom-catalog','GET',signal);
   projection=readCatalog(data,owner);
  }catch(err){
   if(!owner||![403,404,503].includes(err.status))throw err;
   fallback=true;
   if(pending!==controller)return;
   // Do not keep author-only rows visible after loss of authorization.
   if(err.status===403){
    catalog={categories:new Map(),items:new Map(),skus:new Set()};
    renderAdmin();
   }
   projection=readCatalog(await request('/api/medar-prom-catalog','GET',signal),false);
  }
  if(pending!==controller)return;
  catalog=projection;staleRows.clear();renderAdmin();
  if(fallback)setStatus('Редагування каталогу недоступне.',true);else setStatus();
 }catch{
  if(pending===controller)setStatus('Не вдалося завантажити каталог.',true);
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
function appendRows(container,query,filter,owner){
 if(filter!=='all'&&filter!=='apitherapy')return;
 const fragment=document.createDocumentFragment();
 for(const p of catalog.items.values()){
  if(!visible(p)||(query&&!p.search.includes(query))||
     (filter==='apitherapy'&&!catalog.categories.get(p.categoryId)?.apitherapy))continue;
  const canEdit=owner&&allowedRevision(p.revision);
  const row=element('tr','hover:bg-[#FAF9F6]');row.dataset.publishedId=p.id;
  const heading=row.insertCell();heading.className='py-3 px-4';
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
   const td=row.insertCell();td.className='py-3 px-3 '+css;td.textContent=text;return td;
  }
  cell(priceFormat.format(p.priceMinor/100)+' ₴','font-bold tabular');
  const quantityCell=cell('','tabular'), balance=window.MedarSharedStock?.get(p.id);
  const physical=owner&&p.stockQuantityMilli!=null?p.stockQuantityMilli/1000:null;
  const quantity=n=>qtyFormat.format(n)+' '+units.get(p.salesUnit);
  const untouched=physical!=null&&p.published&&window.MedarSharedStock?.verified()?Math.floor(physical):null;
  const base=p.availableUnits??untouched;
  if(balance || base!=null){
   const display=base==null?balance.availableUnits:balance?Math.min(base,balance.availableUnits):base;
   quantityCell.dataset.sharedSellable=String(display);
   quantityCell.append(element('div','font-semibold','В наявності · '+quantity(display)));
   if(physical!=null)quantityCell.append(element('div','text-[#71717A]','Залишок · '+quantity(physical)));
  }else quantityCell.textContent=physical==null?'—':quantity(physical);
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
 container.append(fragment);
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
 $('ep-img-preview').referrerPolicy='no-referrer';
 $('ep-img-preview').src=p.imageUrls[0]||fallbackPhoto;
 photos.value=p.imageUrls.join('\n');
 editPrice.value=(p.priceMinor/100).toFixed(2);editPrice.required=true;
 inventoryBlock.hidden=!supportsInventory(p);
 stock.disabled=cost.disabled=inventoryBlock.hidden;
 stock.step=p.salesUnit==='piece'?'1':'0.001';
 stock.inputMode=p.salesUnit==='piece'?'numeric':'decimal';
 $('ep-published-stock-unit').textContent=' ('+units.get(p.salesUnit)+')';
 stock.value=p.stockQuantityMilli==null?'':String(p.stockQuantityMilli/1000);
 cost.value=p.costMinor==null?'':(p.costMinor/100).toFixed(2);
 showCategoryOptions(p);editMessage();saveButton.disabled=false;deleteButton.disabled=false;
 modal.classList.remove('hidden');modal.firstElementChild.scrollTop=0;
 $('ep-name').focus({preventScroll:true});
 return true;
}
function close(){
 if(!editing)return;
 if(mutating)return false;
 const p=editing.item;
 editing=null;delete modal.dataset.sharedProduct;
 $('ep-sku').readOnly=false;editPrice.required=false;saveButton.disabled=false;deleteButton.disabled=false;
 stock.disabled=cost.disabled=true;inventoryBlock.hidden=true;stock.value='';cost.value='';
 closeEditCatMenu();categoriesMenu.replaceChildren();populateAdminCatMenus();editMessage();
 focusRow(p);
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
 const imageUrls=photos.value===p.imageUrls.join('\n')?p.imageUrls:lineImages(photos.value);
 if(imageUrls.length>50||!imageUrls.every(allowedImage)){
  editMessage('Додайте не більше 50 зображень з images.prom.ua, по одному посиланню на рядок.');return true;
 }
 const inventory={};
 if(supportsInventory(p)){
  inventory.stockQuantityMilli=scaledOrNull(stock,3);inventory.costMinor=scaledOrNull(cost,2);
  if(inventory.stockQuantityMilli===undefined||inventory.costMinor===undefined){
   const field=inventory.stockQuantityMilli===undefined?stock:cost;
   field.focus();return true;
  }
 }
 const next=changes(p,{name,description,priceMinor,categoryId,imageUrls,published:$('ep-site').checked,...inventory});
 if(identical(next,p)){closeEditProductModal();return true;}
 void update(p,next,'PATCH','edit',true);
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
async function update(p,body,method,focus,fromModal=false){
 if(!enabled(p))return;
 mutating=true;
 pending?.abort();pending=null;setStatus();
 const restore=[];
 if(fromModal){
  for(const field of form.elements)if(!field.disabled){restore.push(field);field.disabled=true;}
  closeEditCatMenu();modal.setAttribute('aria-busy','true');editMessage();
 }
 renderAdmin();
 let success=false,reload=false;
 try{
  const reply=await request('/api/medar-products-admin',method,AbortSignal.timeout(12000),body);
  if(method==='DELETE'){
   if(reply?.id!==p.id||reply.revision!==p.revision+1||reply.archived!==true)fail();
   catalog.items.delete(p.id);catalog.skus.delete(p.sku);
  }else{
   const updated=readItem(reply?.product,catalog.categories,true);
   if(updated.id!==p.id||updated.revision!==p.revision+1||updated.sku!==p.sku||updated.published!==body.published||
    (supportsInventory(p)&&(updated.stockQuantityMilli!==body.stockQuantityMilli||updated.costMinor!==body.costMinor)))fail();
   catalog.items.set(p.id,updated);
  }
  success=true;
  if(method==='DELETE')toast(`Товар «${p.name}» видалено з каталогу.`);
  else if(focus==='site')toast(body.published?'Товар показано на сайті.':'Товар приховано з сайту.');
  else toast(`Товар «${p.name}» збережено.`);
 }catch(error){
  reload=[403,404,409].includes(error.status);
  const text=error.status===409?'Товар уже змінився. Відкрийте його знову.':
   error.status===404?'Товар більше недоступний.':
   error.status===403?'Редагування недоступне. Увійдіть ще раз.':
   [400,422].includes(error.status)?'Перевірте назву, опис, ціну, категорію та фото. HTML не підходить.':
   'Не вдалося підтвердити зміни. Спробуйте ще раз.';
  if(reload)staleRows.set(p.id,p.revision);
  if(fromModal){editMessage(text);editing.stale=reload;}else toast(text,'warn');
 }finally{
  mutating=false;
  restore.forEach(field=>field.disabled=false);
  modal.removeAttribute('aria-busy');
  if(fromModal&&editing?.stale)saveButton.disabled=deleteButton.disabled=true;
  renderAdmin();
  if(success&&fromModal)closeEditProductModal();
  else if(!fromModal)focusRow(p,focus);
  if(reload)void refresh();
  if(success)void refreshSharedStock(true);
 }
}
$('ep-img-preview').addEventListener('error',e=>{
 if(editing&&e.target.getAttribute('src')!==fallbackPhoto)e.target.src=fallbackPhoto;
});
photos.oninput=()=>{
 if(!editing)return;
 const first=lineImages(photos.value)[0];
 $('ep-img-preview').src=allowedImage(first)?first:fallbackPhoto;
};
async function refreshSharedStock(force=false){
 if(!window.MedarSharedStock)return;
 const changed=await window.MedarSharedStock.load({force});
 if(changed)renderAdmin();
}
const refreshInventoryStock=()=>{
 if(document.visibilityState==='visible'&&!$('apanel-inv')?.classList.contains('hidden'))void refreshSharedStock();
};
window.addEventListener('focus',refreshInventoryStock);
document.addEventListener('visibilitychange',refreshInventoryStock);
window.addEventListener('medar:orders-changed',()=>void refreshSharedStock(true));
new MutationObserver(refreshInventoryStock).observe($('apanel-inv'),{attributes:true,attributeFilter:['class']});
setInterval(refreshInventoryStock,15000);
window.MedarAdminCatalog=Object.freeze({
 refresh,open,close,save,remove,appendRows,
 count:()=>[...catalog.items.values()].filter(visible).length,
 localRows:list=>list.filter(p=>!catalog.items.has(p.id)&&!catalog.skus.has(p.sku)),
});
inventoryBlock.hidden=true;stock.disabled=cost.disabled=true;
retry.onclick=refresh;void refresh();
})();
