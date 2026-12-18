(() => {
  'use strict';
  const pane=document.getElementById('apanel-ord'), root=document.getElementById('crm-pickups');
  if (!pane || !root) return;
  const list=document.getElementById('crm-orders-list'), refresh=document.getElementById('crm-refresh');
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
  function lock(on){busy=on;root.setAttribute('aria-busy',String(on));for(const b of root.querySelectorAll('button'))b.disabled=on;}
  function render(){
    const open=new Set([...list.querySelectorAll('details[open]')].map(el=>el.dataset.id));
    const out=document.createDocumentFragment();
    for(const o of rows.values()){
      const article=element('article',undefined,'crm-order'),details=element('details');
      details.dataset.id=o.id;details.open=open.has(o.id);
      details.append(element('summary','№ '+o.number+' · '+stateLabel[o.state]+' · '+uah.format(o.totalMinor/100)));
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
      details.append(bar);article.append(details);out.append(article);
    }
    list.replaceChildren(out);more.hidden=next===null;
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
      next=data.nextBefore;render();feedback.textContent=rows.size?'':'Нічого не знайдено';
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
  list.addEventListener('click',e=>{const b=e.target.closest('button[data-action]');if(b)transition(b);});
  function onTab(){const visible=!pane.classList.contains('hidden');if(visible&&!started){started=true;load();}if(!visible)started=false;}
  new MutationObserver(onTab).observe(pane,{attributes:true,attributeFilter:['class']});onTab();
  window.addEventListener('pagehide',()=>{clear();feedback.textContent='';started=false;});
  window.addEventListener('pageshow',onTab);
})();
