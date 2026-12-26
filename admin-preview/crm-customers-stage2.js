(()=>{'use strict';
const root=document.getElementById('s2-directory'),section=document.getElementById('crm-customers'),pane=document.getElementById('apanel-customers');
if(!root||!section||!pane||!['seller','owner'].includes(typeof serverRole==='string'&&serverRole))return;
const $=x=>root.querySelector('[data-'+x+']'),list=$('list'),card=$('card'),status=$('list-status'),query=$('search').querySelector('input'),copy=root.dataset;
const newCustomer=document.getElementById('customer-new')||$('new');
if(!newCustomer)return;
const okId=id=>typeof id==='string'&&/^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i.test(id);
const num=(x,a=0,b=Number.MAX_SAFE_INTEGER)=>Number.isSafeInteger(x)&&x>=a&&x<=b;
const txt=(v,a,b)=>typeof v==='string'&&v.trim().length>=a&&v.length<=b;
const moment=t=>typeof t==='string'&&/^\d{4}-\d\d-\d\dT/.test(t)&&Number.isFinite(Date.parse(t));
const dates=new Intl.DateTimeFormat('uk-UA',{dateStyle:'short',timeStyle:'short',timeZone:'Europe/Kyiv'});
const orderStates={new:'Нове',ready:'Готово до видачі',issued:'Видано',cancelled:'Скасовано'};
const open=()=>section.open&&!pane.classList.contains('hidden')&&!document.hidden;
let source='pickup',rows=new Map(),selected=null,dirNext=null,noteNext=null,histNext=null,revision=0,canWrite=false,scope=null,gen=0,cardGen=0,currentQuery='',busy=new Set(),ctls=new Map(),detailData=null,seenNotes=new Set(),seenHist=new Set(),lockWrite=false;
const e=(tag,s)=>{const n=document.createElement(tag);if(s!==undefined)n.textContent=s;return n;};
const btn=(title,fn)=>{const n=e('button',title);n.type='button';n.onclick=fn;return n;};
const cardHome=card.parentElement;
let showTotals=null, historyMinor=0;
function summaryButton(b,c){
 const avatar=e('span',c.name.trim().split(/\s+/).slice(0,2).map(x=>Array.from(x)[0]).join('').toLocaleUpperCase('uk'));
 avatar.className='mc-avatar';avatar.setAttribute('aria-hidden','true');
 const person=e('span');person.className='mc-person';person.append(e('strong',c.name),e('small','••• '+c.phoneLast4+(c.lastOrderAt?' · '+dates.format(Date.parse(c.lastOrderAt)):'')));
 const count=e('span');count.className='mc-metric';count.append(e('small','Замовлень'),e('strong',String(c.orderCount)));b.append(avatar,person,count);
 b.classList.add('mc-entry');b.setAttribute('aria-expanded','false');b.setAttribute('aria-controls','s2-person-card');
}
card.id='s2-person-card';
// Match the directory's NFC, whitespace and alphabet folding when reconciling
// an already-visible row with the server's authorized, freshly saved detail.
const foldName=v=>v.normalize('NFC').trim().replace(/\s+/gu,' ').replace(/[A-ZА-ЯЁҐЄІЇ]/gu,c=>c.toLowerCase());
function syncSummary(c){
 const trigger=list.querySelector('[data-id="'+c.id+'"]');
 if(!trigger||!rows.has(c.id))return true;
 const matches=!currentQuery||(/^\+380\d{9}$/.test(currentQuery)?c.phone===currentQuery:foldName(c.name).startsWith(foldName(currentQuery)));
 if(!matches){
  // The selected customer was renamed/re-numbered out of the active server filter.
  // Retire just this row; other loaded pages and the cursor remain valid.
  const next=trigger.nextElementSibling===card?card.nextElementSibling:trigger.nextElementSibling;
  hideCard();rows.delete(c.id);trigger.remove();
  if(!rows.size&&dirNext===null)status.textContent='—';
  (next?.matches('button[data-id]')?next:query).focus({preventScroll:true});
  return false;
 }
 const {id,name,source,orderCount,lastOrderAt,revision}=c;
 const masked={id,name,source,orderCount,lastOrderAt,revision,phoneLast4:c.phone.slice(-4)};
 rows.set(c.id,masked);trigger.replaceChildren();summaryButton(trigger,masked);
 return true;
}

function destroyRequest(k){ctls.get(k)?.abort();ctls.delete(k);busy.delete(k);}
function hideCard(){
 for(const k of ['detail','history','write'])destroyRequest(k);
 showTotals=null;historyMinor=0;
 ++cardGen;selected=null;revision=0;detailData=null;seenHist.clear();seenNotes.clear();noteNext=histNext=null;lockWrite=false;
 card.hidden=true;card.replaceChildren();cardHome.append(card);
 for(const n of list.querySelectorAll('[aria-pressed=true]')){n.setAttribute('aria-pressed','false');n.setAttribute('aria-expanded','false');}
}
function wipe(hard=false){++gen;for(const k of [...ctls.keys()])destroyRequest(k);hideCard();rows.clear();dirNext=null;currentQuery='';query.value='';list.replaceChildren();status.textContent='';canWrite=false;scope=null;newCustomer.hidden=true;$('more').hidden=true;if(hard)section.open=false;}
function denied(){wipe(true);}
async function call(k,action,{body,params={},cardScope=false}={}){
 destroyRequest(k);const c=new AbortController(),g=gen,h=cardGen;
 busy.add(k);ctls.set(k,c);const timer=setTimeout(()=>c.abort(),12000);
 const endpoint=new URL('/api/medar-cod',location.origin);endpoint.searchParams.set('action',action);for(const [key,v] of Object.entries(params))if(v!=null)endpoint.searchParams.set(key,v);
 try{const r=await fetch(endpoint,{method:body?'POST':'GET',headers:body?{'Content-Type':'application/json',Accept:'application/json',...(k==='write'?{'X-Medar-Customer-Scope':scope}:{})}:{Accept:'application/json'},
 body:body?JSON.stringify(body):undefined,mode:'same-origin',credentials:'same-origin',redirect:'error',cache:'no-store',referrerPolicy:'no-referrer',signal:c.signal});
 const j=/^application\/json(?:;|$)/i.test(r.headers.get('content-type')||'')?await r.json():null;
 if(ctls.get(k)!==c||!open()||g!==gen||(cardScope&&h!==cardGen))return null;
 if(r.status===401){denied();return null;}
 return {code:r.status,j};
 }catch{if(ctls.get(k)===c&&g===gen&&(!cardScope||h===cardGen)&&open())return {code:0,j:null};return null;}
 finally{clearTimeout(timer);if(ctls.get(k)===c){ctls.delete(k);busy.delete(k);}}
}
function summary(r,full=false){
 return r&&okId(r.id)&&r.source===source&&txt(r.name,2,120)&&num(r.orderCount)&&num(r.revision,1,2147483646)
 &&(source==='manual'?r.orderCount===0&&r.lastOrderAt===null:r.orderCount>0&&moment(r.lastOrderAt))
 &&(full?/^\+380\d{9}$/.test(r.phone):typeof r.phoneLast4==='string'&&/^\d{4}$/.test(r.phoneLast4)&&!Object.hasOwn(r,'phone'));
}
const cursor=(x,before,rows)=>x===null||(num(x,1)&&rows.length>0&&(before===null||x<before));
function opts(){for(const n of root.querySelectorAll('[data-source]'))n.setAttribute('aria-pressed',String(n.dataset.source===source));newCustomer.hidden=!canWrite;}
function refreshRows(){
 if(!scope)return;hideCard();void directory();
}
async function init(){
 wipe();if(!open())return;
 const r=await call('ready','crm-customers-status');if(!r)return;
 if(r.code!==200||r.j?.enabled!==true||r.j.available!==true||typeof r.j.canWrite!=='boolean'||typeof r.j.scope!=='string'||!/^[-A-Za-z0-9_]{43}$/.test(r.j.scope)){status.textContent='Немає актуальних даних';return;}
 scope=r.j.scope;canWrite=r.j.canWrite===true&&serverRole==='owner';opts();await directory();
}
async function directory(append=false){
 if(!scope||!open()||append&&(dirNext===null||busy.has('list')))return;
 const id=source,before=append?dirNext:null;
 if(!append){rows.clear();list.replaceChildren();dirNext=null;$('more').hidden=true;}
 status.textContent='…';
 const r=await call('list','crm-customer-search',{body:{source:id,...(currentQuery?{query:currentQuery}:{}),...(before!==null?{before}:{})}});
 if(!r||source!==id)return;
 const arr=r.j?.customers,next=r.j?.nextBefore;
 if(r.code===403){denied();return;}
 if(r.code!==200||!Array.isArray(arr)||arr.length>25||!arr.every(c=>summary(c))||!cursor(next,before,arr)||new Set(arr.map(c=>c.id)).size!==arr.length){
  status.textContent='Немає актуальних даних';return;
 }
 for(const row of arr){const {id,name,source,phoneLast4,orderCount,lastOrderAt,revision}=row,c={id,name,source,phoneLast4,orderCount,lastOrderAt,revision};if(rows.has(c.id))continue;rows.set(c.id,c);
  const b=btn('',()=>selected===c.id?closeDetail():void select(c.id));b.dataset.id=c.id;b.setAttribute('aria-pressed','false');
  summaryButton(b,c);list.append(b);}
 dirNext=next;$('more').hidden=next===null;status.textContent=rows.size?'':'—';
}
const relabel=(el,label)=>{const a=e('label',label);a.append(el);return a;};
function closeDetail(){const prev=selected;hideCard();(list.querySelector('[data-id="'+(prev||'')+'"]')||$('refresh')).focus();}
function frame(title){
 card.replaceChildren();card.hidden=false;const trigger=selected&&list.querySelector('[data-id="'+selected+'"]');if(card.parentElement!==cardHome)cardHome.prepend(card);if(trigger){trigger.setAttribute('aria-expanded','true');trigger.setAttribute('aria-pressed','true');}const h=e('h3',title);h.tabIndex=-1;
 const bar=e('div');bar.dataset.cardTools='';bar.append(h,btn('Закрити',closeDetail));card.append(bar);h.focus({preventScroll:true});return bar;
}
async function select(id){
 hideCard();selected=id;const b=list.querySelector('[data-id="'+id+'"]');b?.setAttribute('aria-pressed','true');
 frame(rows.get(id)?.name||'Клієнти');card.append(e('p','…'));await detail();
}
async function detail(append=false){
 const id=selected,before=append?noteNext:null;if(!id||append&&(before===null||busy.has('detail')))return;
 const r=await call('detail','crm-customer-detail',{params:{source,id,before},cardScope:true});if(!r||id!==selected)return;
 if(r.code===403){denied();return;}
 const c=r.j?.customer,notes=r.j?.notes,next=r.j?.nextBefore;
 const goodNote=n=>n&&okId(n.id)&&num(n.sequence,1)&&txt(n.body,1,1000)&&moment(n.createdAt)&&['owner','seller'].includes(n.authorRole);
 if(r.code!==200||!summary(c,true)||c.id!==id||!Array.isArray(notes)||notes.length>25||!notes.every(goodNote)||new Set(notes.map(n=>n.id)).size!==notes.length||!cursor(next,before,notes)){
  if(append){const err=card.querySelector('[data-notes-error]');if(err)err.textContent='Немає актуальних даних';}
  else{detailData=null;frame('Клієнти');card.append(e('p','Немає актуальних даних'),btn('Оновити',()=>void select(id)));}return;
 }
 if(append&&c.revision!==revision){await select(id);return;}
 if(!append){
  if(!syncSummary(c))return;
  detailData=c;revision=c.revision;const actions=frame(c.name);showTotals=MedarCustomerProfile.render(actions,actions.querySelector('h3'),c,source==='manual'?copy.labelManual:'Самовивіз');
  if(!c.orderCount)showTotals(0);
  if(canWrite&&source==='manual')actions.append(btn('Редагувати',()=>form('update')));
  if(canWrite)actions.append(btn(copy.labelNote,()=>form('note')));
  const groups=e('div');groups.className='mc-detail-groups';card.append(groups);const notesGroup=e('section');groups.append(notesGroup);const notesEl=e('div');notesEl.dataset.notes='';notesGroup.append(e('h4',copy.labelNotes),notesEl);
  const err=e('p');err.dataset.notesError='';err.setAttribute('role','status');notesGroup.append(err);
  const n=btn('Далі',()=>void detail(true));n.dataset.notesMore='';notesGroup.append(n);
  if(source==='pickup'){
   const h=e('div');h.dataset.history='';const hm=btn('Далі',()=>void historyLoad(true));hm.hidden=true;hm.dataset.historyMore='';
   const purchase=e('section');groups.prepend(purchase);purchase.append(e('h4','Історія замовлень'),h,hm);void historyLoad();
  }
 }
 for(const n of notes){if(seenNotes.has(n.id))continue;seenNotes.add(n.id);const a=e('article');a.append(e('p',n.body),e('small',dates.format(Date.parse(n.createdAt))));card.querySelector('[data-notes]').append(a);}
 if(!seenNotes.size&&!next)card.querySelector('[data-notes]').textContent='Нотаток поки немає';
 noteNext=next;card.querySelector('[data-notes-more]').hidden=next===null;
}
async function historyLoad(append=false){
 const id=selected,before=append?histNext:null;if(!id||source!=='pickup'||append&&(before===null||busy.has('history')))return;
 const r=await call('history','crm-customer-history',{params:{id,before},cardScope:true});if(!r||id!==selected)return;
 const arr=r.j?.orders,next=r.j?.nextBefore,target=card.querySelector('[data-history]');if(!target)return;
 if(r.code===403){denied();return;}
 if(r.code!==200||!Array.isArray(arr)||arr.length>25||!cursor(next,before,arr)||!arr.every(o=>o&&okId(o.id)&&o.mode==='sandbox'&&/^M-\d+$/.test(o.number)&&Object.hasOwn(orderStates,o.state)&&moment(o.createdAt)&&num(o.totalMinor)&&Array.isArray(o.lines)&&o.lines.every(l=>txt(l?.name,1,500)&&num(l.quantity,1)))){
  const er=e('p','Немає актуальних даних');er.setAttribute('role','status');target.append(er);return;
 }
 for(const o of arr){if(seenHist.has(o.id))continue;seenHist.add(o.id);historyMinor+=o.totalMinor;const a=e('article');a.append(e('strong',MedarOrderLabels.display(o,'pickup')+' · '+orderStates[o.state]),e('small',dates.format(Date.parse(o.createdAt))+' · '+(o.totalMinor/100).toLocaleString('uk-UA')+' ₴'));
 for(const l of o.lines)a.append(e('p',l.name+' × '+l.quantity));
 if(o.lines.length&&o.lines.every(l=>typeof l.productId==='string'&&num(l.variantIndex)&&['piece','kilogram','100g'].includes(l.salesUnit))){const slot=e('div');a.append(slot);window.MedarStaffReorder?.mount(slot,{items:o.lines.map(({productId,variantIndex,quantity,salesUnit})=>({productId,variantIndex,quantity,salesUnit}))});}target.append(a);}
 if(!seenHist.size&&!next)target.textContent='Замовлень поки немає';
 if(next===null&&seenHist.size===detailData.orderCount)showTotals(historyMinor);
 histNext=next;card.querySelector('[data-history-more]').hidden=next===null;
}
function normPhone(v){const x=v.trim().replace(/[\s()-]/g,'');return /^0\d{9}$/.test(x)?'+38'+x:/^380\d{9}$/.test(x)?'+'+x:x;}
function form(kind){
 if(!scope||!canWrite||serverRole!=='owner'||kind!=='note'&&source!=='manual'||kind!=='create'&&(!selected||!detailData))return;
 const id=selected,rev=revision,src=source,base=detailData;hideCard();selected=id;detailData=base;revision=rev;frame(kind==='note'?copy.labelNote:kind==='create'?'Додати':'Редагувати');
 const f=e('form'),name=e('input'),phone=e('input'),note=e('textarea'),feedback=e('p'),go=e('button','Зберегти');f.autocomplete='off';feedback.setAttribute('role','status');
 name.required=phone.required=note.required=true;name.minLength=2;name.maxLength=120;phone.type='tel';note.maxLength=1000;
 if(kind==='note')f.append(relabel(note,copy.labelNotes));else{if(kind==='update'){name.value=base.name;phone.value=base.phone;}f.append(relabel(name,'Покупець'),relabel(phone,'Телефон'));}
 f.append(go,feedback);card.append(f);let saved=null;
 f.onsubmit=async ev=>{
  ev.preventDefault();if(!scope||!canWrite||lockWrite||src!==source||!open())return;
  const canonical=normPhone(phone.value),n=name.value.trim(),body=note.value.trim();
  if(!saved&&(kind==='note'?!txt(body,1,1000):!txt(n,2,120)||!/^\+380\d{9}$/.test(canonical))){feedback.textContent='Немає актуальних даних';return;}
  if(!saved){const requestId=crypto.randomUUID();saved=kind==='create'?{requestId,name:n,phone:canonical}:kind==='update'?{requestId,id,revision:rev,name:n,phone:canonical}:{requestId,id,revision:rev,source:src,body};}
  lockWrite=true;go.disabled=true;[name,phone,note].forEach(v=>v.readOnly=true);feedback.textContent='…';
  const r=await call('write','crm-customer-'+kind,{body:saved,cardScope:true});if(!r||!f.isConnected)return;
  lockWrite=false;const j=r.j;
  if(r.code===403){denied();return;}
  if((r.code===201&&j?.created===true||r.code===200&&j?.created===false)&&okId(j.id)&&j.source===src&&num(j.revision,1,2147483647)&&(kind==='create'||j.id===id)&&(kind==='note'?okId(j.noteId):j.noteId===null)){
   // Editing or noting an existing record must not discard the previously loaded
   // cursors, search or inline placement. Refresh only its authorized detail.
   if(kind==='create'){hideCard();currentQuery=query.value='';await directory();}
   if(open()&&scope&&src===source)await select(j.id);return;
  }
  if(r.code===409&&j?.error==='staff_changed'){wipe();void init();return;}
  if(r.code===409&&j?.error==='duplicate'){feedback.textContent='Немає актуальних даних';f.append(btn('Пошук',()=>{query.value=currentQuery=n;refreshRows();}));return;}
  if(r.code===409){feedback.textContent=copy.labelConflict;f.append(btn('Оновити',()=>id?void select(id):refreshRows()));return;}
  if(r.code===400||r.code===404){saved=null;[name,phone,note].forEach(v=>v.readOnly=false);}
  go.disabled=false;feedback.textContent='Спробуйте ще раз.';
 };
}
$('search').onsubmit=ev=>{ev.preventDefault();if(!scope)return;const raw=query.value.trim();if(raw.length===1){destroyRequest('list');hideCard();rows.clear();list.replaceChildren();dirNext=null;$('more').hidden=true;status.textContent='Немає актуальних даних';return;}const norm=normPhone(raw);currentQuery=/^\+380\d{9}$/.test(norm)?norm:raw;refreshRows();};
for(const b of root.querySelectorAll('[data-source]'))b.onclick=()=>{if(!scope||source===b.dataset.source)return;source=b.dataset.source;query.value=currentQuery='';opts();refreshRows();};
$('refresh').onclick=()=>void init();newCustomer.onclick=()=>{
 if(!canWrite||serverRole!=='owner'||!open())return;
 hideCard();if(source!=='manual'){source='manual';query.value=currentQuery='';opts();void directory();}
 form('create');
 if(!card.hidden){card.scrollIntoView({block:'center'});card.querySelector('input')?.focus({preventScroll:true});}
};$('more').onclick=()=>void directory(true);
section.addEventListener('toggle',()=>{if(open())void init();else wipe();});
new MutationObserver(()=>{if(pane.classList.contains('hidden'))wipe(true);}).observe(pane,{attributes:true,attributeFilter:['class']});
for(const ev of ['medar:staff-logout','medar:staff-access-denied','pagehide'])window.addEventListener(ev,()=>wipe(true));document.addEventListener('visibilitychange',()=>{if(document.hidden)wipe(true);});
if(open())void init();
})();
