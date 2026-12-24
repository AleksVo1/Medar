(()=>{
'use strict';
const root=document.getElementById('apanel-gifts'),model=window.MedarGiftDraftModel;
if(!root||!model||!['owner','seller'].includes(typeof serverRole==='string'&&serverRole))return;
const K=JSON.parse(root.dataset.giftLabels),G=k=>root.querySelector('[data-'+k+']');
const rows=G('list'),detail=G('detail'),notice=G('feedback'),listState=G('list-state');
const unit={piece:K.unitPiece,kilogram:K.unitKg,'100g':K.unit100g};
const show=()=>!root.hidden&&!document.hidden;
const active=new Map(),order=new Map(),pending=new Map();
let epoch=0,session=null,next=null,selected=null,mode=0;
const E=(tag,text)=>{const node=document.createElement(tag);if(text!==undefined)node.textContent=text;return node;};
const action=(text,fn)=>{const b=E('button',text);b.type='button';b.addEventListener('click',fn);return b;};
const field=(text,input)=>{const l=E('label',text);l.append(input);return l;};
const capacity=v=>K.capacity+': '+(v===null?K.unavailable:v);
function abort(key){active.get(key)?.abort();active.delete(key);}
function clearCard(focus=false){
  const id=selected;mode++;selected=null;abort('detail');abort('skus');
  detail.replaceChildren();detail.hidden=true;
  for(const b of rows.querySelectorAll('button[aria-pressed=true]'))b.setAttribute('aria-pressed','false');
  if(focus)(rows.querySelector('[data-key="'+(id||'')+'"]')||G('refresh')).focus();
}
function reset(){
  epoch++;for(const k of active.keys())abort(k);clearCard();order.clear();rows.replaceChildren();
  session=null;next=null;listState.textContent=notice.textContent='';G('more').hidden=G('new').hidden=true;
}
function revoke(){reset();pending.clear();if(show())listState.textContent=K.unavailable;}
async function request(key,op,options={}){
  abort(key);const c=new AbortController(),serial=epoch;active.set(key,c);
  const endpoint=new URL('/api/medar-cod',location.origin);endpoint.searchParams.set('action',op);
  for(const [key,val] of Object.entries(options.args||{}))if(val!=null&&val!=='')endpoint.searchParams.set(key,String(val));
  const timer=setTimeout(()=>c.abort(),12000);
  try{
    const resp=await fetch(endpoint,{method:options.body?'POST':'GET',
      headers:{Accept:'application/json',...(options.body?{'content-type':'application/json','X-Medar-Gift-Scope':options.scope}:{})},
      body:options.body?JSON.stringify(options.body):undefined,signal:c.signal,cache:'no-store',
      mode:'same-origin',credentials:'same-origin',redirect:'error',referrerPolicy:'no-referrer'});
    const j=/^application\/json(?:;|$)/i.test(resp.headers.get('content-type')||'')?await resp.json():null;
    if(serial!==epoch||active.get(key)!==c||!show())return null;
    if(resp.status===401||resp.status===403){window.dispatchEvent(new Event('medar:staff-access-denied'));return null;}
    return {code:resp.status,j};
  }catch{return serial===epoch&&active.get(key)===c&&show()?{code:0,j:null}:null;}
  finally{clearTimeout(timer);if(active.get(key)===c)active.delete(key);}
}
async function list(more=false){
  if(!session||more&&(next===null||active.has('list')))return;
  const before=more?next:null;
  if(!more){next=null;order.clear();rows.replaceChildren();G('more').hidden=true;}
  listState.textContent='…';
  const r=await request('list','gift-recipes',{args:{before}});if(!r)return;
  const page=r.code===200&&model.parseRecipes(r.j,before);
  if(!page){listState.textContent=K.unavailable;return;}
  for(const x of page.recipes){
    if(order.has(x.id))continue;order.set(x.id,x);
    const li=E('li'),b=action('',()=>void read(x.id));b.dataset.key=x.id;b.setAttribute('aria-pressed',String(x.id===selected));
    b.append(E('strong',x.name),E('small',capacity(x.capacity)));li.append(b);rows.append(li);
  }
  next=page.nextBefore;G('more').hidden=next===null;listState.textContent=order.size?'':'—';
}
const GIFT_LS_KEY='medar_custom_gift_sets_v1';
let localMode=false,localSets=[],localCatalog=[];
function readLocalSets(){try{const x=JSON.parse(localStorage.getItem(GIFT_LS_KEY)||'[]');return Array.isArray(x)?x:[];}catch{return[];}}
function writeLocalSets(sets){try{localStorage.setItem(GIFT_LS_KEY,JSON.stringify(sets));}catch{}}
async function fetchLocalCatalog(){
 if(localCatalog.length)return localCatalog;
 for(const [url,creds] of [['/api/medar-prom-catalog','omit'],['/api/medar-products-admin','same-origin']]){
  try{
   const r=await fetch(url,{cache:'no-store',credentials:creds,headers:{Accept:'application/json'}});
   if(r.ok){
    const data=await r.json();
    if(Array.isArray(data?.products)&&data.products.length){
     localCatalog=data.products.map(p=>({id:p.id,name:p.name,priceUah:Math.round((p.priceMinor||0))/100,img:p.imageUrls?.[0]||''}));
     return localCatalog;
    }
   }
  }catch{}
 }
 const prods=typeof store==='object'&&Array.isArray(store?.products)?store.products:[];
 localCatalog=prods.map(p=>({id:p.id,name:p.name,priceUah:Number(p.variants?.[0]?.price)||0,img:p.img||''}));
 return localCatalog;
}
async function persistLocalSets(sets){
 writeLocalSets(sets);
 try{
  const r=await fetch('/api/medar-settings?section=gift-sets',{
   method:'PATCH',credentials:'same-origin',
   headers:{'Content-Type':'application/json',Accept:'application/json'},
   body:JSON.stringify({sets})
  });
  if(r.ok){
   const data=await r.json();
   if(Array.isArray(data?.sets)){localSets=data.sets;writeLocalSets(localSets);}
   return {ok:true};
  }
  const err=await r.json().catch(()=>({}));
  return {ok:false,error:err?.error||('HTTP '+r.status)};
 }catch{return {ok:false,error:'network'};}
}
const BOX_STYLES=[
 {id:'kraft',label:'Крафт + стрічка',img:'/assets/gift_box_kraft.webp'},
 {id:'wood',label:'Дерев’яна скринька',img:'/assets/gift_box_wood.webp'},
 {id:'espresso',label:'Преміум еспресо',img:'/assets/gift_box_espresso.webp'},
 {id:'vector',label:'CSS / SVG',img:''}
];
const posLabel=n=>`${n} ${n===1?'позиція':n<5?'позиції':'позицій'}`;
function buildGiftPreviewCard(s){
 const card=E('article');card.className='gift-card';
 const box=BOX_STYLES.find(b=>b.id===s.boxStyle)||BOX_STYLES[0];
 const media=E('div');media.className='gift-card__media'+(box.id==='vector'?' gift-card__media--vector':'');
 if(box.img){const im=E('img');im.src=box.img;im.alt=s.name||'';media.append(im);}else{media.textContent='🎁';}
 const badges=E('div');badges.className='gift-card__badges';
 const bDark=E('span',s.badge||'ПОДАРУНКОВИЙ НАБІР');bDark.className='gift-badge gift-badge--dark';badges.append(bDark);
 const retail=Math.round(Number(s.retailTotal)||0),price=Math.round(Number(s.priceUah)||0);
 const disc=retail>price&&retail>0?Math.round((1-price/retail)*100):0;
 if(disc>0){const bAmb=E('span',`−${disc}%`);bAmb.className='gift-badge gift-badge--amber';badges.append(bAmb);}
 media.append(badges);
 const totalUnits=(s.items||[]).reduce((sum,it)=>sum+Math.max(1,Math.round(Number(it.qty)||1)),0);
 if(totalUnits>0){const cnt=E('span',posLabel(totalUnits));cnt.className='gift-card__count';media.append(cnt);}
 const body=E('div');body.className='gift-card__body';
 const title=E('h3',s.name||'Назва набору');title.className='gift-card__title';body.append(title);
 if(s.description){const desc=E('p',s.description);desc.className='gift-card__desc';body.append(desc);}
 const boxWrap=E('div');boxWrap.className='gift-card__box';
 const head=E('div');head.className='gift-card__box-head';
 head.append(E('span','У складі набору'));
 if(s.showGiftBox!==false){const w=E('span','🎁 + подарункова коробка');w.className='gift-card__wrap';head.append(w);}
 boxWrap.append(head);
 const ul=E('ul');ul.className='gift-card__list';
 for(const it of s.items||[]){
  const li=E('li'),nm=E('span',it.name),qty=Math.max(1,Math.round(Number(it.qty)||1));
  const pill=E('b',s.showItemPrices?`${qty} × ${Math.round(it.priceUah)} ₴`:`× ${qty}`);
  li.append(nm,pill);ul.append(li);
 }
 boxWrap.append(ul);body.append(boxWrap);
 const foot=E('div');foot.className='gift-card__footer';
 const priceBox=E('div');priceBox.className='gift-card__price';
 if(retail>price){
  const old=E('div');old.className='gift-card__old';
  const st=E('s',`${retail} ₴`),em=E('em',`−${retail-price} ₴`);
  old.append(st,em);priceBox.append(old);
 }
 priceBox.append(E('strong',`${price} ₴`));
 const cta=E('button','У кошик');cta.type='button';cta.className='gift-card__cta';cta.disabled=true;
 foot.append(priceBox,cta);body.append(foot);
 card.append(media,body);
 return card;
}
function editLocalSet(existing=null,isCopy=false){
 const isEdit=Boolean(existing&&!isCopy);
 detail.hidden=false;
 const top=heading(isEdit?'Редагування набору':(isCopy?'Копія набору (новий)':'Новий подарунковий набір'));
 top.append(action(K.close,()=>clearCard(true)));
 const previewWrap=E('div');previewWrap.className='mg-preview-wrap';
 const form=E('form');
 const nameInp=E('input');nameInp.type='text';nameInp.required=true;nameInp.maxLength=160;nameInp.placeholder='Наприклад: Мікс меду';nameInp.value=existing?.name?(isCopy?existing.name+' (копія)':existing.name):'';
 const badgeInp=E('input');badgeInp.type='text';badgeInp.maxLength=40;badgeInp.placeholder='ПОДАРУНКОВИЙ НАБІР';badgeInp.value=existing?.badge||'';
 const descInp=E('input');descInp.type='text';descInp.maxLength=400;descInp.placeholder='Короткий опис набору для сайту';descInp.value=existing?.description||'';
 const nameRuInp=E('input');nameRuInp.type='text';nameRuInp.maxLength=160;nameRuInp.placeholder='Например: Микс мёда';nameRuInp.value=existing?.nameRu?(isCopy?existing.nameRu+' (копия)':existing.nameRu):'';
 const badgeRuInp=E('input');badgeRuInp.type='text';badgeRuInp.maxLength=40;badgeRuInp.placeholder='ПОДАРОЧНЫЙ НАБОР';badgeRuInp.value=existing?.badgeRu||'';
 const descRuInp=E('input');descRuInp.type='text';descRuInp.maxLength=400;descRuInp.placeholder='Краткое описание набора';descRuInp.value=existing?.descriptionRu||'';
 const priceInp=E('input');priceInp.type='number';priceInp.min='0';priceInp.step='1';priceInp.inputMode='numeric';priceInp.value=existing?String(existing.priceUah):'';
 let boxStyle=['kraft','wood','espresso','vector'].includes(existing?.boxStyle)?existing.boxStyle:'kraft';
 const boxGrid=E('div');boxGrid.className='mg-box-grid';
 function drawBoxPicker(){
  boxGrid.replaceChildren();
  for(const bs of BOX_STYLES){
   const b=E('button');b.type='button';b.className='mg-box-btn';b.setAttribute('aria-pressed',String(boxStyle===bs.id));
   if(bs.img){const im=E('img');im.src=bs.img;im.alt='';b.append(im);}else{const v=E('span','🎁');v.className='mg-box-vec';b.append(v);}
   b.append(E('span',bs.label));
   b.addEventListener('click',()=>{boxStyle=bs.id;drawBoxPicker();updatePreview();});
   boxGrid.append(b);
  }
 }
 const pubLbl=E('label');pubLbl.className='mg-check';const pubCb=E('input');pubCb.type='checkbox';pubCb.checked=existing?existing.published!==false:true;pubLbl.append(pubCb,document.createTextNode('Показувати на сайті (розділ «Бокси»)'));
 const wrapLbl=E('label');wrapLbl.className='mg-check';const wrapCb=E('input');wrapCb.type='checkbox';wrapCb.checked=existing?existing.showGiftBox!==false:true;wrapLbl.append(wrapCb,document.createTextNode('Показати «Подарункове пакування»'));
 const itemPriceLbl=E('label');itemPriceLbl.className='mg-check';const itemPriceCb=E('input');itemPriceCb.type='checkbox';itemPriceCb.checked=existing?.showItemPrices===true;itemPriceLbl.append(itemPriceCb,document.createTextNode('Показувати ціну кожного товару'));
 const chosen=new Map((existing?.items||[]).map(it=>[it.productId,{...it}]));
 const listUl=E('ul');listUl.className='mg-lines';
 const sumInfo=E('p');sumInfo.style.fontWeight='700';
 const picker=E('fieldset'),searchInp=E('input'),sel=E('select'),addBtn=action('+ Додати товар',addChosen);
 searchInp.type='search';searchInp.placeholder='Пошук товару в каталозі…';
 const formStatus=E('p');formStatus.setAttribute('role','status');
 const submit=E('button',isEdit?'Зберегти набір':'Створити набір');submit.type='submit';submit.className='btn-amber';
 let priceTouched=Boolean(existing);
 function currentDraft(){
  const items=[...chosen.values()];
  const retailTotal=Math.round(items.reduce((s,it)=>s+it.priceUah*it.qty,0)*100)/100;
  const priceUah=Math.max(0,Math.round((Number(priceInp.value)||retailTotal*0.9)*100)/100);
  return {name:nameInp.value.trim(),badge:badgeInp.value.trim(),description:descInp.value.trim(),nameRu:nameRuInp.value.trim(),badgeRu:badgeRuInp.value.trim(),descriptionRu:descRuInp.value.trim(),boxStyle,showGiftBox:wrapCb.checked,showItemPrices:itemPriceCb.checked,published:pubCb.checked,priceUah,retailTotal,items};
 }
 function updatePreview(){previewWrap.replaceChildren(buildGiftPreviewCard(currentDraft()));}
 priceInp.addEventListener('input',()=>{priceTouched=true;updatePreview();});
 function updateSum(){
  const total=Math.round([...chosen.values()].reduce((s,it)=>s+it.priceUah*it.qty,0)*100)/100;
  const suggested=Math.round(total*0.9);
  sumInfo.textContent=chosen.size?`Вартість товарів окремо: ${total} ₴ · Рекомендовано (−10%): ${suggested} ₴`:'Додайте товари до набору нижче.';
  if(!priceTouched&&chosen.size)priceInp.value=String(suggested);
  submit.disabled=chosen.size===0;
  updatePreview();
 }
 function drawLine(it){
  const li=E('li'),info=E('div'),qty=E('input');
  qty.type='number';qty.min='1';qty.max='99';qty.step='1';qty.value=String(it.qty);
  info.append(E('strong',it.name),E('small',`${it.priceUah} ₴ / шт.`));
  qty.addEventListener('input',()=>{it.qty=Math.max(1,Math.min(99,Math.round(Number(qty.value)||1)));updateSum();});
  const rm=action(K.remove,()=>{chosen.delete(it.productId);li.remove();renderSelect();updateSum();});
  li.append(info,field(K.quantity,qty),rm);
  listUl.append(li);
 }
 function renderSelect(){
  const q=searchInp.value.trim().toLowerCase();
  sel.replaceChildren();
  for(const p of localCatalog){
   if(chosen.has(p.id))continue;
   if(q&&!p.name.toLowerCase().includes(q))continue;
   const opt=E('option',`${p.name} · ${p.priceUah} ₴`);opt.value=p.id;sel.append(opt);
  }
  addBtn.disabled=sel.options.length===0;
 }
 function addChosen(){
  const p=localCatalog.find(x=>x.id===sel.value);
  if(!p||chosen.has(p.id))return;
  const it={productId:p.id,name:p.name,qty:1,priceUah:p.priceUah,img:p.img||''};
  chosen.set(it.productId,it);drawLine(it);renderSelect();updateSum();
 }
 searchInp.addEventListener('input',renderSelect);
 for(const inp of [nameInp,badgeInp,descInp,wrapCb,itemPriceCb,pubCb]){inp.addEventListener('input',updatePreview);inp.addEventListener('change',updatePreview);}
 for(const it of chosen.values())drawLine(it);
 drawBoxPicker();
 const metaTwo=E('div');metaTwo.className='mg-two';
 metaTwo.append(field('Назва набору',nameInp),field('Бейдж набору (опційно)',badgeInp));
 const ruBox=E('div');ruBox.className='mg-ru-box';
 const ruTwo=E('div');ruTwo.className='mg-two';
 ruTwo.append(field('Назва (RU)',nameRuInp),field('Бейдж (RU)',badgeRuInp));
 ruBox.append(E('span','Російська версія (RU, опційно)'),ruTwo,field('Короткий опис (RU)',descRuInp));
 const toggles=E('div');toggles.style.cssText='display:flex;flex-wrap:wrap;gap:.6rem 1.25rem;align-items:center;';
 toggles.append(pubLbl,wrapLbl,itemPriceLbl);
 picker.append(field('Пошук товару',searchInp),field('Оберіть товар',sel),addBtn);
 form.append(E('h3','Універсальне зображення коробки'),boxGrid,metaTwo,field('Короткий опис',descInp),ruBox,E('h3',K.composition),listUl,sumInfo,field('Ціна набору на сайті (₴)',priceInp),toggles,picker,submit,formStatus);
 detail.append(previewWrap,form);
 updatePreview();
 void fetchLocalCatalog().then(()=>{renderSelect();updateSum();});
 form.addEventListener('submit',async ev=>{
  ev.preventDefault();
  const d=currentDraft();
  if(!d.name||!d.items.length)return;
  const id=isEdit?existing.id:('gift-'+Date.now().toString(36)+'-'+Math.random().toString(36).slice(2,6));
  const nextSet={id,...d};
  const nextList=isEdit?localSets.map(x=>x.id===id?nextSet:x):[nextSet,...localSets];
  localSets=nextList;
  submit.disabled=true;formStatus.textContent='Зберігаємо…';
  const res=await persistLocalSets(nextList);
  submit.disabled=false;
  renderLocalSets();
  if(res.ok){notice.textContent=`Набір «${d.name}» збережено та оновлено для сайту! (Усього наборів: ${localSets.length})`;clearCard();}
  else{
   notice.textContent=res.error==='migration_required'
    ?`Локально збережено. Для синхронізації на сайт виконай міграцію 202612230009_gift_sets.sql у Supabase.`
    :`Локально збережено. Помилка сервера (${res.error}).`;
   clearCard();
  }
 });
}
function renderLocalSets(){
 rows.replaceChildren();
 const newBtn=G('new');
 if(newBtn){newBtn.hidden=false;newBtn.textContent='+ Додати набір';}
 const listTitle=document.getElementById('mg-list-title');
 if(listTitle)listTitle.textContent=localSets.length?`${K.drafts} (${localSets.length})`:K.drafts;
 listState.textContent=localSets.length?'': 'Наборів ще немає. Натисніть «+ Додати набір», щоб скласти перший набір із товарів.';
 for(const s of localSets){
  const li=E('li');
  const b=action('',()=>{
   const top=heading(s.name),tools=E('div');tools.className='mg-actions';
   tools.append(action(K.edit,()=>editLocalSet(s,false)));
   tools.append(action('Дублювати',()=>editLocalSet(s,true)));
   const del=action(K.remove,async()=>{
    if(!window.confirm(`Видалити набір «${s.name}»?`))return;
    localSets=localSets.filter(x=>x.id!==s.id);
    await persistLocalSets(localSets);
    renderLocalSets();clearCard();
    notice.textContent=`Набір «${s.name}» видалено.`;
   });
   del.style.color='#b91c1c';
   tools.append(del,action(K.close,()=>clearCard(true)));
   top.append(tools);
   const wrap=E('div');wrap.className='mg-preview-wrap';wrap.append(buildGiftPreviewCard(s));
   const meta=E('p',`${s.published!==false?'На сайті':'Приховано'} · ${s.priceUah} ₴`+(s.retailTotal>s.priceUah?` (замість ${s.retailTotal} ₴)`:''));
   detail.append(wrap,meta);
  });
  b.append(E('strong',s.name),E('small',`${s.items?.length||0} поз. · ${s.priceUah} ₴ · ${s.published!==false?'На сайті':'Приховано'}`));
  li.append(b);rows.append(li);
 }
}
async function loadLocalSets(){
 localMode=true;
 localSets=readLocalSets();
 try{
  const r=await fetch('/api/medar-settings?section=gift-sets',{cache:'no-store',credentials:'same-origin',headers:{Accept:'application/json'}});
  if(r.ok){
   const data=await r.json();
   if(data&&data.persistent&&Array.isArray(data.sets)){localSets=data.sets;writeLocalSets(localSets);}
  }
 }catch{}
 renderLocalSets();
 void fetchLocalCatalog();
}
async function open(){
 reset();if(!show())return;
 await loadLocalSets();
}
function heading(text){
  const block=E('div'),h=E('h2',text);detail.hidden=false;detail.replaceChildren();block.className='mg-block';h.tabIndex=-1;
  block.append(h);detail.append(block);h.focus({preventScroll:true});return block;
}
function close(){if(session?.canWrite&&pending.has(session.scope))return waiting(pending.get(session.scope));clearCard(true);}
async function read(id){
  if(!session||!model.uuid(id))return;
  if(session.canWrite&&pending.has(session.scope))return waiting(pending.get(session.scope));
  clearCard();selected=id;rows.querySelector('[data-key="'+id+'"]')?.setAttribute('aria-pressed','true');
  const serial=mode;
  heading(order.get(id)?.name||K.title).append(action(K.close,close));detail.append(E('p','…'));
  const r=await request('detail','gift-recipe',{args:{id}});if(!r||mode!==serial)return;
  const d=r.code===200&&model.parseRecipe(r.j,id);
  if(!d){heading(K.title).append(action(K.close,close));detail.append(E('p',K.unavailable),action(K.refresh,()=>void read(id)));return;}
  const top=heading(d.name),tools=E('div');tools.className='mg-actions';top.append(tools);
  if(session.canWrite)tools.append(action(K.edit,()=>edit(d)));tools.append(action(K.close,close));
  const lines=E('ul');lines.className='mg-lines';
  for(const x of d.components){
    const li=E('li'),info=E('div');
    info.append(E('strong',x.name),E('small',x.productId),E('small',x.availableUnits===null?K.unavailable:K.stock+': '+x.availableUnits+' '+unit[x.salesUnit]));
    li.append(info,E('span',x.quantity+' '+unit[x.salesUnit]));lines.append(li);
  }
  detail.append(E('p',capacity(d.capacity)),E('h3',K.composition),lines);
}
function waiting(a){
  if(!session||a.scope!==session.scope)return;
  abort('detail');abort('skus');mode++;selected=a.ref?.id??null;heading(a.body.name);
  const status=E('p',a.running?'…':K.retryHint);status.setAttribute('role','status');
  const retry=action(K.retry,()=>void save(a));retry.disabled=a.running;
  detail.append(status,retry);
}
async function save(a){
  if(!session?.canWrite||session.scope!==a.scope||a.running||!show())return;
  if(pending.size>=4&&!pending.has(a.scope))pending.delete(pending.keys().next().value);
  a.running=true;pending.set(a.scope,a);waiting(a);
  const r=await request('save','gift-save',{body:a.body,scope:a.scope});a.running=false;if(!r)return;
  const verdict=model.decideSave(r.code,r.j,a.body);
  if(verdict.state==='saved'){
    pending.delete(a.scope);clearCard();const now=mode;notice.textContent=K.saved;await list();
    if(now===mode&&show())await read(verdict.id);return;
  }
  if(verdict.state==='staff_changed'){await open();return;}
  if(verdict.state==='conflict'){
    pending.delete(a.scope);clearCard();heading(a.body.name).append(action(K.close,close));
    const p=E('p',r.code===409?K.conflict:K.unavailable);p.setAttribute('role','alert');
    detail.append(p,action(K.refresh,()=>a.body.id?void read(a.body.id):void open()));return;
  }
  if(verdict.state==='edit'){
    pending.delete(a.scope);edit(a.ref,a.draft);const status=detail.querySelector('[data-form-status]');if(status)status.textContent=K.unavailable;return;
  }
  waiting(a);
}
function edit(ref=null,savedDraft=null){
  if(!session?.canWrite||!show())return;
  if(pending.has(session.scope))return waiting(pending.get(session.scope));
  abort('detail');abort('skus');mode++;selected=ref?.id??null;notice.textContent='';
  heading(ref?.name||K.add).append(action(K.close,close));
  const form=E('form'),title=E('input');title.required=true;title.minLength=2;title.maxLength=240;title.value=savedDraft?.name??ref?.name??'';
  const items=E('ul');items.className='mg-lines';items.setAttribute('aria-label',K.composition);
  const picker=E('fieldset'),q=E('input'),skuSelect=E('select');q.type='search';q.maxLength=240;q.autocomplete='off';
  const tools=E('div');tools.className='mg-actions';
  const search=action(K.search,()=>void load()),more=action(K.more,()=>void load(true)),add=action(K.addComponent,addSku);
  const skusStatus=E('p'),formStatus=E('p');skusStatus.setAttribute('role','status');formStatus.setAttribute('role','status');formStatus.dataset.formStatus='';
  const submit=E('button',K.save);submit.className='btn-amber';submit.type='submit';
  const lines=new Map((savedDraft?.components??ref?.components??[]).map(c=>[c.productId,{...c}]));
  let skuCursor=null,qActive='';
  const catalog=new Map(),S=mode;
  function canSave(){submit.disabled=lines.size===0||[...lines.values()].some(x=>!Number.isSafeInteger(x.quantity)||x.quantity<1||x.quantity>99);}
  function renderOptions(){
    const old=skuSelect.value;skuSelect.replaceChildren();
    for(const c of catalog.values()){
      if(lines.has(c.productId))continue;
      const o=E('option',c.name+' · '+c.productId+' · '+unit[c.salesUnit]);o.value=c.productId;skuSelect.append(o);
    }
    if([...skuSelect.options].some(o=>o.value===old))skuSelect.value=old;
    skuSelect.disabled=skuSelect.options.length===0;add.disabled=skuSelect.disabled||lines.size>=20;more.hidden=skuCursor===null;
  }
  function renderLine(x){
    const li=E('li'),info=E('div'),qty=E('input');qty.type='number';qty.inputMode='numeric';qty.min='1';qty.max='99';qty.step='1';qty.required=true;qty.value=String(x.quantity);
    info.append(E('strong',x.name),E('small',x.productId+' · '+unit[x.salesUnit]));
    if(x.availableUnits===null)info.append(E('small',K.unavailable));
    qty.addEventListener('input',()=>{x.quantity=qty.valueAsNumber;canSave();});
    const remove=action(K.remove,()=>{lines.delete(x.productId);li.remove();renderOptions();canSave();(add.disabled?search:add).focus();});
    remove.setAttribute('aria-label',K.remove+': '+x.name);
    li.append(info,field(K.quantity,qty),remove);items.append(li);return qty;
  }
  function addSku(){
    const c=catalog.get(skuSelect.value);if(!c||lines.has(c.productId)||lines.size>=20)return;
    const x={...c,quantity:1};lines.set(x.productId,x);const f=renderLine(x);renderOptions();canSave();f.focus();
  }
  async function load(append=false){
    if(append&&(skuCursor===null||active.has('skus')))return;
    if(!append){abort('skus');catalog.clear();skuCursor=null;qActive=q.value.trim();renderOptions();}
    if(qActive&&([...qActive].length<2||[...qActive].length>120)){skusStatus.textContent=K.unavailable;return;}
    const before=append?skuCursor:null,query=qActive;skusStatus.textContent='…';
    const r=await request('skus','gift-skus',{args:{q:query,before}});
    if(!r||mode!==S||!form.isConnected||query!==qActive)return;
    const page=r.code===200&&model.parseSkus(r.j,before);
    if(!page){skusStatus.textContent=K.unavailable;return;}
    for(const c of page.items)catalog.set(c.productId,c);
    skuCursor=page.nextBefore;renderOptions();skusStatus.textContent=catalog.size?'':'—';
  }
  q.addEventListener('keydown',ev=>{if(ev.key==='Enter'){ev.preventDefault();void load();}});
  for(const c of lines.values())renderLine(c);
  tools.append(search,more);picker.append(field(K.search,q),tools,field(K.catalogSku,skuSelect),add,skusStatus);
  form.append(field(K.name,title),E('h3',K.composition),items,picker,submit,formStatus);
  detail.append(form);canSave();title.focus();void load();
  form.addEventListener('submit',ev=>{
    ev.preventDefault();if(!session?.canWrite||!show()||pending.has(session.scope))return;
    const draft={name:title.value.trim(),components:[...lines.values()].map(c=>({...c}))};
    const body=model.draftBody({requestId:crypto.randomUUID(),...draft,...(ref?{id:ref.id,revision:ref.revision}:{})});
    if(!body){formStatus.textContent=K.unavailable;return;}
    void save({ref,draft,body,scope:session.scope,running:false});
  });
}
G('refresh').addEventListener('click',()=>void open());G('more').addEventListener('click',()=>void list(true));G('new').addEventListener('click',()=>localMode?editLocalSet():edit());
new MutationObserver(()=>{if(show())void open();else reset();}).observe(root,{attributes:true,attributeFilter:['hidden']});
for(const ev of ['medar:staff-access-denied','medar:staff-logout','pagehide'])window.addEventListener(ev,revoke);
document.addEventListener('visibilitychange',()=>{if(show())void open();else reset();});
if(show())void open();
})();
