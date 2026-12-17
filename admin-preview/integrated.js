(()=>{
'use strict';
const STORE='medar-stage-a-browser-v1';
const kinds=new Set(['products','receipt','writeoff','count']);
const skuPattern=/^[A-Z0-9][A-Z0-9_-]{0,39}$/;
const headers={products:['SKU','Товар','Категорія','Фасування','Ціна, грн'],stock:['SKU','Кількість']};
const imports=new Map();
const fail=code=>{throw Error(code)};
function library(global,url){
 if(globalThis[global])return Promise.resolve(globalThis[global]);
 if(!imports.has(global)) imports.set(global,new Promise((ok,no)=>{
  const s=document.createElement('script');s.src=url;s.crossOrigin='anonymous';
  s.onload=()=>globalThis[global]?ok(globalThis[global]):no(Error('UNAVAILABLE'));
  s.onerror=()=>no(Error('UNAVAILABLE'));document.head.append(s);
 }).catch(e=>{imports.delete(global);throw e}));
 return imports.get(global);
}
// v1 was an independent local preview. Keep it readable, never copy its balances
// into the shop, and never let an overlapping SKU pick a destination silently.
function archive(){
 const raw=localStorage.getItem(STORE);
 const s=raw===null?{items:[],movements:[],refs:[]}:JSON.parse(raw);
 if(![s.items,s.movements,s.refs].every(Array.isArray))fail('INVALID_ROWS');
 return s;
}
function readState(){
 const raw=localStorage.getItem(MedarStore.STORAGE_KEY);
 // Validate persisted JSON before calling MedarStore.load(), which normalizes
 // the catalog. A valid empty inventory can accept its first XLSX product.
 if(raw!==null){
  const saved=JSON.parse(raw);
  if(!Array.isArray(saved?.products)||!Array.isArray(saved.logs))fail('INVALID_ROWS');
 }
 const platform=MedarStore.load();
 if(localStorage.getItem(MedarStore.STORAGE_KEY)!==raw)fail('STALE_PREVIEW');
 if(!Array.isArray(platform?.products)||!Array.isArray(platform.logs))fail('INVALID_ROWS');
 const ledger=platform.adminImports??{batches:[],refs:[]};
 if(!Array.isArray(ledger.batches)||!Array.isArray(ledger.refs))fail('INVALID_ROWS');
 const old=archive(),blocked=new Set(old.items.map(x=>x.sku)),bySku=new Map();
 const ids=new Set();
 for(const p of platform.products){
  if(ids.has(p.id))fail('INVALID_ROWS');
  ids.add(p.id);
  if(bySku.has(p.sku))blocked.add(p.sku);
  bySku.set(p.sku,p);
 }
 return {raw,platform,ledger,bySku,blocked,priorRefs:old.refs};
}
const cleanSku=x=>typeof x==='string'&&skuPattern.test(x);
function resolveCategory(value){
 // The downloadable sample uses "Мед"; all other values must match the form.
 if(value==='Мед')return 'honey';
 const key=Object.keys(catMap).find(k=>catMap[k]===value||k===value);
 if(!key)fail('INVALID_CATEGORY');
 return key;
}
function plan(state,{kind,rows}){
 if(!kinds.has(kind)||!Array.isArray(rows)||rows.length<1||rows.length>500)fail('INVALID_ROWS');
 const seen=new Set();
 return rows.map((r,i)=>{
  try{
   const sku=r?.sku;
   if(!cleanSku(sku))fail('INVALID_SKU');
   if(seen.has(sku)||state.blocked.has(sku))fail('DUPLICATE_SKU');
   seen.add(sku);
   const p=state.bySku.get(sku);
   if(p&&(p.isBom||p.bom||p.variants?.length!==1))fail('INVALID_PACK');
   const v=p?.variants[0];
   if(p&&(!Number.isSafeInteger(v.stock)||v.stock<0||v.stock>99999))fail('INVALID_QUANTITY');
   const old=p?{id:p.id,name:p.name,category:p.catName,pack:v.label,cents:Math.round(v.price*100),qty:v.stock}:null;
   if(kind==='products'){
    const next={};
    for(const k of ['name','category','pack']){
     const value=r[k]??old?.[k];
     if(typeof value!=='string'||!value.trim()||value.length>120||/[<>"\x00-\x1f]/.test(value))fail('INVALID_'+k.toUpperCase());
     next[k]=value.trim();
    }
    const cat=resolveCategory(next.category);
    if(old&&old.pack!==next.pack)fail('INVALID_PACK');
    next.category=catMap[cat];
    const price=r.price==null?null:String(r.price);
    if(price===null&&old)next.cents=old.cents;
    else{
     if(price===null||!/^\d{1,7}(\.\d{1,2})?$/.test(price))fail('INVALID_PRICE');
     const [whole,frac='']=price.split('.');next.cents=Number(whole)*100+Number(frac.padEnd(2,'0'));
    }
    if(!Number.isSafeInteger(next.cents)||next.cents<1||next.cents>100000000)fail('INVALID_PRICE');
    return {sku,before:old,after:next,action:old?'update':'create'};
   }
   if(!old)fail('UNKNOWN_SKU');
   const n=r.qty;
   if(!Number.isSafeInteger(n)||n<(kind==='count'?0:1)||n>99999)fail('INVALID_QUANTITY');
   const after=kind==='count'?n:old.qty+(kind==='receipt'?n:-n);
   if(after<0||after>99999)fail('OUT_OF_RANGE');
   return {sku,id:p.id,name:p.name,pack:old.pack,before:old.qty,after,action:kind};
  }catch(e){return {row:i+1,error:e.message}}
 });
}
function confirm(state,cmd){
 const {kind,batch,expected,refHash,reference}=cmd;
 const {raw,platform,ledger,bySku}=state;
 if(adminUi.role!=='owner'||cmd.generation!==generation)fail('STALE_PREVIEW');
 if(!/^[a-f0-9]{32}$/.test(batch))fail('INVALID_BATCH');
 if(ledger.batches.includes(batch))return {status:'already_applied'};
 if(refHash&&(ledger.refs.includes(refHash)||state.priorRefs.includes(reference)))fail('DUPLICATE_REFERENCE');
 const checked=plan(state,cmd);
 if(checked.some(x=>x.error)||JSON.stringify(checked)!==JSON.stringify(expected))fail('STALE_PREVIEW');
 const added=[];
 for(const row of checked){
  const p=bySku.get(row.sku);
  if(kind==='products'){
   const {name,category,pack,cents}=row.after,cat=resolveCategory(category);
   if(p){
    p.name=name;p.cat=cat;p.catName=category;p.variants[0].price=cents/100;
    if(cat==='apitherapy')p.ch.google=false;
   }else{
    added.push(buildAdminProduct({
     id:'n-'+crypto.randomUUID(),sku:row.sku,name,cat,label:pack,volKey:pack.match(/^\d+/)?.[0]??'box',
     price:cents/100,cost:null,stock:0,prom:false,google:false
    }));
   }
  }else if(row.before!==row.after){
   const move=row.after>row.before?MedarStore.restore:MedarStore.deduct;
   const reason=kind==='count'?'Перерахунок':kind==='receipt'?'Прихід':'Списання';
   move(platform,p.id,0,Math.abs(row.after-row.before),reason,'Власник');
   if(p.variants[0].stock!==row.after)fail('STALE_PREVIEW');
  }
 }
 platform.products.unshift(...added);
 ledger.batches.push(batch);
 if(refHash)ledger.refs.push(refHash);
 platform.adminImports=ledger;
 if(localStorage.getItem(MedarStore.STORAGE_KEY)!==raw)fail('STALE_PREVIEW');
 // Persist the catalog, journal and deduplication marker in one browser write.
 // A failed write must not replace the in-memory catalog or signal success.
 localStorage.setItem(MedarStore.STORAGE_KEY,JSON.stringify(platform));
 store=platform;
 renderAdmin();
 return {status:'applied',rows:checked.length};
}
function boundZip(bytes){
 const d=new DataView(bytes);let stop=-1;
 for(let i=d.byteLength-22;i>=Math.max(0,d.byteLength-65557);i--){
  if(d.getUint32(i,true)===0x06054b50&&i+22+d.getUint16(i+20,true)===d.byteLength){stop=i;break}
 }
 if(stop<0||d.getUint16(stop+4,true)||d.getUint16(stop+6,true))fail('INVALID_FILE');
 const count=d.getUint16(stop+10,true);let p=d.getUint32(stop+16,true),total=0;
 if(count>120||p>stop)fail('FILE_TOO_LARGE');
 for(let i=0;i<count;i++){
  if(p+46>stop||d.getUint32(p,true)!==0x02014b50)fail('INVALID_FILE');
  total+=d.getUint32(p+24,true);if(total>6_000_000)fail('FILE_TOO_LARGE');
  p+=46+d.getUint16(p+28,true)+d.getUint16(p+30,true)+d.getUint16(p+32,true);
 }
 if(p!==stop)fail('INVALID_FILE');
}
async function workbookRows(x,bytes,kind){
 boundZip(bytes);
 const wb=new x.Workbook();await wb.xlsx.load(bytes);
 if(kind==='products'&&['Export Products Sheet','Export Groups Sheet'].some(name=>wb.getWorksheet(name))){
  if(adminUi.role!=='owner')throw Object.assign(Error('owner'),{status:403});
  const prom=await library('MedarPromXlsx','/admin-preview/prom-xlsx.js');
  try{return {prom:await prom.parse(wb,bytes)};}
  catch(e){throw Object.assign(e,{status:422});}
 }
 const expected=headers[kind];
 const ws=wb.getWorksheet(kind==='products'?'Товари':'Залишки');
 if(!ws||ws.rowCount>501||ws.actualColumnCount!==expected.length)fail('TEMPLATE_REQUIRED');
 if(!expected.every((h,i)=>ws.getRow(1).getCell(i+1).value===h))fail('TEMPLATE_REQUIRED');
 const keys=kind==='products'?['sku','name','category','pack','price']:['sku','qty'];
 const rows=[];
 for(let i=2;i<=ws.rowCount;i++){
  const entry=ws.getRow(i);const cells=keys.map((_,j)=>entry.getCell(j+1));
  if(cells.some(c=>c.type===x.ValueType.Formula))fail('FORMULA:'+i);
  const values=cells.map(c=>c.value===''?null:c.value);
  if(values.some(v=>v!=null)){
   if(values.some(v=>v!=null&&!['number','string'].includes(typeof v)))fail('INVALID_ROW:'+i);
   rows.push(Object.fromEntries(keys.map((k,j)=>[k,values[j]])));
  }
 }
 return {rows};
}
function scanLines(text){
 const rows=[];let unrecognized=0;const {bySku}=readState();
 for(const line of text.split(/\r?\n/)){
  if(!line.trim())continue;
  const m=line.match(/^\s*([A-Z0-9][A-Z0-9_-]{0,39})\s+(?:[x×]\s*)?([1-9][0-9]{0,4})\s*$/);
  if(m&&(/\d/.test(m[1])||bySku.has(m[1])))rows.push({sku:m[1],qty:Number(m[2])});else unrecognized++;
 }
 return {rows,unrecognized};
}
async function request(path,data){
 if(path==='/preview')return plan(readState(),data);
 if(path==='/apply'){
  const reference=data.reference.trim().toLowerCase();
  const digest=reference&&await crypto.subtle.digest('SHA-256',new TextEncoder().encode(reference));
  const refHash=digest?Array.from(new Uint8Array(digest),b=>b.toString(16).padStart(2,'0')).join(''):'';
  const save=()=>confirm(readState(),{...data,reference,refHash});
  return globalThis.navigator?.locks?navigator.locks.request(MedarStore.STORAGE_KEY,save):save();
 }
 if(!(data instanceof Blob)||!data.size||data.size>8_000_000)fail('INVALID_FILE');
 if(path==='/photo'){
  if(!['image/jpeg','image/png','image/webp'].includes(data.type))fail('INVALID_IMAGE');
  const api=await library('Tesseract','https://cdn.jsdelivr.net/npm/tesseract.js@6.0.1/dist/tesseract.min.js');
  const worker=await api.createWorker('eng',1,{workerPath:'https://cdn.jsdelivr.net/npm/tesseract.js@6.0.1/dist/worker.min.js',corePath:'https://cdn.jsdelivr.net/npm/tesseract.js-core@6.0.0',langPath:'https://cdn.jsdelivr.net/npm/@tesseract.js-data/eng@1.0.0/4.0.0_best_int'});
  try{
   await worker.setParameters({tessedit_pageseg_mode:'6'});
   const {data:{text}}=await worker.recognize(data);
   return scanLines(text);
  }finally{await worker.terminate()}
 }
 if(path==='/read/products'||path==='/read/stock'){
  const x=await library('ExcelJS','https://cdn.jsdelivr.net/npm/exceljs@4.4.0/dist/exceljs.min.js');
  return workbookRows(x,await data.arrayBuffer(),path.split('/').pop());
 }
 fail('NOT_FOUND');
}

const $=id=>document.getElementById('stage-a-'+id);
const show=s=>{$('status').textContent=s};
const panes=[$('excel'),$('camera')];
const files=[$('productsFile'),$('stockFile'),$('photo')];
let active=null,draft=null,reviewed=null,batch=null,busy=false,fromPhoto=false,unrecognized=0,generation=0,source=null,promReview=null;
const applyLabel=$('apply').textContent;
const promMessages={
 400:'Формат файлу не підходить для імпорту.',
 403:'Імпорт доступний лише власнику. Увійдіть ще раз.',
 404:'Чернетки Prom доступні лише в адмінці Medar на Vercel.',
 409:'Файл змінився. Перевірте його ще раз.',
 413:'Файл завеликий для імпорту.',
 422:'Перевірте записи товарів або категорій у файлі.'
};
function promError(error){return promMessages[error.status]||'Не вдалося зберегти чи перевірити чернетку.'}
async function promApi(action,data){
 if(adminUi.role!=='owner'||serverRole!=='owner')throw Object.assign(Error('owner'),{status:403});
 const response=await fetch('/api/medar-prom-staging?action='+action,{
  credentials:'same-origin',cache:'no-store',redirect:'error',
  ...(action==='latest'?{method:'GET'}:{
   method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(data)
  }),
  signal:AbortSignal.timeout(22000)
 });
 if(!response.ok){
  const error=await response.json().catch(()=>null);
  throw Object.assign(Error('prom'),{status:response.status,code:error?.error});
 }
 return response.json();
}
async function promRequest(action,payload,digest){
 const body=await promApi(action,action==='inspect'?{payload}:{payload,confirmDigest:digest});
 if(body?.state!=='draft'||!/^[a-f0-9]{64}$/.test(body.digest)||
    body.productCount!==payload.products.length||body.categoryCount!==payload.categories.length||
    (action==='stage'&&(digest!==body.digest||!body.batchId)))fail('INVALID_RECEIPT');
 return body;
}
function promNameCell(product){
 const content=document.createElement('div');
 const name=document.createElement('div');
 name.textContent=product.nameUk;
 content.append(name);
 const seo=product.sourceSeo;
 const details=document.createElement('details');
 const summary=document.createElement('summary');
 summary.textContent='SEO';
 summary.style.whiteSpace='nowrap';
 details.append(summary);
 for(const [lang,text] of [['uk',seo?.sourceDescriptionUk],['ru',seo?.sourceDescriptionRu]]){
  if(text==null)continue;
  const line=document.createElement('p');
  line.lang=lang;
  line.textContent=text;
  details.append(line);
 }
 content.append(details);
 return content;
}
function unbroken(text){
 const value=document.createElement('span');
 value.style.whiteSpace='nowrap';
 value.textContent=text;
 return value;
}
const promCounts=body=>`${body.productCount} товарних позицій, ${body.categoryCount} категорій.`;

// Keep the server receipt separate from the unsaved workbook and the local stock ledger.
const saved=document.createElement('section'),savedStatus=document.createElement('output'),publish=document.createElement('button');
saved.id='stage-a-saved';saved.className='import-fields';saved.hidden=true;
savedStatus.id='stage-a-saved-status';savedStatus.setAttribute('aria-live','polite');
publish.id='stage-a-publish';publish.type='button';publish.className=$('apply').className;
publish.style.minHeight='44px';publish.textContent='Опублікувати';publish.hidden=publish.disabled=true;
saved.append(savedStatus,publish);
if(serverRole==='owner')$('excel').querySelector('summary').after(saved);
let savedDraft=null,recheckOnOpen=false;
function finishImport(){
 busy=false;
 if(recheckOnOpen){recheckOnOpen=false;latestProm();}
}
const currentExcel=mine=>generation===mine&&active===$('excel')&&active.open&&adminUi.role==='owner'&&serverRole==='owner';
const sameBatch=(a,b)=>['batchId','digest','productCount','categoryCount'].every(key=>a?.[key]===b[key]);
function showSaved(message='',receipt=null){
 savedDraft=receipt;
 saved.hidden=!message;
 savedStatus.textContent=message;
 publish.hidden=publish.disabled=!receipt;
}
function showReceipt(receipt){
 const published=receipt.state==='published';
 if(!['draft','published'].includes(receipt.state)||
    typeof receipt.batchId!=='string'||!/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(receipt.batchId)||
    typeof receipt.digest!=='string'||!/^[a-f0-9]{64}$/.test(receipt.digest)||
    !Number.isInteger(receipt.productCount)||receipt.productCount<1||receipt.productCount>500||
    !Number.isInteger(receipt.categoryCount)||receipt.categoryCount<1||receipt.categoryCount>200||
    (published&&(typeof receipt.publishedAt!=='string'||!Number.isFinite(Date.parse(receipt.publishedAt)))))fail('INVALID_RECEIPT');
 showSaved((published?'Опубліковано: ':'Чернетка збережена: ')+promCounts(receipt),published?null:receipt);
}
async function latestProm(staged){
 const mine=generation;
 if(!currentExcel(mine))return;
 try{
  const receipt=await promApi('latest');
  if(!currentExcel(mine))return;
  // Re-staging an old file must not offer to publish a different (newer) batch.
  if(staged&&!sameBatch(receipt,staged))showSaved(promMessages[409]);
  else if(receipt?.state==='empty')showSaved();
  else showReceipt(receipt);
 }catch(e){
  if(currentExcel(mine))showSaved(promError(e));
 }
 if(staged&&currentExcel(mine))saved.scrollIntoView({block:'nearest'});
}
publish.onclick=async()=>{
 const mine=generation,selected=savedDraft;
 if(!currentExcel(mine)||!selected||busy||publish.disabled)return;
 if(!window.confirm('Опублікувати на вітрині?\n'+promCounts(selected)))return;
 busy=true;publish.disabled=true;publish.style.opacity='.5';publish.setAttribute('aria-busy','true');
 files.forEach(c=>c.disabled=true);
 try{
  const receipt=await promApi('publish',{batchId:selected.batchId,confirmDigest:selected.digest});
  if(receipt?.state!=='published'||typeof receipt.replayed!=='boolean'||!sameBatch(receipt,selected))fail('INVALID_RECEIPT');
  if(currentExcel(mine))showReceipt(receipt);
  void refreshPublishedInventory();
 }catch(e){
  if(currentExcel(mine)){
   const message=e.status===403?promMessages[403]:
    e.code==='catalog_conflict'?'Публікацію зупинено через конфлікт у каталозі.':
    e.status===409||e.status===404?'Чернетка змінилася або недоступна. Відкрийте «Імпорт Excel» ще раз.':
    'Не вдалося підтвердити публікацію. Відкрийте «Імпорт Excel» ще раз.';
   showSaved(message);
  }
 }finally{
  publish.style.opacity='';publish.removeAttribute('aria-busy');
  files.forEach(c=>c.disabled=false);finishImport();
 }
};

function table(target,heads,rows){
 const t=document.createElement('table');
 const h=t.createTHead().insertRow();
 for(const name of heads){const c=document.createElement('th');c.scope='col';c.textContent=name;h.append(c)}
 const b=t.createTBody();
 for(const row of rows){
  const tr=b.insertRow();
  row.forEach((value,i)=>{
   const c=tr.insertCell();c.dataset.label=heads[i];
   if(value instanceof Node)c.append(value);else c.textContent=value??'';
  });
 }
 $(target).replaceChildren(t);
}
function listing(){
 const d=archive(),q=$('search').value.toLowerCase();
 $('archive').hidden=!d.items.length&&!d.movements.length;
 if($('archive').hidden)return;
 table('items',['SKU','Товар','Категорія','Фасування','Ціна, грн','Залишок'],d.items.filter(x=>[x.name,x.sku].some(v=>v.toLowerCase().includes(q))).map(x=>[x.sku,x.name,x.category,x.pack,(x.cents/100).toFixed(2),x.qty]));
 table('journal',['Дата','SKU','Було','Стало','Операція'],d.movements.slice(0,100).map(x=>[x.at,x.sku,x.before,x.after,x.kind]));
}
function invalidate(){
 showSaved();
 generation++;draft=null;reviewed=null;source=null;batch=null;fromPhoto=false;promReview=null;
 $('apply').textContent=applyLabel;
 $('apply').disabled=true;$('apply').hidden=true;$('draft').replaceChildren();$('preview').hidden=true;show('');
}
function switchPane(pane){
 if(active===pane)return;
 invalidate();
 active=pane;
 if(pane){
  for(const other of panes)if(other!==pane)other.open=false;
  pane.append($('preview'));
  if(pane===$('excel')){
   try{listing()}catch{$('archive').hidden=true}
   if(busy)recheckOnOpen=true;else latestProm();
  }
 }
}
for(const pane of panes){
 pane.ontoggle=()=>{
  if(pane.open){
   switchPane(pane);
   pane.scrollIntoView({block:'nearest'});
  }else if(active===pane)switchPane(null);
 };
}
document.getElementById('add-modal').addEventListener('product-modal-close',()=>{
 switchPane(null);
 for(const pane of [...panes,$('archive')])pane.open=false;
 for(const field of [...files,$('reference'),$('search')])field.value='';
 $('operation').value='receipt';
});
function canApply(){
 if(promReview){$('apply').disabled=busy||adminUi.role!=='owner';return;}
 $('apply').disabled=busy||!reviewed||reviewed.some(x=>x.error)||(fromPhoto&&!$('reference').value.trim());
}
function editable(value,property,i){
 const input=document.createElement('input');
 input.setAttribute('aria-label',property==='sku'?'SKU':'Кількість');input.value=value??'';
 if(property==='qty'){input.type='number';input.min=draft.kind==='count'?'0':'1';input.max='99999'}
 input.oninput=()=>{reviewed=null;$('apply').disabled=true};
 input.onchange=()=>{
  if(!busy&&draft){
   draft.rows[i][property]=property==='qty'?(input.value===''?null:Number(input.value)):input.value.trim();
   check();
  }
 };
 return input;
}
function describe(p){return p?[p.name,p.category,p.pack,(p.cents/100).toFixed(2)].join(' · '):''}
async function check(){
 const mine=++generation;reviewed=null;$('apply').disabled=true;
 try{
  const data=await request('/preview',draft);
  if(mine!==generation)return;
  reviewed=data;batch=crypto.randomUUID().replaceAll('-','');
  if(draft.kind==='products'){
   table('draft',['SKU','Було','Стало','Результат'],data.map((x,i)=>[draft.rows[i].sku,describe(x.before),describe(x.after),x.error??x.action]));
  }else{
   table('draft',['SKU','Товар','Кількість','Було','Стало','Результат'],data.map((x,i)=>[
    editable(draft.rows[i].sku,'sku',i),x.name?[x.name,x.pack].join(' · '):'',editable(draft.rows[i].qty,'qty',i),x.before,x.after,x.error??''
   ]));
  }
  show(fromPhoto?'Нерозпізнані рядки: '+unrecognized+'. Звір кількості з фото.':'');
  $('apply').hidden=false;canApply();
 }catch(e){if(mine===generation)show(e.message)}
}
$('reference').oninput=()=>{if(fromPhoto)canApply()};
$('search').oninput=listing;
$('operation').onchange=()=>{if(source==='stockFile')invalidate()};
for(const [id,url,kind] of [['productsFile','/read/products',()=> 'products'],['stockFile','/read/stock',()=> $('operation').value],['photo','/photo',()=> 'receipt']]){
 $(id).onchange=async()=>{
  const f=$(id).files[0];$(id).value='';
  if(busy)return;
  switchPane($(id).closest('details'));invalidate();
  if(!f||!active?.open)return;
  const mine=generation,k=kind();source=id;let readingProm=false;
  $('preview').hidden=false;$('preview').setAttribute('aria-busy','true');
  try{
   const obj=await request(url,f);
   if(mine!==generation)return;
   if(obj.prom){
    readingProm=true;
    const preview=await promRequest('inspect',obj.prom);
    if(mine!==generation||adminUi.role!=='owner')return;
    promReview={payload:obj.prom,digest:preview.digest};
    table('draft',['SKU','Товар','Ціна, грн'],obj.prom.products.map(p=>[
      p.sourceSku||unbroken(p.promId),promNameCell(p),unbroken((p.priceMinor/100).toFixed(2))
    ]));
    show('До чернетки: '+promCounts(preview)+' Не публікує товари й не змінює залишки.');
    $('apply').textContent='Зберегти чернетку';$('apply').hidden=false;canApply();return;
   }
   if(!obj.rows.length)return show('Рядків не знайдено');
   draft={kind:k,rows:obj.rows};fromPhoto=id==='photo';unrecognized=obj.unrecognized??0;
   await check();
  }catch(e){if(mine===generation)show(readingProm||e.status?promError(e):e.message)}
  finally{
   if(source===id&&(mine===generation||mine+1===generation)){
    $('preview').setAttribute('aria-busy','false');
    $('preview').scrollIntoView({block:'nearest'});
   }
  }
 };
}
$('apply').onclick=async()=>{
 if((!reviewed&&!promReview)||busy||$('apply').disabled||!active?.open)return;
 const prom=promReview;
 const mine=generation;busy=true;canApply();
 const controls=[...files,$('operation'),$('reference'),...$('draft').querySelectorAll('input')];
 controls.forEach(c=>c.disabled=true);
 try{
  if(prom){
   if(adminUi.role!=='owner')return;
   const receipt=await promRequest('stage',prom.payload,prom.digest);
   if(generation===mine){invalidate();await latestProm(receipt);}
   return;
  }
  await request('/apply',{...draft,expected:reviewed,batch,reference:fromPhoto?$('reference').value:'',generation:mine});
  if(generation===mine){
   invalidate();$('reference').value='';$('preview').hidden=false;show('Збережено');
  }
 }catch(e){
  if(generation===mine){
   if(prom){
    if(e.status===409){promReview=null;$('apply').hidden=true;}
    show(promError(e));return;
   }
   if(e.message==='STALE_PREVIEW')await check();
   show(e.message);
  }
 }finally{
  controls.forEach(c=>c.disabled=false);finishImport();canApply();
 }
};

// Published products are a read-only projection, not part of the browser
// stock ledger. Catalog rows never reach storage, POS, channels, or editing.
const catalogStatus=document.getElementById('admin-catalog-status');
const catalogMessage=document.getElementById('admin-catalog-message');
const catalogRetry=document.getElementById('admin-catalog-retry');
const stockUnits=new Map([['piece','шт.'],['kilogram','кг'],['100g','100 г']]);
const categoryId=/^\d{1,24}$/;
const productId=/^(?:nuts-mix|prom-\d{1,24})$/;
const photo=/^https:\/\/images\.prom\.ua\/[A-Za-z0-9_./%~-]+\.(?:jpg|jpeg|png|webp|gif|avif)$/;
const fits=(regexp,value)=>typeof value==='string'&&regexp.test(value);
const formatCatalogPrice=new Intl.NumberFormat('uk-UA',{maximumFractionDigits:2});
let publishedInventory=[],publishedIds=new Set(),publishedSkus=new Set(),inventoryRequest=null;
function readPublishedInventory(data){
 if(!Array.isArray(data?.products)||!Array.isArray(data.categories))fail('INVALID_CATALOG');
 const categories=new Map(),products=new Set();
 for(const row of data.categories){
  if(!fits(categoryId,row?.id)||categories.has(row.id)||
     !(row.parentId===null||fits(categoryId,row.parentId))||typeof row.name!=='string')fail('INVALID_CATALOG');
  categories.set(row.id,row);
 }
 const inApitherapy=new Map();
 for(const category of categories.values()){
  let root=category;
  const seen=new Set();
  while(root.parentId!==null){
   if(seen.has(root.id)||!categories.has(root.parentId))fail('INVALID_CATALOG');
   seen.add(root.id);root=categories.get(root.parentId);
  }
  inApitherapy.set(category.id,/^настоянк|^апітерапі/iu.test(root.name.trim()));
 }
 return data.products.map(row=>{
  if(!fits(productId,row?.id)||products.has(row.id)||typeof row.name!=='string'||typeof row.sku!=='string'||
     !categories.has(row.categoryId)||!stockUnits.has(row.salesUnit)||
     !Number.isSafeInteger(row.priceMinor)||row.priceMinor<0||row.priceMinor>100000000)fail('INVALID_CATALOG');
  products.add(row.id);
  const image=Array.isArray(row.imageUrls)?row.imageUrls.find(url=>fits(photo,url)&&!url.includes('..')):null;
  return {id:row.id,name:row.name,sku:row.sku,price:formatCatalogPrice.format(row.priceMinor/100)+' ₴',
   unit:stockUnits.get(row.salesUnit),image,search:(row.name+' '+row.sku).toLowerCase(),
   apitherapy:inApitherapy.get(row.categoryId)};
 });
}
function appendPublishedInventory(container,query,filter,owner){
 if(filter!=='all'&&filter!=='apitherapy')return;
 const fragment=document.createDocumentFragment();
 for(const p of publishedInventory){
  if((query&&!p.search.includes(query))||(filter==='apitherapy'&&!p.apitherapy))continue;
  const row=document.createElement('tr');row.className='hover:bg-[#FAF9F6]';row.dataset.publishedId=p.id;
  const heading=row.insertCell();heading.className='py-3 px-4';
  const line=document.createElement('div');line.className='flex items-center gap-3';
  const img=document.createElement('img');img.className='w-10 h-10 rounded-xl bg-[#F5F5F7] object-contain p-1 shrink-0';
  img.src=p.image||'/assets/logo_medar.webp';img.alt='';img.loading='lazy';img.referrerPolicy='no-referrer';
  const labels=document.createElement('div');labels.style.overflowWrap='anywhere';
  const name=document.createElement('div');name.className='font-bold text-[#18181B]';name.textContent=p.name;
  const sku=document.createElement('div');sku.className='text-[#71717A] font-mono text-[11px]';
  sku.textContent=[p.sku,p.unit].filter(Boolean).join(' • ');
  labels.append(name,sku);line.append(img,labels);heading.append(line);
  function cell(text,css='text-[#71717A]'){const td=row.insertCell();td.className='py-3 px-3 '+css;td.textContent=text;}
  cell(p.price,'font-bold tabular');cell('—');
  if(owner)cell('—');
  cell('Сайт');cell('—','text-right text-[#71717A]');
  fragment.append(row);
 }
 container.append(fragment);
}
async function refreshPublishedInventory(){
 if(!catalogStatus||!['owner','seller'].includes(serverRole))return;
 inventoryRequest?.abort();
 const request=new AbortController();inventoryRequest=request;
 const timeout=setTimeout(()=>request.abort(),12000);
 catalogStatus.hidden=false;catalogRetry.hidden=true;catalogMessage.textContent='Завантажуємо каталог…';
 try{
  const response=await fetch('/api/medar-prom-catalog',{
   method:'GET',credentials:'omit',cache:'no-store',redirect:'error',signal:request.signal
  });
  if(!response.ok)fail('UNAVAILABLE');
  const next=readPublishedInventory(await response.json());
  if(inventoryRequest!==request)return;
  publishedInventory=next;
  publishedIds=new Set(next.map(p=>p.id));
  publishedSkus=new Set(next.map(p=>p.sku).filter(Boolean));
  renderAdmin();
  catalogStatus.hidden=true;catalogMessage.textContent='';
 }catch{
  if(inventoryRequest!==request)return;
  catalogMessage.textContent='Не вдалося завантажити каталог.';
  catalogRetry.hidden=false;
 }finally{
  clearTimeout(timeout);
  if(inventoryRequest===request)inventoryRequest=null;
 }
}
window.MedarAdminCatalog=Object.freeze({
 count:()=>publishedInventory.length,
 localRows:products=>products.filter(p=>!publishedIds.has(p.id)&&!publishedSkus.has(p.sku)),
 appendRows:appendPublishedInventory
});
if(catalogRetry){catalogRetry.onclick=refreshPublishedInventory;void refreshPublishedInventory();}
})();
