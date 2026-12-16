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
function readState(){
 const raw=localStorage.getItem(STORE);
 return raw?JSON.parse(raw):{items:[],movements:[],batches:[],refs:[]};
}
const cleanSku=x=>typeof x==='string'&&skuPattern.test(x);
function plan(state,{kind,rows}){
 if(!kinds.has(kind)||!Array.isArray(rows)||rows.length<1||rows.length>500)fail('INVALID_ROWS');
 const bySku=new Map(state.items.map(i=>[i.sku,i]));const seen=new Set();
 return rows.map((r,i)=>{
  try{
   const sku=r?.sku;
   if(!cleanSku(sku))fail('INVALID_SKU');
   if(seen.has(sku))fail('DUPLICATE_SKU');
   seen.add(sku);
   const old=bySku.get(sku);
   if(kind==='products'){
    const v={};
    for(const k of ['name','category','pack']){
     const val=r[k]??old?.[k]; if(typeof val!=='string'||!val.trim()||val.length>120)fail('INVALID_'+k.toUpperCase());v[k]=val.trim();
    }
    const price=r.price==null?null:String(r.price);
    if(price===null&&old)v.cents=old.cents;
    else{
     if(price===null||!/^\d{1,7}(\.\d{1,2})?$/.test(price))fail('INVALID_PRICE');
     const [whole,frac='']=price.split('.');v.cents=Number(whole)*100+Number(frac.padEnd(2,'0'));
     if(v.cents>100000000)fail('INVALID_PRICE');
    }
    return {sku,before:old??null,after:v,action:old?'update':'create'};
   }
   if(!old)fail('UNKNOWN_SKU');
   const n=r.qty;
   if(!Number.isSafeInteger(n)||n<(kind==='count'?0:1)||n>99999)fail('INVALID_QUANTITY');
   const after=kind==='count'?n:old.qty+(kind==='receipt'?n:-n);
   if(after<0||after>99999)fail('OUT_OF_RANGE');
   return {sku,before:old.qty,after,rev:old.rev,action:kind};
  }catch(e){return {row:i+1,error:e.message}}
 });
}
function confirm(state,cmd){
 const {kind,batch,expected}=cmd;
 if(!/^[a-f0-9]{32}$/.test(batch))fail('INVALID_BATCH');
 if(state.batches.includes(batch))return {status:'already_applied'};
 const ref=String(cmd.reference??'').trim().toLowerCase();
 if(ref&&state.refs.includes(ref))fail('DUPLICATE_REFERENCE');
 const checked=plan(state,cmd);
 if(checked.some(x=>x.error))fail('INVALID_ROWS');
 if(JSON.stringify(checked)!==JSON.stringify(expected))fail('STALE_PREVIEW');
 const map=new Map(state.items.map(i=>[i.sku,i]));
 for(const row of checked){
  const old=map.get(row.sku);
  if(kind==='products')map.set(row.sku,{sku:row.sku,...row.after,qty:old?.qty??0,rev:(old?.rev??-1)+1});
  else if(row.before!==row.after){
   map.set(row.sku,{...old,qty:row.after,rev:old.rev+1});
   state.movements.unshift({sku:row.sku,before:row.before,after:row.after,kind,at:new Date().toLocaleString('uk-UA')});
  }
 }
 state.items=[...map.values()];state.batches.push(batch);if(ref)state.refs.push(ref);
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
 return rows;
}
function scanLines(text){
 const rows=[];let unrecognized=0;
 for(const line of text.split(/\r?\n/)){
  if(!line.trim())continue;
  const m=line.match(/^\s*([A-Z0-9][A-Z0-9_-]{0,39})\s+(?:[x×]\s*)?([1-9][0-9]{0,4})\s*$/);
  if(m&&/\d/.test(m[1]))rows.push({sku:m[1],qty:Number(m[2])});else unrecognized++;
 }
 return {rows,unrecognized};
}
async function request(path,data){
 if(path==='/state'){
   const s=readState();return {items:s.items.slice().sort((a,b)=>a.sku.localeCompare(b.sku)),movements:s.movements.slice(0,100)};
 }
 if(path==='/preview')return plan(readState(),data);
 if(path==='/apply'){
  const save=()=>{const state=readState();const result=confirm(state,data);if(result.status==='applied')localStorage.setItem(STORE,JSON.stringify(state));return result};
  return globalThis.navigator?.locks?navigator.locks.request(STORE,save):save();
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
  return {rows:await workbookRows(x,await data.arrayBuffer(),path.split('/').pop())};
 }
 fail('NOT_FOUND');
}

