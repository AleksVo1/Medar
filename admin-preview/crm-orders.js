(() => {
  'use strict';
  const pane=document.getElementById('apanel-ord'), root=document.getElementById('crm-pickups');
  if (!pane || !root) return;
  const list=document.getElementById('admin-ord-body'), refresh=document.getElementById('crm-refresh');
  const more=document.getElementById('crm-more'), feedback=document.getElementById('crm-feedback');
  const rows=new Map(), stateLabel={new:'Нове',ready:'Готово до видачі',issued:'Видано',cancelled:'Скасовано'};
  const actionLabel={ready:'Готово до видачі',issue:'Видати',cancel:'Скасувати'};
  const actions={new:['ready','cancel'],ready:['issue','cancel'],issued:[],cancelled:[]};
  const date=new Intl.DateTimeFormat('uk-UA',{timeZone:'Europe/Kyiv',dateStyle:'short',timeStyle:'short'});
  const uah=new Intl.NumberFormat('uk-UA',{style:'currency',currency:'UAH',minimumFractionDigits:0});
  let busy=false,started=false,next=null;
  function element(tag,value,cls){const el=document.createElement(tag);if(value!==undefined)el.textContent=value;if(cls)el.className=cls;return el;}
  function timestamp(value){const t=new Date(value);return Number.isNaN(+t)?'':date.format(t);}
  function safeOrder(o){
    return o && o.mode==='sandbox' && o.paymentState==='unpaid' && Object.hasOwn(actions,o.state)
      && typeof o.id==='string' && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(o.id)
      && /^M-\d{1,18}$/.test(o.number) && Number.isSafeInteger(o.revision) && o.revision>=0
      && Number.isSafeInteger(o.totalMinor) && o.totalMinor>=0 && o.recipient && Array.isArray(o.lines)
      && Array.isArray(o.events);
  }
  function lock(on){busy=on;root.setAttribute('aria-busy',String(on));refresh.disabled=more.disabled=on;
    for(const b of list.querySelectorAll('[data-source="pickup"] button'))b.disabled=on;}
  // Legacy order dates may be human labels, not sortable timestamps. Keep their
  // source order at the end instead of inventing their position in the timeline.
  function timeKey(value){return typeof value==='string' && /^\d{4}-\d\d-\d\dT/.test(value) && Number.isFinite(Date.parse(value)) ? Date.parse(value) : -Infinity;}
  function localOrders(){return Array.isArray(store.orders)?store.orders.filter(o=>o && typeof o==='object'):[];}
  function localId(o){return typeof o.id==='string' || typeof o.id==='number' ? String(o.id):'';}
  function entries(){
    const local=localOrders(),counts=new Map();
    for(const o of local){const k=localId(o);counts.set(k,(counts.get(k)||0)+1);}
    return [...Array.from(rows.values(),o=>({o,source:'pickup',id:o.id,ms:timeKey(o.createdAt)})),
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
    list.replaceChildren(out);more.hidden=next===null;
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
  function clear(){rows.clear();next=null;render();}
  async function load(append=false){
    if(busy || (append && next===null))return;
    lock(true);feedback.textContent='…';
    try{
      const data=await api('orders',{before:append?next:null});
      if(!Array.isArray(data.orders) || !data.orders.every(safeOrder) ||
        !(data.nextBefore===null || (Number.isSafeInteger(data.nextBefore) && data.nextBefore>0)))throw Error('invalid orders');
      if(!append)rows.clear();for(const o of data.orders)rows.set(o.id,o);
      next=data.nextBefore;render();feedback.textContent=list.childElementCount?'':'Нічого не знайдено';
    }catch(err){
      if(!append || err.status===401 || err.status===403)clear();
      feedback.textContent='Не вдалося завантажити замовлення.';
    }finally{lock(false);}
  }
  async function transition(btn){
    const o=rows.get(btn.dataset.id),action=btn.dataset.action;
    if(busy || !o || !actions[o.state].includes(action))return;
    if(action!=='ready' && !window.confirm(actionLabel[action]+' · № '+o.number+'?'))return;
    lock(true);feedback.textContent='…';let stale=false;
    try{
      const data=await api('order-transition',{body:{id:o.id,revision:o.revision,action}});
      if(!safeOrder(data.order)||data.order.id!==o.id)throw Error('invalid order');
      rows.set(o.id,data.order);render();window.dispatchEvent(new Event('medar:orders-changed'));feedback.textContent='№ '+o.number+' · '+stateLabel[data.order.state];
    }catch(err){
      stale=err.status===409;if(err.status===401 || err.status===403)clear();
      feedback.textContent='Не вдалося зберегти замовлення. Спробуйте ще раз.';
    }finally{lock(false);}
    if(stale){await load();}
  }
  refresh.addEventListener('click',()=>load());more.addEventListener('click',()=>load(true));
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
  function onTab(){const visible=!pane.classList.contains('hidden');if(visible&&!started){started=true;render();load();}if(!visible)started=false;}
  new MutationObserver(onTab).observe(pane,{attributes:true,attributeFilter:['class']});onTab();
  window.addEventListener('pagehide',()=>{rows.clear();next=null;list.replaceChildren();feedback.textContent='';started=false;});
  window.addEventListener('pageshow',onTab);
})();
