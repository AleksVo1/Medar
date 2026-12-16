const $=id=>document.getElementById(id);
const show=s=>{$('status').textContent=s};
let items=[], draft=null, reviewed=null, batch=null, busy=false, fromPhoto=false, unrecognized=0, generation=0;
async function request(path,data){
 const payload=data instanceof Blob?data:JSON.stringify(data);
 const res=await fetch(path,data===undefined?{}:{method:'POST',body:payload,headers:{'Content-Type':data instanceof Blob?'application/octet-stream':'application/json'}});
 const obj=await res.json(); if(!res.ok) throw Error(obj.error); return obj;
}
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
$('product').onsubmit=e=>{e.preventDefault();begin('products',[Object.fromEntries(new FormData(e.target))])};
$('stock').onsubmit=e=>{e.preventDefault();const r=Object.fromEntries(new FormData(e.target));r.qty=Number(r.qty);begin($('operation').value,[r])};
for(const [id,url,kind] of [['productsFile','/read/products',()=> 'products'],['stockFile','/read/stock',()=> $('operation').value],['photo','/photo',()=> 'receipt']]){
 $(id).onchange=async()=>{const f=$(id).files[0];if(!f||busy)return;const mine=++generation;$('apply').disabled=true;reviewed=null;const k=kind();show('');
 try{const obj=await request(url,f);if(mine!==generation)return;if(!obj.rows.length){$('draft').replaceChildren();return show('Рядків не знайдено');}await begin(k,obj.rows,id==='photo',obj.unrecognized??0)}catch(e){if(mine===generation)show(e.message)}finally{$(id).value=''}};
}
$('apply').onclick=async()=>{
 if(!reviewed||busy||$('apply').disabled)return;busy=true;$('apply').disabled=true;
 const mine=generation;
 try{await request('/apply',{...draft,expected:reviewed,batch,reference:fromPhoto?$('reference').value:''});if(generation===mine){reviewed=null;$('draft').replaceChildren();show('Збережено');}await refresh();}
 catch(e){if(generation===mine){show(e.message);if(e.message!=='STALE_PREVIEW')$('apply').disabled=false;else await check()}}
 finally{busy=false}
};
refresh().catch(e=>show(e.message));