const $=id=>document.getElementById('stage-a-'+id);
const show=s=>{$('status').textContent=s};
let items=[], draft=null, reviewed=null, batch=null, busy=false, fromPhoto=false, unrecognized=0, generation=0, pendingStockFile=false;
function table(target,heads,rows){
 const t=document.createElement('table');
 const h=t.createTHead().insertRow();for(const name of heads){const c=document.createElement('th');c.scope='col';c.textContent=name;h.append(c)}
 const b=t.createTBody();for(const row of rows){const tr=b.insertRow();for(const v of row){const c=tr.insertCell();if(v instanceof Node)c.append(v);else c.textContent=v??''}}
 $(target).replaceChildren(t);
}
function listing(){
 const q=$('search').value.toLowerCase();
 table('items',['SKU','Товар','Категорія','Фасування','Ціна, грн','Залишок'],items.filter(x=>[x.name,x.sku].some(v=>v.toLowerCase().includes(q))).map(x=>[x.sku,x.name,x.category,x.pack,(x.cents/100).toFixed(2),x.qty]));
}
async function refresh(){
 const d=await request('/state');items=d.items;listing();
 $('skus').replaceChildren(...items.map(x=>{const opt=document.createElement('option');opt.value=x.sku;return opt}));
 table('journal',['Дата','SKU','Було','Стало','Операція'],d.movements.map(x=>[x.at,x.sku,x.before,x.after,x.kind]));
}
function editable(value,property,i){
 const input=document.createElement('input');input.setAttribute('aria-label',property==='sku'?'SKU':'Кількість');input.value=value??''; if(property==='qty')input.type='number';
 input.onchange=()=>{if(!busy){draft.rows[i][property]=property==='qty'?(input.value===''?null:Number(input.value)):input.value.trim();check()}};
 return input;
}
async function check(){
 const mine=++generation;reviewed=null;$('apply').disabled=true;
 try{
   const data=await request('/preview',draft);
   if(mine!==generation)return;
   reviewed=data;batch=crypto.randomUUID().replaceAll('-','');
   if(draft.kind==='products'){
    table('draft',['SKU','Було','Стало','Результат'],data.map((x,i)=>[draft.rows[i].sku,x.before?[x.before.name,x.before.category,x.before.pack,(x.before.cents/100).toFixed(2)].join(' · '):'',x.after?[x.after.name,x.after.category,x.after.pack,(x.after.cents/100).toFixed(2)].join(' · '):'',x.error??x.action]));
   }else{
    table('draft',['SKU','Кількість','Було','Стало','Результат'],data.map((x,i)=>[editable(draft.rows[i].sku,'sku',i),editable(draft.rows[i].qty,'qty',i),x.before,x.after,x.error??'']));
   }
   show(fromPhoto?'Нерозпізнані рядки: '+unrecognized+'. Звір кількості з фото.':'');
   $('apply').disabled=data.some(x=>x.error)|| (fromPhoto&&!$('reference').value.trim());
 }catch(e){if(mine===generation)show(e.message)}
}
function begin(kind,rows,scan=false,miss=0){draft={kind,rows};fromPhoto=scan;unrecognized=miss;return check()}
$('reference').oninput=()=>{if(fromPhoto)$('apply').disabled=!reviewed||reviewed.some(x=>x.error)||!$('reference').value.trim()};
$('search').oninput=listing;
$('operation').onchange=()=>{
 if(pendingStockFile||(!fromPhoto&&draft&&draft.kind!=='products')){
  generation++;pendingStockFile=false;draft=null;reviewed=null;$('draft').replaceChildren();$('apply').disabled=true;show('');
 }
};
$('product').onsubmit=e=>{e.preventDefault();begin('products',[Object.fromEntries(new FormData(e.target))])};
$('stock').onsubmit=e=>{e.preventDefault();const r=Object.fromEntries(new FormData(e.target));r.qty=Number(r.qty);begin($('operation').value,[r])};
for(const [id,url,kind] of [['productsFile','/read/products',()=> 'products'],['stockFile','/read/stock',()=> $('operation').value],['photo','/photo',()=> 'receipt']]){
 $(id).onchange=async()=>{const f=$(id).files[0];if(!f||busy)return;const mine=++generation;pendingStockFile=id==='stockFile';draft=null;fromPhoto=false;$('draft').replaceChildren();$('apply').disabled=true;reviewed=null;const k=kind();show('');
 try{const obj=await request(url,f);if(mine!==generation)return;if(!obj.rows.length){$('draft').replaceChildren();return show('Рядків не знайдено');}pendingStockFile=false;await begin(k,obj.rows,id==='photo',obj.unrecognized??0)}catch(e){if(mine===generation)show(e.message)}finally{if(mine===generation)pendingStockFile=false;$(id).value=''}};
}
$('apply').onclick=async()=>{
 if(!reviewed||busy||$('apply').disabled)return;busy=true;$('apply').disabled=true;
 const mine=generation;
 try{await request('/apply',{...draft,expected:reviewed,batch,reference:fromPhoto?$('reference').value:''});if(generation===mine){reviewed=null;$('draft').replaceChildren();show('Збережено');}await refresh();}
 catch(e){if(generation===mine){show(e.message);if(e.message!=='STALE_PREVIEW')$('apply').disabled=false;else await check()}}
 finally{busy=false}
};
refresh().catch(e=>show(e.message));

})();
