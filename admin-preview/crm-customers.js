(() => {
  'use strict';
  const byId = id => document.getElementById(id);
  const root = byId('crm-customers'), pane = byId('apanel-customers');
  if (!root || !pane) return;
  const list = byId('crm-customer-list'), history = byId('crm-customer-history'), card = byId('crm-customer-card');
  const name = byId('crm-customer-name'), phone = byId('crm-customer-phone'), back = byId('crm-customer-back');
  const refresh = byId('crm-customer-refresh'), dirStatus = byId('crm-customer-status'), histStatus = byId('crm-history-status');
  const dirMore = byId('crm-customer-more'), histMore = byId('crm-history-more');
  const dir = stream(), hist = stream();
  const uuid = v => typeof v === 'string' && /^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i.test(v);
  const states = {new:'Нове',ready:'Готово до видачі',issued:'Видано',cancelled:'Скасовано'};
  const units = {piece:'шт.',kilogram:'кг','100g':'× 100 г'};
  const dt = new Intl.DateTimeFormat('uk-UA',{timeZone:'Europe/Kyiv',dateStyle:'short',timeStyle:'short'});
  const money = new Intl.NumberFormat('uk-UA',{style:'currency',currency:'UAH',maximumFractionDigits:2});
  const ts = v => typeof v === 'string' && Number.isFinite(Date.parse(v));
  const text = v => typeof v === 'string' && v.trim().length > 0;
  const positive = v => Number.isSafeInteger(v) && v > 0;
  const customerOK = c => c && uuid(c.id) && text(c.name) && text(c.phone) && positive(c.orderCount) &&
    ts(c.lastOrderAt) && c.mode === 'sandbox';
  const orderOK = o => o && uuid(o.id) && o.mode === 'sandbox' && /^M-\d+$/.test(o.number) && Object.hasOwn(states,o.state) &&
    ts(o.createdAt) && Number.isSafeInteger(o.totalMinor) && o.totalMinor >= 0 && Array.isArray(o.lines) &&
    o.lines.every(l => l && text(l.name) && typeof l.quantity === 'number' && Number.isFinite(l.quantity) && l.quantity > 0);
  let showTotals = null;
  let selected = null;const cardHome=card.parentElement,query=byId('crm-customer-query');
  const available = () => root.open && !pane.classList.contains('hidden') && !document.hidden;
  function stream(){return {next:null,controller:null,items:new Map()};}
  function clear(s){
    s.controller?.abort(); s.controller=null; s.next=null; s.items.clear();
  }
  function el(tag,txt,cls){const a=document.createElement(tag); if(txt!==undefined)a.textContent=txt;if(cls)a.className=cls;return a;}
  function controls(){
    refresh.disabled=!!dir.controller;
    for(const [s,more,region] of [[dir,dirMore,list],[hist,histMore,history]]){
      more.hidden=s.next===null; more.disabled=!!s.controller; region.setAttribute('aria-busy',String(!!s.controller));
    }
  }
  function closeCard(){
    showTotals = null;
    card.querySelector('.crm-head').prepend(name);
    card.querySelectorAll('.mc-profile-avatar,.mc-identity,.mc-profile-metrics').forEach(node=>node.remove());
    clear(hist);selected=null;cardHome.append(card);name.textContent='';phone.textContent='';history.replaceChildren();histStatus.textContent='';card.hidden=true;
    for(const b of list.children){b.setAttribute('aria-pressed','false');b.setAttribute('aria-expanded','false');}
    controls();
  }
  function reset(){
    clear(dir);if(query)query.value='';closeCard();list.replaceChildren();dirStatus.textContent='';controls();
  }
  function drawContact(c){
    const b=el('button');b.type='button';b.dataset.customerId=c.id;b.setAttribute('aria-pressed',String(selected===c.id));
    b.setAttribute('aria-controls',card.id);b.setAttribute('aria-expanded','false');b.className='mc-entry';
    const avatar=el('span',c.phone.slice(-2),'mc-avatar');avatar.setAttribute('aria-hidden','true');
    const person=el('span',undefined,'mc-person'),metric=el('span',undefined,'mc-metric');
    person.append(el('strong',c.phone),el('small',c.name+' · '+dt.format(Date.parse(c.lastOrderAt))));
    metric.append(el('small','Замовлень'),el('strong',String(c.orderCount)));b.append(avatar,person,metric);
    list.append(b);
  }
  function drawOrder(o){
    const a=el('article');a.dataset.orderId=o.id;
    a.append(el('strong',MedarOrderLabels.display(o,'pickup')+' · '+states[o.state]),el('p',dt.format(Date.parse(o.createdAt))+' · '+money.format(o.totalMinor/100),'crm-meta'));
    const lines=el('ul');for(const l of o.lines)lines.append(el('li',l.name+' · '+l.quantity+' '+(units[l.salesUnit]||'')));
    a.append(lines); history.append(a);
    // Historical names and prices are for reading only. Requote only fully identified pickup lines.
    if(o.lines.length && o.lines.every(l=>text(l.productId) && Object.hasOwn(units,l.salesUnit) && Number.isSafeInteger(l.variantIndex) && l.variantIndex>=0)){
      const slot=el('div');slot.dataset.reorderSlot='';a.append(slot);
      window.MedarStaffReorder?.mount(slot,{items:o.lines.map(({productId,variantIndex,quantity,salesUnit})=>({productId,variantIndex,quantity,salesUnit}))});
    }
  }
  async function load(which,append=false){
    if(!available())return;
    const isDir=which===dir, s=which, feedback=isDir?dirStatus:histStatus;
    const key=selected, before=append?s.next:null;
    if(s.controller || (append && before===null) || (!isDir&&!key))return;
    const ctl=new AbortController();s.controller=ctl;const timer=setTimeout(()=>ctl.abort(),12000);
    feedback.textContent='…';controls();
    try{
      const url=new URL('/api/medar-cod',location.origin);url.searchParams.set('action',isDir?'customers':'customer-history');
      if(!isDir)url.searchParams.set('id',key);if(before!==null)url.searchParams.set('before',String(before));
      const r=await fetch(url,{method:'GET',mode:'same-origin',credentials:'same-origin',cache:'no-store',redirect:'error',signal:ctl.signal});
      if(!r.ok){const error=Error();error.status=r.status;throw error;}
      const data=await r.json();
      if(s.controller!==ctl||!available()||(!isDir&&selected!==key))return;
      const rows=isDir?data.customers:data.orders, next=data.nextBefore;
      if(!Array.isArray(rows)||rows.length>25||!rows.every(isDir?customerOK:orderOK)||
        !(next===null||(positive(next)&&rows.length>0&&(before===null||next<before))))throw Error();
      for(const row of rows){
        if(s.items.has(row.id))continue;
        s.items.set(row.id,row);if(isDir)drawContact(row);else drawOrder(row);
      }
      if(!isDir && next===null && hist.items.size===dir.items.get(key)?.orderCount){
        showTotals([...hist.items.values()].reduce((sum,order)=>sum+order.totalMinor,0));
      }
      s.next=next;feedback.textContent=s.items.size?'':'Нічого не знайдено';if(isDir&&query?.value.trim())filter();
    }catch(e){
      if(s.controller!==ctl||!available())return;
      if(e.status===401||e.status===403){window.dispatchEvent(new Event('medar:staff-access-denied'));dirStatus.textContent='Не вдалося завантажити замовлення.';}
      else feedback.textContent='Не вдалося завантажити замовлення.';
    }finally{clearTimeout(timer);if(s.controller===ctl){s.controller=null;controls();}}
  }
  function reload(){reset();void load(dir);}
  function filter(){
    const q=(query?.value||'').trim().toLocaleLowerCase('uk'),digits=q.replace(/[\s()+-]/g,'');
    let found=false;for(const b of list.querySelectorAll('button[data-customer-id]')){
      const c=dir.items.get(b.dataset.customerId),match=!q||c.name.toLocaleLowerCase('uk').includes(q)||(/^\d+$/.test(digits)&&c.phone.replace(/\D/g,'').includes(digits));
      b.hidden=!match;found||=match;
    }
    dirStatus.textContent=!found&&dir.next===null?'Нічого не знайдено':'';
  }
  query?.addEventListener('input',()=>{closeCard();filter();});
  refresh.addEventListener('click',reload);
  dirMore.addEventListener('click',()=>void load(dir,true));histMore.addEventListener('click',()=>void load(hist,true));
  list.addEventListener('click',e=>{
    const b=e.target.closest('button[data-customer-id]');if(!b || !list.contains(b))return;
    const c=dir.items.get(b.dataset.customerId);if(!c)return;
    if(selected===c.id){closeCard();b.focus();return;}closeCard();selected=c.id;name.textContent=c.name;showTotals=MedarCustomerProfile.render(card.querySelector('.crm-head'),name,c,'Самовивіз');b.setAttribute('aria-pressed','true');b.setAttribute('aria-expanded','true');card.hidden=false;
    name.focus();void load(hist);
  });
  back.addEventListener('click',()=>{const prev=selected;closeCard();const b=[...list.children].find(x=>x.dataset.customerId===prev);(b||refresh).focus();});
  function hide(){reset();root.open=false;}
  root.addEventListener('toggle',()=>{if(available())reload();else reset();});
  new MutationObserver(()=>{if(pane.classList.contains('hidden'))hide();}).observe(pane,{attributes:true,attributeFilter:['class']});
  window.addEventListener('medar:staff-access-denied',reset);
  window.addEventListener('pagehide',hide);
  document.addEventListener('visibilitychange',()=>{if(document.hidden)hide();});
  window.addEventListener('medar:orders-changed',()=>{if(available())reload();});
})();
