(() => {
  'use strict';
  const pane=document.getElementById('apanel-ord'), root=document.getElementById('crm-pickups');
  if (!pane || !root) return;
  const list=document.getElementById('admin-ord-body'), refresh=document.getElementById('crm-refresh');
  const more=document.getElementById('crm-more'), feedback=document.getElementById('crm-feedback');
  const cardFeedback=document.getElementById('crm-card-feedback'), cards=new Map();
  const cardLabels={creating:'Провайдер ще не підтвердив оплату.',pending:'Провайдер ще не підтвердив оплату.',
    paid:'Провайдер підтвердив оплату.',failed:'Оплата не пройшла.',expired:'Термін дії рахунку минув.',reversed:'Оплату скасовано.'};
  const carriers={pickup:'Самовивіз',novaposhta:'Нова пошта',ukrposhta:'Укрпошта'};
  const cardId=v=>typeof v==='string' && /^[0-9a-f]{32}$/.test(v);
  const rows=new Map(), stateLabel={new:'Нове',ready:'Готово до видачі',issued:'Видано',cancelled:'Скасовано'};
  const actionLabel={ready:'Готово до видачі',issue:'Видати',cancel:'Скасувати'};
  const actions={new:['ready','cancel'],ready:['issue','cancel'],issued:[],cancelled:[]};
  const date=new Intl.DateTimeFormat('uk-UA',{timeZone:'Europe/Kyiv',dateStyle:'short',timeStyle:'short'});
  const uah=new Intl.NumberFormat('uk-UA',{style:'currency',currency:'UAH',minimumFractionDigits:0});
  let busy=false,started=false,next=null,cardBusy=false,cardNext=null,epoch=0,pickupLoaded=false,cardLoaded=false;
  function element(tag,value,cls){const el=document.createElement(tag);if(value!==undefined)el.textContent=value;if(cls)el.className=cls;return el;}
  function timestamp(value){const t=new Date(value);return Number.isNaN(+t)?'':date.format(t);}
  function safeOrder(o){
    return o && o.mode==='sandbox' && o.paymentState==='unpaid' && Object.hasOwn(actions,o.state)
      && typeof o.id==='string' && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(o.id)
      && /^M-\d{1,18}$/.test(o.number) && Number.isSafeInteger(o.revision) && o.revision>=0
      && Number.isSafeInteger(o.totalMinor) && o.totalMinor>=0 && o.recipient && Array.isArray(o.lines)
      && Array.isArray(o.events);
  }
  function updateControls(){root.setAttribute('aria-busy',String(busy||cardBusy));
    refresh.disabled=busy&&cardBusy;more.hidden=next===null&&cardNext===null;
    more.disabled=(busy||next===null)&&(cardBusy||cardNext===null);}
  function lock(on){busy=on;updateControls();
    for(const b of list.querySelectorAll('[data-source="pickup"] button'))b.disabled=on;}
  // Legacy order dates may be human labels, not sortable timestamps. Keep their
  // source order at the end instead of inventing their position in the timeline.
  function timeKey(value){return typeof value==='string' && /^\d{4}-\d\d-\d\dT/.test(value) && Number.isFinite(Date.parse(value)) ? Date.parse(value) : -Infinity;}
  function safeCard(o){return o && cardId(o.id) && o.mode==='sandbox' && Number.isFinite(timeKey(o.createdAt)) &&
    Object.hasOwn(cardLabels,o.state) && Object.hasOwn(carriers,o.carrier) && typeof o.reviewRequired==='boolean' &&
    Number.isSafeInteger(o.totalMinor) && o.totalMinor>=0 && Array.isArray(o.lines) &&
    o.lines.every(l=>l && typeof l.name==='string' && Number.isFinite(l.quantity) && l.quantity>0 &&
      Number.isSafeInteger(l.unitPriceMinor) && l.unitPriceMinor>=0);}
  function localOrders(){return Array.isArray(store.orders)?store.orders.filter(o=>o && typeof o==='object'):[];}
  function localId(o){return typeof o.id==='string' || typeof o.id==='number' ? String(o.id):'';}
  function entries(){
    const local=localOrders(),counts=new Map();
    for(const o of local){const k=localId(o);counts.set(k,(counts.get(k)||0)+1);}
    return [...Array.from(rows.values(),o=>({o,source:'pickup',id:o.id,ms:timeKey(o.createdAt)})),
      ...Array.from(cards.values(),o=>({o,source:'card',id:o.id,ms:timeKey(o.createdAt)})),
      ...local.map(o=>({o,source:'local',id:localId(o),unique:counts.get(localId(o))===1,ms:timeKey(o.createdAt)}))]
      .sort((a,b)=>a.ms===b.ms?0:a.ms>b.ms?-1:1);
  }
  function render(){
    const open=new Set([...list.querySelectorAll('details[open]')].map(el=>el.dataset.key));
    const active=document.activeElement, focus=active?.closest('details'), focusKey=focus?.dataset.key;
    const out=document.createDocumentFragment();
    for(const {o,source,id,unique} of entries()){
      const article=element('article',undefined,'crm-order'),details=element('details'),summary=element('summary');
      const key=source+':'+id;
      article.dataset.source=source;article.dataset.orderId=id;
      details.dataset.id=id;details.dataset.key=key;details.open=open.has(key);
      article.append(details);details.append(summary);out.append(article);
      if(source==='card'){
        const status=o.reviewRequired?'Статус оплати: Перевірити':cardLabels[o.state];
        summary.append(element('span','№ '+id.slice(0,12)+' · '+status+' · '+uah.format(o.totalMinor/100)),
          element('span','Оплата карткою · Тестовий режим','crm-channel'));
        details.append(element('p','№ '+id,'crm-meta'),element('p',timestamp(o.createdAt)+' · '+carriers[o.carrier],'crm-meta'));
        const lines=element('ul');
        for(const line of o.lines)lines.append(element('li',line.name+' × '+line.quantity+' · '+uah.format(line.unitPriceMinor/100)));
        details.append(lines);continue;
      }
      if(source==='local'){
        const price=typeof o.total==='number' && Number.isFinite(o.total)?uah.format(o.total):'—';
        summary.append(element('span','№ '+id+' · '+(o.paySt||'—')+' · '+price),element('span',o.ch||'—','crm-channel'));
        details.append(element('p',[o.cust,o.delivery].filter(Boolean).join(' · ')),
          element('p',o.createdAt && Number.isFinite(timeKey(o.createdAt))?timestamp(o.createdAt):o.date||'','crm-meta'),
          element('p',o.summary||''),element('p', /liqpay/i.test(o.pay||'')?'':o.pay||'','crm-meta'));
        if(id && unique && adminUi.role==='owner' && canRestoreOrder(o)){
          const bar=element('div',undefined,'crm-actions'),b=element('button','Refund');
          b.type='button';b.dataset.localRefund=id;bar.append(b);details.append(bar);
        }
        continue;
      }
      summary.append(element('span','№ '+o.number+' · '+stateLabel[o.state]+' · '+uah.format(o.totalMinor/100)),
        element('span','Самовивіз · Тестовий режим','crm-channel'));
      details.append(element('p',o.recipient.name+' · '+o.recipient.phone),element('p',timestamp(o.createdAt)+' · Не оплачено','crm-meta'));
      const lines=element('ul');
      for(const line of o.lines){const suffix={piece:'шт.',kilogram:'кг','100g':'× 100 г'}[line.salesUnit]||'';
        lines.append(element('li',line.name+' · '+line.quantity+' '+suffix+' · '+uah.format(line.unitPriceMinor/100)));}
      details.append(lines);
      if(o.discountMinor>0)details.append(element('p','Знижка · '+uah.format(o.discountMinor/100),'crm-meta'));
      const events=element('ol',undefined,'crm-meta');
      for(const e of o.events){const label=e.type==='created'?stateLabel.new:stateLabel[e.type];
        if(label)events.append(element('li',timestamp(e.at)+' · '+label));}
      details.append(events);
      const bar=element('div',undefined,'crm-actions');
      for(const action of actions[o.state]){const b=element('button',actionLabel[action]);b.type='button';b.dataset.action=action;b.dataset.id=o.id;b.disabled=busy;bar.append(b);}
      details.append(bar);
    }
    list.replaceChildren(out);updateControls();
    if(focusKey){
      const detail=[...list.querySelectorAll('details')].find(el=>el.dataset.key===focusKey);
      const replacement=detail && [...detail.querySelectorAll('button')].find(b=>active.tagName==='BUTTON' &&
        b.dataset.action===active.dataset.action && b.dataset.localRefund===active.dataset.localRefund);
      (replacement && !replacement.disabled?replacement:detail?.querySelector('summary'))?.focus({preventScroll:true});
    }
  }
  async function api(action,{before,body}={}){
    const url=new URL('/api/medar-cod',location.origin);url.searchParams.set('action',action);
    if(before!=null)url.searchParams.set('before',String(before));
    const response=await fetch(url,{credentials:'same-origin',mode:'same-origin',redirect:'error',cache:'no-store',signal:AbortSignal.timeout(12000),
      ...(body?{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}:{})});
    if(!response.ok){const err=Error('request failed');err.status=response.status;throw err;}
    return response.json();
  }
  function emptyFeedback(){return pickupLoaded&&cardLoaded&&!list.childElementCount?'Нічого не знайдено':'';}
  function clear(){rows.clear();next=null;render();}
  // Denied sessions and page navigation invalidate all outstanding reads, including
  // the other source. Neither source writes into local POS/order accounting.
  function resetRemote(){
    epoch++;pickupLoaded=cardLoaded=false;feedback.textContent='';if(cardFeedback)cardFeedback.textContent='';rows.clear();cards.clear();next=null;cardNext=null;cardBusy=false;lock(false);render();
  }
  const signalDenied=()=>window.dispatchEvent(new Event('medar:staff-access-denied'));
  window.addEventListener('medar:staff-access-denied',()=>{resetRemote();list.replaceChildren();});
  function denied(e){return e.status===401||e.status===403;}
  async function loadCards(append=false){
    if(!cardFeedback || cardBusy || (append&&cardNext===null))return;
    const gen=epoch,before=append?cardNext:null;
    cardBusy=true;cardLoaded=false;updateControls();cardFeedback.textContent='';
    if(feedback.textContent==='Нічого не знайдено')feedback.textContent='';
    try{
      const data=await api('card-orders',{before});if(gen!==epoch)return;
      if(!Array.isArray(data.orders)||!data.orders.every(safeCard)||
        !(data.nextBefore===null||(cardId(data.nextBefore)&&data.nextBefore!==before)))throw Error('invalid card orders');
      if(!append)cards.clear();for(const o of data.orders)cards.set(o.id,o);
      cardNext=data.nextBefore;cardLoaded=true;render();
      if(!feedback.textContent || feedback.textContent==='Нічого не знайдено')feedback.textContent=emptyFeedback();
    }catch(err){
      if(gen!==epoch)return;
      if(denied(err))signalDenied();else if(!append){cards.clear();cardNext=null;render();}
      cardFeedback.textContent='Оплата карткою: Не вдалося завантажити замовлення.';
    }finally{if(gen===epoch){cardBusy=false;updateControls();}}
  }
  async function load(append=false){
    if(busy || (append && next===null))return;
    const gen=epoch;pickupLoaded=false;lock(true);feedback.textContent='…';
    try{
      const data=await api('orders',{before:append?next:null});if(gen!==epoch)return;
      if(!Array.isArray(data.orders) || !data.orders.every(safeOrder) ||
        !(data.nextBefore===null || (Number.isSafeInteger(data.nextBefore) && data.nextBefore>0)))throw Error('invalid orders');
      if(!append)rows.clear();for(const o of data.orders)rows.set(o.id,o);
      next=data.nextBefore;pickupLoaded=true;render();feedback.textContent=emptyFeedback();
    }catch(err){
      if(gen!==epoch)return;
      if(denied(err))signalDenied();else if(!append)clear();
      feedback.textContent='Не вдалося завантажити замовлення.';
    }finally{if(gen===epoch)lock(false);}
  }
  async function transition(btn){
    const o=rows.get(btn.dataset.id),action=btn.dataset.action;
    if(busy || !o || !actions[o.state].includes(action))return;
    if(action!=='ready' && !window.confirm(actionLabel[action]+' · № '+o.number+'?'))return;
    const gen=epoch;lock(true);feedback.textContent='…';let stale=false;
    try{
      const data=await api('order-transition',{body:{id:o.id,revision:o.revision,action}});
      if(gen!==epoch)return;
      if(!safeOrder(data.order)||data.order.id!==o.id)throw Error('invalid order');
      rows.set(o.id,data.order);render();window.dispatchEvent(new Event('medar:orders-changed'));feedback.textContent='№ '+o.number+' · '+stateLabel[data.order.state];
    }catch(err){
      if(gen!==epoch)return;stale=err.status===409;if(denied(err))signalDenied();
      feedback.textContent='Не вдалося зберегти замовлення. Спробуйте ще раз.';
    }finally{if(gen===epoch)lock(false);}
    if(stale){await load();}
  }
  function loadBoth(append=false){void load(append);void loadCards(append);}
  refresh.addEventListener('click',()=>loadBoth());more.addEventListener('click',()=>loadBoth(true));
  list.addEventListener('click',e=>{
    const b=e.target.closest('button');if(!b || !list.contains(b))return;
    const row=b.closest('article');
    if(row?.dataset.source==='pickup' && b.dataset.action && row.dataset.orderId===b.dataset.id){transition(b);return;}
    if(row?.dataset.source!=='local' || adminUi.role!=='owner' || !b.dataset.localRefund || row.dataset.orderId!==b.dataset.localRefund)return;
    // Resolve against the current source array, not the displayed row index.
    const matches=store.orders.filter(o=>o && localId(o)===b.dataset.localRefund);
    if(matches.length===1 && canRestoreOrder(matches[0]))refundOrd(store.orders.indexOf(matches[0]));
  });
  window.addEventListener('medar:local-orders-render',()=>{if(!pane.classList.contains('hidden'))render();});
  function onTab(){const visible=!pane.classList.contains('hidden');if(visible&&!started){started=true;render();loadBoth();}if(!visible)started=false;}
  new MutationObserver(onTab).observe(pane,{attributes:true,attributeFilter:['class']});onTab();
  window.addEventListener('pagehide',()=>{resetRemote();list.replaceChildren();feedback.textContent='';if(cardFeedback)cardFeedback.textContent='';started=false;});
  window.addEventListener('pageshow',onTab);
})();
