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
function renderLocalBom(){
 const prods=typeof store==='object'&&Array.isArray(store?.products)?store.products:[];
 const boms=prods.filter(p=>p.isBom);
 rows.replaceChildren();
 if(!boms.length){
  listState.textContent='Серверний модуль наборів не підключений. У локальному каталозі поки немає BOM-наборів.';
  return;
 }
 listState.textContent='Локальний режим наборів (із каталогу магазину).';
 for(const p of boms){
  const comps=Array.isArray(p.bom)?p.bom:[];
  const calcCap=()=>{
   if(!comps.length)return 0;
   return Math.min(...comps.map(c=>{
    const item=prods.find(x=>x.id===c.prodId||x.id===c.productId);
    const stock=item?(typeof getStock==='function'?getStock(item,c.vIdx||0):(item.variants?.[c.vIdx||0]?.stock||0)):0;
    const need=Math.max(1,Number(c.qty||c.quantity)||1);
    return Math.floor(stock/need);
   }));
  };
  const cap=calcCap();
  const li=E('li'),b=action('',()=>{
   const top=heading(p.name);top.append(action(K.close,close));
   const curCap=calcCap();
   const info=E('p',`${K.capacity}: ${curCap} шт.`);
   const ul=E('ul');ul.className='mg-lines';
   for(const c of comps){
    const item=prods.find(x=>x.id===c.prodId||x.id===c.productId);
    const stock=item?(typeof getStock==='function'?getStock(item,c.vIdx||0):(item.variants?.[c.vIdx||0]?.stock||0)):0;
    const need=Math.max(1,Number(c.qty||c.quantity)||1);
    const row=E('li'),d=E('div');
    d.append(E('strong',item?.name||c.prodId||c.productId),E('small',`${K.stock}: ${stock} шт.`));
    row.append(d,E('span',`${need} шт.`));ul.append(row);
   }
   const assemble=action('Зібрати 1 набір',()=>{
    if(calcCap()<1){notice.textContent='Недостатньо залишків складників для збірки.';return;}
    for(const c of comps){
     const item=prods.find(x=>x.id===c.prodId||x.id===c.productId);
     const v=item?.variants?.[c.vIdx||0];
     if(v&&typeof v.stock==='number')v.stock=Math.max(0,v.stock-Math.max(1,Number(c.qty||c.quantity)||1));
    }
    if(p.variants?.[0]&&typeof p.variants[0].stock==='number')p.variants[0].stock+=1;
    if(typeof MedarStore?.save==='function')MedarStore.save(store);
    notice.textContent=`Зібрано 1 × «${p.name}».`;
    renderLocalBom();
    if(typeof renderAdmin==='function')renderAdmin();
    b.click();
   });
   assemble.className='btn-amber';assemble.disabled=curCap<1;
   detail.append(info,E('h3',K.composition),ul,assemble);
  });
  b.append(E('strong',p.name),E('small',`${K.capacity}: ${cap} шт.`));
  li.append(b);rows.append(li);
 }
}
async function open(){
 reset();if(!show())return;
 const r=await request('status','gift-status');if(!r)return;
 session=r.code===200?model.parseStatus(r.j,serverRole):null;
 if(!session){renderLocalBom();return;}
 const curr=session;G('new').hidden=!curr.canWrite;await list();
 if(session===curr&&curr.canWrite&&pending.has(curr.scope))waiting(pending.get(curr.scope));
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
G('refresh').addEventListener('click',()=>void open());G('more').addEventListener('click',()=>void list(true));G('new').addEventListener('click',()=>edit());
new MutationObserver(()=>{if(show())void open();else reset();}).observe(root,{attributes:true,attributeFilter:['hidden']});
for(const ev of ['medar:staff-access-denied','medar:staff-logout','pagehide'])window.addEventListener(ev,revoke);
document.addEventListener('visibilitychange',()=>{if(show())void open();else reset();});
if(show())void open();
})();
