(() => {
 'use strict';
 const units={piece:'шт.',kilogram:'кг','100g':'100 г'};
 const missing='Не всі товари доступні в потрібній кількості. Кошик не змінено.';
 const occupied='У кошику вже є товари. Його вміст не змінено.';
 const repeat='Повторити замовлення', key='medar-repeat-items-v1';
 const fmt=n=>(n/100).toLocaleString('uk-UA',{minimumFractionDigits:n%100?2:0})+' ₴';
 const valid=(x)=>x && typeof x.productId==='string' && /^(?:nuts-mix|prom-[0-9]{1,24})$/.test(x.productId) && x.variantIndex===0 &&
   Number.isInteger(x.quantity)&&x.quantity>=1&&x.quantity<=99 && Object.hasOwn(units,x.salesUnit);
 const onlyItems=v=>Array.isArray(v)&&v.length>0&&v.length<=20&&v.every(valid)&&new Set(v.map(x=>x.productId)).size===v.length
   ?v.map(({productId,quantity,variantIndex,salesUnit})=>({productId,quantity,variantIndex,salesUnit})):null;
 const btn=(label,id)=>{const b=document.createElement('button');b.type='button';b.textContent=label;b.id=id;b.className='btn-glass px-6 py-3 rounded-full text-sm font-bold';return b;};
 function staff(container,input){
   const items=onlyItems(input?.items);if(!container||!items)return;
   const b=btn(repeat,'');b.removeAttribute('id');container.replaceChildren(b);
   b.onclick=()=>{try{sessionStorage.setItem(key,JSON.stringify({items,until:Date.now()+120000}));location.assign('/repeat');}catch{b.disabled=true;}};
 }
 let active=null;
 function staffInput(){
   try{const e=JSON.parse(sessionStorage.getItem(key));sessionStorage.removeItem(key);
     if(e && e.until>=Date.now() && e.until<=Date.now()+120000 && onlyItems(e.items))active={kind:'items',items:onlyItems(e.items),until:e.until};
   }catch{}
   return active?.until>=Date.now()?{kind:'items',items:active.items}:null;
 }
 async function quote(input){
   const res=await fetch('/api/medar-prom-catalog?action=repeat',{method:'POST',mode:'same-origin',credentials:input.kind==='items'?'same-origin':'omit',cache:'no-store',redirect:'error',
     referrerPolicy:'no-referrer',headers:{'content-type':'application/json'},body:JSON.stringify(input),signal:AbortSignal.timeout(8000)});
   if(!res.ok)throw Error(res.status===409?'items':res.status===404?'not_found':'offline');
   const {lines}=await res.json();
   if(!onlyItems(lines)||!lines.every(l=>typeof l.name==='string'&&Number.isSafeInteger(l.unitPriceMinor)&&l.unitPriceMinor>0))throw Error('offline');
   return lines;
 }
 const mounts=new WeakMap();
 async function mount(slot,input,cart){
   if(!slot||!input||!(input.kind==='items'?onlyItems(input.items):['card','cod'].includes(input.kind)&&/^[a-zA-Z0-9_-]{43}$/.test(input.receipt)))return;
   const generation={};mounts.set(slot,generation);const current=()=>slot.isConnected && mounts.get(slot)===generation;
   slot.replaceChildren();
   // A legacy/pending checkout has a status page, but is not eligible to reorder.
   if(input.kind!=='items'){
     try{await quote(input);}catch(e){if(e.message!=='items')return;}
     if(!current())return;
   }
   const go=btn(repeat,'medar-repeat'),add=btn('Додати у кошик','medar-repeat-add'),msg=document.createElement('p'),list=document.createElement('ul');
   let preview=null,busy=false;
   msg.setAttribute('role','status');list.className='my-2';slot.replaceChildren(go,msg,list);
   const cartLink=()=>{const a=document.createElement('a');a.href=typeof routeHref==='function'?routeHref('/cart'):'/cart';a.className='btn-ink px-5 py-3 rounded-full text-sm font-bold';a.textContent='До кошика';slot.append(a);};
   const paint=rows=>{preview=rows;list.replaceChildren(...rows.map(l=>{
     const li=document.createElement('li');li.textContent=l.name+' · '+l.quantity+' × '+fmt(l.unitPriceMinor)+' / '+units[l.salesUnit];return li;
   }));slot.append(add);go.textContent='Оновити';};
   async function run(commit){
     if(busy)return;busy=true;go.disabled=add.disabled=true;msg.textContent='';
     try{
       if(!cart.empty()){msg.textContent=occupied;return;}
       const lines=await quote(input);if(!current())return;
       if(!cart.empty()){msg.textContent=occupied;return;}
       if(commit&&preview&&JSON.stringify(lines)===JSON.stringify(preview)){
         const applied=await cart.apply(lines,current);
         if(!current())return;
         if(applied==='occupied'){msg.textContent=occupied;return;}
         if(applied!==true)throw Error('items');
         active=null;slot.replaceChildren();cartLink();return;
       }
       paint(lines);
     }catch(e){
       if(!current())return;
       preview=null;list.replaceChildren();add.remove();go.textContent='Оновити';
       msg.textContent=e.message==='items'?missing:'Спробуйте ще раз.';
     }finally{busy=false;go.disabled=add.disabled=false;}
   }
   go.onclick=()=>run(false);add.onclick=()=>run(true);
 }
 window.MedarStaffReorder=Object.freeze({mount:staff});
 window.MedarBuyerReorder=Object.freeze({mount,staffInput});
})();
