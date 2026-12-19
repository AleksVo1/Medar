(() => {
  'use strict';
  const pane=document.getElementById('apanel-ord'), root=document.getElementById('crm-pickups');
  if (!pane || !root) return;
  const list=document.getElementById('admin-ord-body'), refresh=document.getElementById('crm-refresh');
  const more=document.getElementById('crm-more'), feedback=document.getElementById('crm-feedback');
  const cardFeedback=document.getElementById('crm-card-feedback'), cards=new Map();
  const posOn=root.dataset.sharedPosSource==='true',pickupOn=root.dataset.pickupSource!=='false';
  const posRows=new Map(),posFeedback=document.getElementById('crm-pos-feedback');
  let posBusy=false,posNext=null,posLoaded=!posOn;
  const get=id=>document.getElementById('crm-'+id);
  const search=get('order-query'), channelFilter=get('order-channel'), paymentFilter=get('order-payment'), fulfilFilter=get('order-fulfil');
  const filtersForm=get('order-tools'), filterCount=get('order-filter-count'), filterSet=get('order-filters'), filterToggle=get('filter-toggle');
  const count=get('order-count'), empty=get('order-empty'), reset=get('order-reset'), scope=get('scope-feedback'), moreWrap=get('order-more-wrap');
  const dialog=get('order-dialog'), close=get('order-close'), detail=get('order-detail'), detailTitle=get('order-dialog-title'), detailStatus=get('order-action-status');

  const cardLabels={creating:'Провайдер ще не підтвердив оплату.',pending:'Провайдер ще не підтвердив оплату.',
    paid:'Провайдер підтвердив оплату.',failed:'Оплата не пройшла.',expired:'Термін дії рахунку минув.',reversed:'Оплату скасовано.'};
  const carriers={pickup:'Самовивіз',novaposhta:'Нова пошта',ukrposhta:'Укрпошта'};
  const cardId=v=>typeof v==='string' && /^[0-9a-f]{32}$/.test(v);
  const rows=new Map(), stateLabel={new:'Нове',ready:'Готово до видачі',issued:'Видано',cancelled:'Скасовано'};
  const actionLabel={ready:'Готово до видачі',issue:'Видати',cancel:'Скасувати'};
  const actions={new:['ready','cancel'],ready:['issue','cancel'],issued:[],cancelled:[]};
  const date=new Intl.DateTimeFormat('uk-UA',{timeZone:'Europe/Kyiv',dateStyle:'short',timeStyle:'short'});
  const uah=new Intl.NumberFormat('uk-UA',{style:'currency',currency:'UAH',minimumFractionDigits:0});
  let busy=false,started=false,next=null,cardBusy=false,cardNext=null,epoch=0,pickupLoaded=!pickupOn,cardLoaded=false;
  function element(tag,value,cls){const el=document.createElement(tag);if(value!==undefined)el.textContent=value;if(cls)el.className=cls;return el;}
  function timestamp(value){const t=new Date(value);return Number.isNaN(+t)?'':date.format(t);}
  const validLine=l=>l&&typeof l.name==='string'&&Number.isSafeInteger(l.quantity)&&l.quantity>0&&Number.isSafeInteger(l.unitPriceMinor)&&l.unitPriceMinor>=0&&Number.isSafeInteger(l.quantity*l.unitPriceMinor);
  function safeOrder(o){
    return o && o.mode==='sandbox' && o.paymentState==='unpaid' && Object.hasOwn(actions,o.state)
      && typeof o.id==='string' && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(o.id)
      && /^M-\d{1,18}$/.test(o.number) && Number.isSafeInteger(o.revision) && o.revision>=0
      && Number.isSafeInteger(o.totalMinor) && o.totalMinor>=0 && o.recipient && Array.isArray(o.lines)
      && o.lines.every(validLine) && Array.isArray(o.events);
  }
  function updateControls(){
    refresh.disabled=accessDenied||((busy||!pickupOn)&&cardBusy&&(posBusy||!posOn));more.hidden=accessDenied||(next===null&&cardNext===null&&posNext===null);moreWrap.hidden=more.hidden;
    more.disabled=(busy||next===null)&&(cardBusy||cardNext===null)&&(posBusy||posNext===null);
  }
  function lock(on){busy=on;updateControls();
    for(const b of detail.querySelectorAll('[data-action]'))b.disabled=on;}
  function refreshScope(){
    if(!accessDenied)drawEmpty(shown.length,Boolean(search.value.trim()||channelFilter.value||paymentFilter.value||fulfilFilter.value));
  }
  // Legacy order dates may be human labels, not sortable timestamps. Keep their
  // source order at the end instead of inventing their position in the timeline.
  function timeKey(value){return typeof value==='string' && /^\d{4}-\d\d-\d\dT/.test(value) && Number.isFinite(Date.parse(value)) ? Date.parse(value) : -Infinity;}
  function safeCard(o){return o && cardId(o.id) && o.mode==='sandbox' && Number.isFinite(timeKey(o.createdAt)) &&
    Object.hasOwn(cardLabels,o.state) && Object.hasOwn(carriers,o.carrier) && typeof o.reviewRequired==='boolean' &&
    Number.isSafeInteger(o.totalMinor) && o.totalMinor>=0 && Array.isArray(o.lines) && o.lines.every(validLine);}
  function localOrders(){return Array.isArray(store.orders)?store.orders.filter(o=>o && typeof o==='object'):[];}
  function localId(o){return typeof o.id==='string' || typeof o.id==='number' ? String(o.id):'';}
  function entries(){
    const local=localOrders(),counts=new Map();
    for(const o of local){const k=localId(o);counts.set(k,(counts.get(k)||0)+1);}
    return [...Array.from(rows.values(),o=>({o,source:'pickup',id:o.id,ms:timeKey(o.createdAt)})),
      ...Array.from(cards.values(),o=>({o,source:'card',id:o.id,ms:timeKey(o.createdAt)})),
      ...Array.from(posRows.values(),o=>({o,source:'shared-pos',id:o.id,ms:timeKey(o.createdAt)})),
      ...local.map(o=>({o,source:'local',id:localId(o),unique:counts.get(localId(o))===1,ms:timeKey(o.createdAt)}))]
      .sort((a,b)=>a.ms===b.ms?0:a.ms>b.ms?-1:1);
  }
  const known=(map,key)=>Object.hasOwn(map,key)?map[key]:'—';
  const channels={site:'Сайт',pos:'Каса · Одеса'};
  const payFilters={paid:'Оплачено',unpaid:'Не оплачено',pending:'Очікує оплати',failed:'Оплата не пройшла',expired:'Термін дії рахунку минув',reversed:'Оплату скасовано',refunded:'Повернено',review:'Перевірити'};
  const fulfilFilters={new:'Не розпочато',ready:'Готово до видачі',issued:'Видано',cancelled:'Скасовано'};
  const orderStates={new:'Нове',ready:'В роботі',issued:'Завершено',cancelled:'Скасовано'};
  const cardPay={creating:'pending',pending:'pending',paid:'paid',failed:'failed',expired:'expired',reversed:'reversed'};
  const tone={paid:'green',unpaid:'amber',pending:'amber',failed:'neutral',expired:'neutral',reversed:'neutral',refunded:'neutral',review:'amber',ready:'green',issued:'green',new:'neutral',cancelled:'neutral'};
  const colLabels=['Замовлення','Канал / отримання','Стан','Оплата','Виконання','Сума'];
  function optionList(select,all,values){
    select.add(new Option(all,''));
    for(const [key,label] of Object.entries(values))select.add(new Option(label,key));
  }
  optionList(channelFilter,'Усі канали',channels);optionList(paymentFilter,'Будь-яка оплата',payFilters);optionList(fulfilFilter,'Усі етапи',fulfilFilters);
  function visibleDate(entry){
    return Number.isFinite(entry.ms)?timestamp(entry.o.createdAt):(entry.source==='local'&&typeof entry.o.date==='string'&&entry.o.date||'—');
  }
  function sourceText(entry){
    if(entry.source==='shared-pos')return ' · Серверний чек · Тестовий режим';
    if(entry.source==='local')return entry.o.ch==='Каса Одеса'?' · Чек із цієї каси':'';
    return ' · Тестовий режим';
  }
  function summarize(entry){
    const {o,source,id}=entry;
    if(source==='shared-pos')return {number:o.number,channel:'pos',delivery:'Видача на касі',status:'—',pay:'',fulfil:'',method:o.paymentMethod==='cash'?'Готівка':'Картка на касі',amount:uah.format(o.totalMinor/100)};
    if(source==='card'){
      const pay=o.reviewRequired?'review':cardPay[o.state];
      return {number:id.slice(0,12),channel:'site',delivery:carriers[o.carrier],status:'—',pay,fulfil:'',method:'Картка онлайн',amount:uah.format(o.totalMinor/100)};
    }
    if(source==='pickup')return {number:o.number,channel:'site',delivery:carriers.pickup,status:orderStates[o.state],pay:'unpaid',fulfil:o.state,method:'—',amount:uah.format(o.totalMinor/100)};
    const channel=o.ch==='Каса Одеса'?'pos':o.ch==='Сайт'?'site':'';
    const pay=o.paySt==='Повернено'?'refunded':channel==='pos'&&o.paySt==='Оплачено в магазині'?'paid':'';
    const method=typeof o.pay==='string'&&!/liqpay/i.test(o.pay)?o.pay:'—';
    return {number:id||'—',channel,delivery:typeof o.delivery==='string'&&o.delivery==='Бутік Одеса'?'Видача на касі':'—',
      status:'—',pay,fulfil:'',method:method==='Картка (Термінал)'?'Картка на касі':'—',amount:typeof o.total==='number'&&Number.isFinite(o.total)?uah.format(o.total):'—'};
  }
  function keyOf(e){return e.source+':'+e.id;}
  function badge(label,key,plain=false){
    if(!key)return element('span','—');
    const el=element('span',label,'mo-badge mo-tone-'+(tone[key]||'neutral')+(plain?' mo-plain':''));
    return el;
  }
  function column(tr,label,cls){
    const td=element('td',undefined,cls);td.setAttribute('role','cell');
    if(label){const name=element('span',label,'mo-mob-label');name.setAttribute('aria-hidden','true');td.append(name);}
    tr.append(td);return td;
  }
  function row(entry,s,index){
    const tr=element('tr');tr.setAttribute('role','row');tr.dataset.source=entry.source;tr.dataset.orderId=entry.id;
    const number=column(tr,null,'mo-number'), open=element('button',s.number,'mo-order-open');
    open.type='button';open.dataset.orderOpen=String(index);open.setAttribute('aria-label','Деталі замовлення '+s.number);
    number.append(open,element('small',visibleDate(entry)));
    column(tr,colLabels[1],'mo-channel').append(element('strong',known(channels,s.channel)),element('small',s.delivery+sourceText(entry)));
    column(tr,colLabels[2],'mo-status').append(element('strong',s.status));
    column(tr,colLabels[3],'mo-pay').append(entry.source==='shared-pos'?element('span','Оплату записано вручну'):badge(known(payFilters,s.pay),s.pay),element('small',s.method));
    column(tr,colLabels[4],'mo-ful').append(badge(known(fulfilFilters,s.fulfil),s.fulfil,true));
    column(tr,colLabels[5],'mo-sum').append(element('strong',s.amount));
    return tr;
  }
  let shown=[],current=null,opener=null,accessDenied=false;
  const fold=v=>v.toLocaleLowerCase('uk-UA').trim().replace(/^№\s*/,'').replace(/[‐‑–—]/g,'-');
  function findCurrent(all,wanted){return all.find(e=>keyOf(e)===keyOf(wanted)&&e.o===wanted.o)??(wanted.unique===false?undefined:all.find(e=>keyOf(e)===keyOf(wanted)&&e.unique!==false));}
  function findRowButton(entry){const i=shown.findIndex(e=>e===entry||e.o===entry.o&&keyOf(e)===keyOf(entry));return i<0?null:list.querySelector('[data-order-open="'+i+'"]');}
  function drawEmpty(total,filtered){
    const pending=busy&&!pickupLoaded||cardBusy&&!cardLoaded||posBusy&&!posLoaded;
    const complete=pickupLoaded&&cardLoaded&&posLoaded&&next===null&&cardNext===null&&posNext===null;
    const amount=String(total);
    count.hidden=!total&&!complete;
    if(count.textContent!==amount)count.textContent=amount;
    count.setAttribute('aria-label','Показано замовлень: '+amount);
    const notice=pending?'Завантаження замовлень…':!pickupLoaded||!cardLoaded||!posLoaded?'Показано лише доступні джерела.':next!==null||cardNext!==null||posNext!==null?'Пошук і фільтри діють на завантажені замовлення.':'';
    if(scope.textContent!==notice)scope.textContent=notice;
    empty.hidden=!!total||!complete;
    if(!empty.hidden){
      empty.querySelector('h3').textContent=filtered?'Замовлень не знайдено':'Замовлень поки немає';
      empty.querySelector('p').textContent=filtered?'Змініть запит або скиньте фільтри.':'Нові замовлення з’являться у цьому списку.';
      reset.hidden=!filtered;
    }
  }
  function render(){
    if(accessDenied){shown=[];list.replaceChildren();count.hidden=empty.hidden=true;scope.textContent='';updateControls();return;}
    const all=entries(), oldFocus=document.activeElement, focusedEntry=list.contains(oldFocus)?shown[Number(oldFocus.dataset.orderOpen)]:null;
    const query=fold(search.value), chan=channelFilter.value, pay=paymentFilter.value, ful=fulfilFilter.value;
    const picked=[chan,pay,ful].filter(Boolean).length;
    filterCount.textContent=picked?' ('+picked+')':'';
    const matches=all.map(e=>[e,summarize(e)]).filter(([e,s])=>(!query||fold(s.number).includes(query)||e.source==='card'&&fold(e.id).includes(query))&&(!chan||chan===s.channel)&&(!pay||pay===s.pay)&&(!ful||ful===s.fulfil));
    shown=matches.map(([entry])=>entry);
    if(shown.length){
      const table=element('table',undefined,'mo-table');table.setAttribute('role','table');table.setAttribute('aria-label','Список замовлень');
      const head=element('thead'), cols=element('tr'), body=element('tbody');
      head.setAttribute('role','rowgroup');body.setAttribute('role','rowgroup');cols.setAttribute('role','row');head.append(cols);
      for(const name of colLabels){const th=element('th',name);th.scope='col';th.setAttribute('role','columnheader');cols.append(th);}
      matches.forEach(([entry,s],i)=>body.append(row(entry,s,i)));table.append(head,body);list.replaceChildren(table);
    }else list.replaceChildren();
    drawEmpty(shown.length,Boolean(query||picked));
    if(current){
      const replacement=findCurrent(all,current);
      if(!replacement)closeDetail();
      else if(replacement.o!==current.o||replacement.unique!==current.unique){
        const action=detail.contains(oldFocus)?oldFocus.dataset.action||oldFocus.dataset.localRefund:null;
        current=replacement;drawDetail(current);
        if(action)([...detail.querySelectorAll('button')].find(b=>(b.dataset.action||b.dataset.localRefund)===action&&!b.disabled)||close).focus({preventScroll:true});
      }else current=replacement;
    }
    if(focusedEntry&&!dialog.open)(findRowButton(findCurrent(all,focusedEntry)||focusedEntry)||search).focus({preventScroll:true});
    updateControls();
  }
  function fact(list,label,value){const item=element('div'),dd=element('dd');dd.append(value);item.append(element('dt',label),dd);list.append(item);}
  function detailLine(list,line){
    if(!line||typeof line.name!=='string')return;
    const item=element('li'), description=element('div');
    const units={piece:'шт.',kilogram:'кг','100g':'× 100 г'};
    const qty=Number.isFinite(line.quantity)?line.quantity+(Object.hasOwn(units,line.salesUnit)?' '+units[line.salesUnit]:''):'—';
    const priced=validLine(line), byUnit=priced?uah.format(line.unitPriceMinor/100):'—';
    description.append(element('strong',line.name),element('small',qty+' × '+byUnit));
    item.append(description,element('b',priced?uah.format((line.quantity*line.unitPriceMinor)/100):'—'));
    list.append(item);
  }
  function drawDetail(entry){
    const {o,source,id,unique}=entry, s=summarize(entry);
    const fragment=document.createDocumentFragment(), total=element('div',undefined,'mo-detail-total'), facts=element('dl',undefined,'mo-facts');
    detailTitle.textContent=s.number;
    total.append(element('span','Сума замовлення'),element('strong',s.amount));
    fragment.append(element('p',visibleDate(entry)+sourceText(entry),'mo-detail-date'),total,element('h3','Деталі'));
    if(source==='pickup'){
      fact(facts,'Покупець',o.recipient.name);fact(facts,'Телефон',o.recipient.phone);
    }
    if(source==='local'&&typeof o.cust==='string'&&o.cust)fact(facts,'Покупець',o.cust);
    if(source==='card'||source==='shared-pos')fact(facts,'№ замовлення',id);
    fact(facts,'Стан замовлення',s.status);fact(facts,'Канал',known(channels,s.channel));
    fact(facts,'Отримання',source==='local'&&typeof o.delivery==='string'&&o.delivery||s.delivery);
    fact(facts,'Спосіб оплати',source==='local'&&typeof o.pay==='string'&&!/liqpay/i.test(o.pay)&&o.pay||s.method);
    fact(facts,'Статус оплати',source==='shared-pos'?'Оплату записано вручну':badge(known(payFilters,s.pay),s.pay));fact(facts,'Виконання',badge(known(fulfilFilters,s.fulfil),s.fulfil,true));
    if(source==='card')fact(facts,'Оплата карткою',o.reviewRequired?'Статус оплати: Перевірити':cardLabels[o.state]);
    if(source==='pickup'&&Number.isSafeInteger(o.discountMinor)&&o.discountMinor>0)fact(facts,'Знижка',uah.format(o.discountMinor/100));
    fragment.append(facts);
    if(source==='local'){
      if(typeof o.summary==='string'&&o.summary)fragment.append(element('h3','Товари'),element('p',o.summary,'crm-meta'));
    }else{
      const lines=element('ul',undefined,'mo-lines');
      for(const line of o.lines)detailLine(lines,line);
      if(lines.childElementCount)fragment.append(element('h3','Товари'),lines);
    }
    if(source==='pickup'&&o.events.length){
      const li=element('ol',undefined,'mo-events');
      for(const e of o.events){const label=e&&(e.type==='created'?stateLabel.new:known(stateLabel,e.type));if(label&&label!=='—')li.append(element('li',label+' · '+timestamp(e.at)));}
      if(li.childElementCount)fragment.append(element('h3','Події'),li);
    }
    const bar=element('div',undefined,'crm-actions');
    if(source==='pickup')for(const action of actions[o.state]){
      const b=element('button',actionLabel[action]);b.type='button';b.dataset.action=action;b.dataset.id=o.id;b.disabled=busy;bar.append(b);
    }
    if(source==='local'&&id&&unique&&adminUi.role==='owner'&&Array.isArray(o.items)&&o.items.every(Boolean)&&canRestoreOrder(o)){
      const b=element('button','Refund');b.type='button';b.dataset.localRefund=id;bar.append(b);
    }
    if(bar.childElementCount)fragment.append(bar);
    detail.replaceChildren(fragment);
  }
  function finishDetail(restore){
    const entry=opener&&(findCurrent(shown,opener)||opener);
    current=opener=null;detailTitle.textContent='';detail.replaceChildren();detailStatus.textContent='';
    if(restore&&entry&&!pane.classList.contains('hidden')&&!accessDenied)(findRowButton(entry)||search).focus({preventScroll:true});
  }
  function closeDetail(restore=true){
    if(dialog.open)dialog.close();
    finishDetail(restore);
  }
  function openDetail(entry){
    if(!entry||accessDenied||dialog.open)return;
    current=opener=entry;detailStatus.textContent='';drawDetail(entry);
    dialog.scrollTop=0;dialog.showModal();close.focus({preventScroll:true});
  }
  close.addEventListener('click',()=>closeDetail());
  dialog.addEventListener('cancel',e=>{e.preventDefault();closeDetail();});
  dialog.addEventListener('click',e=>{
    const rect=dialog.getBoundingClientRect();
    if(e.target===dialog&&(e.clientX<rect.left||e.clientX>=rect.right||e.clientY<rect.top||e.clientY>=rect.bottom))closeDetail();
  });
  dialog.addEventListener('close',()=>{
    // Fallback for closing outside this module; never touch a newly opened drawer.
    if(!dialog.open&&opener)finishDetail(true);
  });
  list.addEventListener('click',e=>{
    const b=e.target.closest('[data-order-open]');if(b&&list.contains(b))openDetail(shown[Number(b.dataset.orderOpen)]);
  });
  filtersForm.addEventListener('submit',e=>e.preventDefault());search.addEventListener('input',render);
  [channelFilter,paymentFilter,fulfilFilter].forEach(el=>el.addEventListener('change',render));
  reset.addEventListener('click',()=>{filtersForm.reset();render();search.focus({preventScroll:true});});
  filterToggle.addEventListener('click',()=>{
    const open=filterToggle.getAttribute('aria-expanded')==='false';filterToggle.setAttribute('aria-expanded',String(open));filterSet.classList.toggle('mo-show',open);
  });
  async function api(action,{before,body}={}){
    const url=new URL('/api/medar-cod',location.origin);url.searchParams.set('action',action);
    if(before!=null)url.searchParams.set('before',String(before));
    const response=await fetch(url,{credentials:'same-origin',mode:'same-origin',redirect:'error',cache:'no-store',signal:AbortSignal.timeout(12000),
      ...(body?{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}:{})});
    if(!response.ok){const err=Error('request failed');err.status=response.status;throw err;}
    return response.json();
  }
  function clear(){rows.clear();next=null;render();}
  // Denied sessions and page navigation invalidate all outstanding reads, including
  // the other source. Neither source writes into local POS/order accounting.
  function resetRemote(){
    epoch++;pickupLoaded=!pickupOn;cardLoaded=false;posRows.clear();posBusy=false;posLoaded=!posOn;posNext=null;if(posFeedback)posFeedback.textContent='';feedback.textContent='';if(cardFeedback)cardFeedback.textContent='';rows.clear();cards.clear();next=null;cardNext=null;cardBusy=false;lock(false);render();
  }
  const signalDenied=()=>window.dispatchEvent(new Event('medar:staff-access-denied'));
  window.addEventListener('medar:staff-access-denied',()=>{accessDenied=true;closeDetail(false);resetRemote();});
  function denied(e){return e.status===401||e.status===403;}
  function safePos(r){
    const i=(n,a,b)=>Number.isSafeInteger(n)&&n>=a&&n<=b;
    return r&&typeof r.id==='string'&&/^[0-9a-f]{8}(?:-[a-f0-9]{4}){3}-[0-9a-f]{12}$/i.test(r.id)
      &&i(r.sequence,1,999999999999999)&&r.number==='POS-'+r.sequence&&Number.isFinite(timeKey(r.createdAt))
      &&r.mode==='sandbox'&&r.paymentState==='manual_record'&&['card','cash'].includes(r.paymentMethod)
      &&i(r.totalMinor,1,1000000)&&Array.isArray(r.lines)&&r.lines.length>0&&r.lines.length<=20&&r.lines.every(l=>validLine(l)&&
          /^(?:nuts-mix|prom-[0-9]{1,24})$/.test(l.productId)&&l.variantIndex===0&&i(l.revision,1,2147483647)&&
          i(l.quantity,1,99)&&['piece','kilogram','100g'].includes(l.salesUnit)&&l.unitPriceMinor>0)
      &&new Set(r.lines.map(l=>l.productId)).size===r.lines.length&&r.lines.reduce((a,l)=>a+l.unitPriceMinor*l.quantity,0)===r.totalMinor;
  }
  async function loadPos(append=false){
    if(!posOn||accessDenied||posBusy||append&&posNext===null)return;
    const gen=epoch,before=append?posNext:null;
    posBusy=true;posLoaded=false;posFeedback.textContent='';refreshScope();updateControls();
    try{
      const data=await api('pos-orders',{before});if(gen!==epoch)return;
      if(!Array.isArray(data.receipts)||data.receipts.length>50||!data.receipts.every(safePos)||
        !data.receipts.every((r,i)=>r.sequence<(i?data.receipts[i-1].sequence:(before??Infinity)))||
        new Set(data.receipts.map(x=>x.id)).size!==data.receipts.length||
        !(data.nextBefore===null||data.nextBefore===data.receipts.at(-1)?.sequence))throw Error('invalid POS page');
      const nextRows=append?new Map(posRows):new Map();for(const r of data.receipts){if(nextRows.has(r.id))throw Error('overlapping POS page');nextRows.set(r.id,r);}
      posRows.clear();for(const [id,r] of nextRows)posRows.set(id,r);posLoaded=true;posNext=data.nextBefore;render();
    }catch(e){
      if(gen!==epoch)return;
      if(e.status===401){signalDenied();return;}
      if(!append||e.status===403){posRows.clear();posNext=null;}render();
      posFeedback.textContent=channels.pos+': '+'Не вдалося завантажити замовлення.';
    }finally{if(gen===epoch){posBusy=false;updateControls();refreshScope();}}
  }
  async function loadCards(append=false){
    if(accessDenied || cardBusy || (append&&cardNext===null))return;
    const gen=epoch,before=append?cardNext:null;
    cardBusy=true;cardLoaded=false;updateControls();cardFeedback.textContent='';refreshScope();
    try{
      const data=await api('card-orders',{before});if(gen!==epoch)return;
      if(!Array.isArray(data.orders)||!data.orders.every(safeCard)||
        !(data.nextBefore===null||(cardId(data.nextBefore)&&data.nextBefore!==before)))throw Error('invalid card orders');
      if(!append)cards.clear();for(const o of data.orders)cards.set(o.id,o);
      cardNext=data.nextBefore;cardLoaded=true;render();
    }catch(err){
      if(gen!==epoch)return;
      if(denied(err))signalDenied();else if(!append){cards.clear();cardNext=null;render();}
      cardFeedback.textContent='Оплата карткою: Не вдалося завантажити замовлення.';
    }finally{if(gen===epoch){cardBusy=false;updateControls();refreshScope();}}
  }
  async function load(append=false){
    if(!pickupOn || accessDenied || busy || (append && next===null))return;
    const gen=epoch,before=append?next:null;pickupLoaded=false;lock(true);feedback.textContent='';refreshScope();
    try{
      const data=await api('orders',{before});if(gen!==epoch)return;
      if(!Array.isArray(data.orders) || !data.orders.every(safeOrder) ||
        !(data.nextBefore===null || (Number.isSafeInteger(data.nextBefore) && data.nextBefore>0 && (before===null||data.nextBefore<before))))throw Error('invalid orders');
      if(!append)rows.clear();for(const o of data.orders)rows.set(o.id,o);
      next=data.nextBefore;pickupLoaded=true;render();
    }catch(err){
      if(gen!==epoch)return;
      if(denied(err))signalDenied();else if(!append)clear();
      feedback.textContent='Не вдалося завантажити замовлення.';
    }finally{if(gen===epoch){lock(false);refreshScope();}}
  }
  async function transition(btn){
    const o=rows.get(btn.dataset.id),action=btn.dataset.action;
    if(accessDenied || busy || current?.source!=='pickup' || current.id!==o?.id || !o || !actions[o.state].includes(action))return;
    if(action!=='ready' && !window.confirm(actionLabel[action]+' · № '+o.number+'?'))return;
    const gen=epoch;lock(true);detailStatus.textContent='…';close.focus({preventScroll:true});let stale=false;
    try{
      const data=await api('order-transition',{body:{id:o.id,revision:o.revision,action}});
      if(gen!==epoch)return;
      if(!safeOrder(data.order)||data.order.id!==o.id)throw Error('invalid order');
      rows.set(o.id,data.order);render();window.dispatchEvent(new Event('medar:orders-changed'));
      const message='№ '+o.number+' · '+stateLabel[data.order.state];(dialog.open&&current?.id===o.id?detailStatus:feedback).textContent=message;
    }catch(err){
      if(gen!==epoch)return;stale=err.status===409;if(denied(err))signalDenied();
      (dialog.open&&current?.id===o.id?detailStatus:feedback).textContent='Не вдалося зберегти замовлення. Спробуйте ще раз.';
    }finally{if(gen===epoch)lock(false);}
    if(stale){await load();}
  }
  function loadBoth(append=false){void load(append);void loadCards(append);void loadPos(append);}
  window.addEventListener('medar:pos-created',()=>{if(!pane.classList.contains('hidden'))void loadPos();});
  refresh.addEventListener('click',()=>loadBoth());more.addEventListener('click',()=>loadBoth(true));
  detail.addEventListener('click',e=>{
    const b=e.target.closest('button');if(accessDenied||!b||!detail.contains(b)||!current||!dialog.open)return;
    if(current.source==='pickup'&&b.dataset.action&&current.id===b.dataset.id){void transition(b);return;}
    if(current.source!=='local'||adminUi.role!=='owner'||!b.dataset.localRefund||current.id!==b.dataset.localRefund)return;
    // Resolve against the current source array, not the displayed row index.
    const matches=store.orders.filter(o=>o&&localId(o)===b.dataset.localRefund);
    if(matches.length===1&&Array.isArray(matches[0].items)&&matches[0].items.every(Boolean)&&canRestoreOrder(matches[0])){
      close.focus({preventScroll:true});refundOrd(store.orders.indexOf(matches[0]));
      // A local refund mutates the same object; refresh the details explicitly.
      if(current?.source==='local'&&dialog.open)drawDetail(current);
    }
  });
  window.addEventListener('medar:local-orders-render',()=>{if(!pane.classList.contains('hidden'))render();});
  function onTab(){const visible=!pane.classList.contains('hidden');if(visible&&!started){started=true;if(!accessDenied){loadBoth();render();}}if(!visible){started=false;closeDetail(false);}}
  new MutationObserver(onTab).observe(pane,{attributes:true,attributeFilter:['class']});onTab();
  window.addEventListener('pagehide',()=>{closeDetail(false);resetRemote();list.replaceChildren();feedback.textContent='';if(cardFeedback)cardFeedback.textContent='';started=false;});
  window.addEventListener('pageshow',onTab);
})();
