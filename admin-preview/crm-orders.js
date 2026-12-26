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

  const quick=get('order-quick'),surface=get('orders-surface'), ledger=document.getElementById('admin-log-body')?.parentElement;
  const stockTab=get('stock-tab'), listTab=get('list-tab'), listMode=get('list-mode'), boardMode=get('board-mode');
  let quickGroup='all', board=false;
  function switchSection(stock){
    if(stock&&!ledger)return;
    if(stock)closeDetail(false);
    surface.hidden=stock; refresh.hidden=stock; listMode.parentElement.hidden=stock;
    listTab.setAttribute('aria-pressed',String(!stock));stockTab.setAttribute('aria-pressed',String(stock));
    if(ledger)ledger.hidden=!stock;
  }
  stockTab.hidden=!ledger; if(ledger)ledger.hidden=true;
  listTab.addEventListener('click',()=>switchSection(false));stockTab.addEventListener('click',()=>switchSection(true));
  function switchMode(value){closeDetail(false);board=value;listMode.setAttribute('aria-pressed',String(!value));boardMode.setAttribute('aria-pressed',String(value));render();}
  listMode.addEventListener('click',()=>switchMode(false));boardMode.addEventListener('click',()=>switchMode(true));
  function setQuick(key){quickGroup=key;for(const b of quick.querySelectorAll('button'))b.setAttribute('aria-pressed',String(b.dataset.group===key));}
  quick.addEventListener('click',e=>{const b=e.target.closest('button[data-group]');if(!b||!quick.contains(b))return;setQuick(b.dataset.group);render();});
  const cardLabels={creating:'Провайдер ще не підтвердив оплату.',pending:'Провайдер ще не підтвердив оплату.',
    paid:'Провайдер підтвердив оплату.',failed:'Оплата не пройшла.',expired:'Термін дії рахунку минув.',reversed:'Оплату скасовано.'};
  const carriers={pickup:'Самовивіз',novaposhta:'Нова пошта',ukrposhta:'Укрпошта'};
  const deliveryChoices={
    type:{branch:'До відділення',postomat:'До поштомату',courier:'Кур’єром за адресою'},
    tariff:{express:'Укрпошта Експрес',standard:'Укрпошта Стандарт'}
  };
  function deliveryChoice(key,value){
    const choices=deliveryChoices[key];
    return typeof value==='string'&&Object.hasOwn(choices,value)?choices[value]:undefined;
  }
  const cardId=v=>typeof v==='string' && /^[0-9a-f]{32}$/.test(v);
  const rows=new Map(), stateLabel={new:'Нове',ready:'Готово до видачі',issued:'Видано',cancelled:'Скасовано'};
  const actionLabel={ready:'Готово до видачі',issue:'Видати',cancel:'Скасувати'};
  function workflowLabel(order,labels,key){
    if(['novaposhta','ukrposhta'].includes(order.carrier)){
      const postal={ready:'Готово до відправлення',issue:'Позначити як відправлене',issued:'Відправлено'};
      if(postal[key])return postal[key];
    }
    return labels[key];
  }
  const actions={new:['ready','cancel'],ready:['issue','cancel'],issued:[],cancelled:[]};
  const date=new Intl.DateTimeFormat('uk-UA',{timeZone:'Europe/Kyiv',dateStyle:'short',timeStyle:'short'});
  const uah=new Intl.NumberFormat('uk-UA',{style:'currency',currency:'UAH',currencyDisplay:'narrowSymbol',minimumFractionDigits:0});
  let busy=false,started=false,next=null,cardBusy=false,cardNext=null,epoch=0,pickupLoaded=!pickupOn,cardLoaded=!pickupOn;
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
    refresh.disabled=accessDenied||((busy||!pickupOn)&&(cardBusy||!pickupOn)&&(posBusy||!posOn));more.hidden=accessDenied||(next===null&&cardNext===null&&posNext===null);moreWrap.hidden=more.hidden;
    more.disabled=(busy||next===null)&&(cardBusy||cardNext===null)&&(posBusy||posNext===null);
  }
  function lock(on){busy=on;updateControls();
    for(const b of detail.querySelectorAll('[data-action]'))b.disabled=on;}
  function refreshScope(){
    if(!accessDenied)drawEmpty(shown.length,Boolean(search.value.trim()||channelFilter.value||paymentFilter.value||fulfilFilter.value||quickGroup!=='all'));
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
  const tone={paid:'green',unpaid:'amber',pending:'amber',failed:'red',expired:'neutral',reversed:'neutral',refunded:'neutral',review:'amber',ready:'green',issued:'blue',new:'neutral',cancelled:'neutral'};
  function optionList(select,all,values){
    select.add(new Option(all,''));
    for(const [key,label] of Object.entries(values))select.add(new Option(label,key));
  }
  optionList(channelFilter,'Усі канали',channels);optionList(paymentFilter,'Будь-яка оплата',payFilters);optionList(fulfilFilter,'Усі етапи',fulfilFilters);
  function visibleDate(entry){
    return Number.isFinite(entry.ms)?timestamp(entry.o.createdAt):(entry.source==='local'&&typeof entry.o.date==='string'&&entry.o.date||'—');
  }
  function sourceText(entry){
    if(entry.source==='shared-pos')return ' · Серверний чек';
    if(entry.source==='local')return entry.o.ch==='Каса Одеса'?' · Чек із цієї каси':'';
    return '';
  }
  const orderLabel=entry=>MedarOrderLabels.display(entry.o,entry.source);
  function summarize(entry){
    const {o,source}=entry,number=orderLabel(entry);
    if(source==='shared-pos')return {number,channel:'pos',delivery:'Видача на касі',status:'—',pay:'',fulfil:'',method:o.paymentMethod==='cash'?'Готівка':'Картка на касі',amount:uah.format(o.totalMinor/100)};
    if(source==='card'){
      const pay=o.reviewRequired?'review':cardPay[o.state];
      return {number,channel:'site',delivery:carriers[o.carrier],status:'—',pay,fulfil:'',method:'Картка онлайн',amount:uah.format(o.totalMinor/100)};
    }
    if(source==='pickup')return {number,channel:'site',delivery:carriers[o.carrier||'pickup'],status:orderStates[o.state],pay:'unpaid',fulfil:o.state,method:'При отриманні',amount:uah.format(o.totalMinor/100)};
    const channel=o.ch==='Каса Одеса'?'pos':o.ch==='Сайт'?'site':'';
    const pay=o.paySt==='Повернено'?'refunded':channel==='pos'&&o.paySt==='Оплачено в магазині'?'paid':'';
    const method=typeof o.pay==='string'&&!/liqpay/i.test(o.pay)?o.pay:'—';
    return {number,channel,delivery:typeof o.delivery==='string'&&o.delivery==='Бутік Одеса'?'Видача на касі':'—',
      status:'—',pay,fulfil:'',method:method==='Картка (Термінал)'?'Картка на касі':'—',amount:typeof o.total==='number'&&Number.isFinite(o.total)?uah.format(o.total):'—'};
  }
  function keyOf(e){return e.source+':'+e.id;}
  function badge(label,key,plain=false){
    if(!key)return element('span','—');
    const el=element('span',label,'mo-badge mo-tone-'+(tone[key]||'neutral')+(plain?' mo-plain':''));
    return el;
  }
  function groupOf(s){return {cancelled:s.fulfil==='cancelled',issued:s.fulfil==='issued',paid:s.pay==='paid',waiting:s.fulfil!=='cancelled'&&s.fulfil!=='issued'&&['pending','unpaid'].includes(s.pay)};}
  function row(entry,s,index){
    const card=element('article',undefined,'mo-order-card');card.dataset.source=entry.source;card.dataset.orderId=entry.id;
    const open=element('button',undefined,'mo-order-open');
    open.type='button';open.dataset.orderOpen=String(index);open.setAttribute('aria-label','Деталі замовлення '+s.number);open.setAttribute('aria-expanded','false');
    const statuses=element('span',undefined,'mo-row-status');
    if(entry.source==='shared-pos')statuses.append(element('span','Оплату записано вручну','mo-badge'));
    else if(s.pay)statuses.append(badge(known(payFilters,s.pay),s.pay));
    if(s.fulfil)statuses.append(badge(workflowLabel(entry.o,fulfilFilters,s.fulfil),s.fulfil));
    const buyer=entry.source==='pickup'?entry.o.recipient?.name:entry.source==='local'?entry.o.cust:null;
    const channel=[known(channels,s.channel),s.delivery].filter(v=>v&&v!=='—').join(' · ')+sourceText(entry);
    const arrow=element('span',undefined,'mo-arrow');arrow.setAttribute('aria-hidden','true');
    const number=element('strong',s.number,'mo-row-id');
    number.title=s.number;
    open.append(arrow,number,element('span',buyer||'—','mo-row-buyer'),element('span',visibleDate(entry),'mo-row-date'),
      element('span',channel||'—','mo-row-channel'),statuses,element('b',s.amount,'mo-card-price'));
    card.append(open);return card;
  }
  let shown=[],current=null,opener=null,accessDenied=false;
  const fold=v=>v.toLocaleLowerCase('uk-UA').trim().replace(/^[№#]\s*/,'').replace(/[‐‑–—]/g,'-');
  function matchesPhone(value,query){
    if(typeof value!=='string'||!/^\+?[\d\s().-]+$/.test(query))return false;
    const digits=raw=>raw.replace(/\D/g,''), q=digits(query), phone=digits(value);
    return q.length>0&&phone.length>0&&(phone.includes(q)||(phone.length===10&&phone[0]==='0'&&('38'+phone).includes(q)));
  }
  function matchesOrderLabel(entry,number,query){
    if(number!==MedarOrderLabels.unavailable&&fold(number).includes(query))return true;
    // Keep lookups of former card aliases working; never render these search keys.
    return entry.source==='card'&&/^(?:[a-f0-9]{12}|[a-f0-9]{32})$/.test(query)&&entry.id.startsWith(query);
  }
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
  function renderMovements(){
    if(!ledger)return;
    let list=ledger.querySelector('[data-order-movements]');
    if(!list){list=element('div');list.dataset.orderMovements='';ledger.append(list);}
    const changes=[];
    for(const order of rows.values()){
      if(!order.stockDebited)continue;
      for(const event of order.events.filter(e=>e.type==='created'||e.type==='cancelled')){
        for(const line of order.lines){
          const delta=event.type==='created'?'−':'+';
          changes.push({at:event.at,text:order.number+' · '+line.name+' · '+delta+line.quantity+' '+({piece:'шт.',kilogram:'кг','100g':'× 100 г'})[line.salesUnit]});
        }
      }
    }
    list.replaceChildren(...changes.sort((a,b)=>Date.parse(b.at)-Date.parse(a.at)).map(x=>element('p',timestamp(x.at)+' · '+x.text,'crm-meta')));
  }
  function render(){
    renderMovements();
    if(accessDenied||!started||pane.classList.contains('hidden')){shown=[];list.replaceChildren();count.hidden=empty.hidden=true;count.textContent='';count.removeAttribute('aria-label');scope.textContent='';updateControls();return;}
    const all=entries(), oldFocus=document.activeElement, focusedEntry=list.contains(oldFocus)?shown[Number(oldFocus.dataset.orderOpen)]:null;
    const hadDetailFocus=dialog.contains(oldFocus)&&!dialog.hidden;
    const focusAction=hadDetailFocus?oldFocus.closest('button')?.dataset.action||oldFocus.closest('button')?.dataset.localRefund:null;
    const query=fold(search.value), chan=channelFilter.value, pay=paymentFilter.value, ful=fulfilFilter.value;
    const picked=[pay,ful].filter(Boolean).length;
    filterCount.textContent=picked?' ('+picked+')':'';
    const matches=all.map(e=>[e,summarize(e)]).filter(([e,s])=>(!query||matchesOrderLabel(e,s.number,query)||[e.source==='pickup'?e.o.recipient?.name:e.source==='local'?e.o.cust:''].some(v=>typeof v==='string'&&fold(v).includes(query))||e.source==='pickup'&&matchesPhone(e.o.recipient?.phone,query))&&(!chan||chan===s.channel)&&(!pay||pay===s.pay)&&(!ful||ful===s.fulfil)&&(quickGroup==='all'||groupOf(s)[quickGroup]));
    shown=matches.map(([entry])=>entry);
    if(shown.length){
      const layout=element('div',undefined,board?'mo-status-board':'mo-card-list');
      if(board){
        const lanes=[
          {key:'new',label:'Нові',dot:'amber'},
          {key:'waiting',label:'Чекають оплати',dot:'gold'},
          {key:'paid',label:'Оплачено / В роботі',dot:'emerald'},
          {key:'ready',label:'Готові до видачі',dot:'blue'},
          {key:'shipping',label:'Готові до відправлення',dot:'blue'},
          {key:'done',label:'Виконано / Каса',dot:'green'},
          {key:'cancelled',label:'Скасовано',dot:'slate'}
        ];
        const buckets=new Map(lanes.map(l=>[l.key,[]]));
        matches.forEach(([entry,summary],i)=>{
          let key='new';
          if(summary.fulfil==='cancelled'||summary.pay==='failed'||summary.pay==='expired'||summary.pay==='reversed'||summary.pay==='cancelled')key='cancelled';
          else if(summary.fulfil==='issued'||entry.source==='shared-pos')key='done';
          else if(summary.fulfil==='ready')key=entry.o.carrier && entry.o.carrier!=='pickup'?'shipping':'ready';
          else if(summary.pay==='paid')key='paid';
          else if(summary.pay==='unpaid'||summary.pay==='pending')key='waiting';
          else if(summary.fulfil==='new')key='new';
          buckets.get(key).push([entry,summary,i]);
        });
        for(const lane of lanes){
          const items=buckets.get(lane.key);
          const col=element('section',undefined,'mo-lane mo-lane--'+lane.dot);
          const head=element('div',undefined,'mo-lane-head');
          const title=element('h3',undefined);
          title.append(element('span',undefined,'mo-lane-dot mo-lane-dot--'+lane.dot),document.createTextNode(lane.label));
          head.append(title,element('span',String(items.length),'mo-lane-count'));
          col.append(head);
          if(items.length){
            for(const [entry,summary,i] of items)col.append(row(entry,summary,i));
          }else{
            col.append(element('p','Немає замовлень','mo-lane-empty'));
          }
          layout.append(col);
        }
      }else{
        const header=element('div',undefined,'mo-row-header');
        header.setAttribute('aria-hidden','true');
        for(const label of ['','Замовлення','Покупець','Дата','Канал · отримання','Статуси','Сума'])header.append(element('span',label));
        layout.append(header);
        matches.forEach(([entry,summary],i)=>layout.append(row(entry,summary,i)));
      }
      list.replaceChildren(layout);
    }else list.replaceChildren();
    drawEmpty(shown.length,Boolean(query||picked||quickGroup!=='all'));
    if(current){
      const replacement=findCurrent(shown,current);
      if(!replacement)closeDetail();
      else if(replacement.o!==current.o||replacement.unique!==current.unique){
        const action=detail.contains(oldFocus)?oldFocus.dataset.action||oldFocus.dataset.localRefund:null;
        current=replacement;drawDetail(current);

      }else current=replacement;
      if(current){
        mountDetail(current);
        if(hadDetailFocus){
          const target=focusAction?[...detail.querySelectorAll('button')].find(b=>(b.dataset.action||b.dataset.localRefund)===focusAction&&!b.disabled):null;
          (target||(oldFocus.isConnected?oldFocus:close)).focus({preventScroll:true});
        }
      }
    }
    if(focusedEntry&&dialog.hidden)(findRowButton(findCurrent(all,focusedEntry)||focusedEntry)||search).focus({preventScroll:true});
    updateControls();
  }
  function fact(list,label,value){if(value==null||value===''||value==='—')return;const item=element('div'),dd=element('dd');dd.append(value);item.append(element('dt',label),dd);list.append(item);}
  function detailLine(list,line){
    if(!line||typeof line.name!=='string')return;
    const item=element('li'), description=element('div');
    const units={piece:'шт.',kilogram:'кг','100g':'× 100 г'};
    const qty=Number.isFinite(line.quantity)?line.quantity+(Object.hasOwn(units,line.salesUnit)?' '+units[line.salesUnit]:''):'—';
    const priced=validLine(line), byUnit=priced?uah.format(line.unitPriceMinor/100):'—';
    description.append(element('strong',line.name+' × '+qty));
    if(priced&&line.quantity>1)description.append(element('small',qty+' × '+byUnit));
    item.append(description,element('b',priced?uah.format((line.quantity*line.unitPriceMinor)/100):'—'));
    list.append(item);
  }
  function drawDetail(entry){
    const {o,source,id,unique}=entry, s=summarize(entry);
    const fragment=document.createDocumentFragment(), facts=element('dl',undefined,'mo-facts');
    detailTitle.textContent=s.number;
    const left=element('section',undefined,'mo-detail-items'),right=element('section',undefined,'mo-detail-delivery');left.append(element('h3','Товари в замовленні'));right.append(element('h3','Доставка та документи'));fragment.append(left,right);
    if(source==='pickup'){
      fact(facts,'Покупець',o.recipient.name);fact(facts,'Телефон покупця',o.recipient.phone);
      if(o.delivery?.receiverName){fact(facts,'Отримувач',o.delivery.receiverName);fact(facts,'Телефон отримувача',o.delivery.receiverPhone);}
      for(const [key,label] of [['pickupSlot','Час самовивозу'],['city','Місто'],['point','Адреса / відділення'],['building','Будинок'],['postcode','Поштовий індекс']])if(o.delivery?.[key])fact(facts,label,o.delivery[key]);
      fact(facts,'Спосіб доставки',deliveryChoice('type',o.delivery?.type));
      fact(facts,'Варіант доставки Укрпоштою',deliveryChoice('tariff',o.delivery?.tariff));
    }
    if(source==='local'&&typeof o.cust==='string'&&o.cust)fact(facts,'Покупець',o.cust);
    const payment=element('section',undefined,'mo-detail-payment'),paymentFacts=element('dl',undefined,'mo-facts');
    payment.append(element('h3',s.number),paymentFacts);
    fragment.append(payment);
    if(!s.fulfil)fact(paymentFacts,'Стан замовлення',s.status);
    fact(facts,'Отримання',source==='local'&&typeof o.delivery==='string'&&o.delivery||s.delivery);
    fact(paymentFacts,'Спосіб оплати',source==='local'&&typeof o.pay==='string'&&!/liqpay/i.test(o.pay)&&o.pay||s.method);
    if(source==='shared-pos')fact(paymentFacts,'Статус оплати','Оплату записано вручну');
    else if(s.pay)fact(paymentFacts,'Статус оплати',badge(known(payFilters,s.pay),s.pay));
    if(s.fulfil)fact(paymentFacts,'Виконання',badge(workflowLabel(entry.o,fulfilFilters,s.fulfil),s.fulfil,true));
    if(source==='card'&&s.pay==='pending')fact(paymentFacts,'Оплата карткою',cardLabels[o.state]);
    if(source==='pickup'&&Number.isSafeInteger(o.discountMinor)&&o.discountMinor>0)fact(paymentFacts,'Знижка',uah.format(o.discountMinor/100));
    right.append(facts);
    if(source==='local'){
      if(typeof o.summary==='string'&&o.summary)left.append(element('p',o.summary,'crm-meta'));else left.append(element('p','—','crm-meta'));
    }else{
      const lines=element('ul',undefined,'mo-lines');
      for(const line of o.lines)detailLine(lines,line);
      if(lines.childElementCount)left.append(lines);else left.append(element('p','—','crm-meta'));
    }
    const total=element('div',undefined,'mo-detail-total');
    total.append(element('span','Разом'),element('b',s.amount));
    left.append(total);
    if(source==='pickup'&&o.events.length){
      const li=element('ol',undefined,'mo-events');
      for(const e of o.events){const label=e&&(e.type==='created'?stateLabel.new:workflowLabel(o,stateLabel,e.type));if(label&&label!=='—')li.append(element('li',label+' · '+timestamp(e.at)));}
      if(li.childElementCount)payment.append(element('h3','Події'),li);
    }
    const bar=element('div',undefined,'crm-actions');
    if(source==='pickup')for(const action of actions[o.state]){
      const b=element('button',workflowLabel(o,actionLabel,action));b.type='button';b.dataset.action=action;b.dataset.id=o.id;b.disabled=busy;bar.append(b);
    }
    if(source==='local'&&id&&unique&&adminUi.role==='owner'&&Array.isArray(o.items)&&o.items.every(Boolean)&&canRestoreOrder(o)){
      const b=element('button','Refund');b.type='button';b.dataset.localRefund=id;bar.append(b);
    }
    if(bar.childElementCount)payment.append(bar);
    detail.replaceChildren(fragment);
  }
  function mountDetail(entry){
    const b=findRowButton(entry);if(!b)return;
    b.setAttribute('aria-expanded','true');b.setAttribute('aria-controls',dialog.id);
    b.parentElement.append(dialog);dialog.hidden=false;
  }
  function closeDetail(restore=true){
    const b=opener&&findRowButton(opener);
    if(b){b.setAttribute('aria-expanded','false');b.removeAttribute('aria-controls');}
    current=opener=null;dialog.hidden=true;root.append(dialog);detailTitle.textContent='';detail.replaceChildren();detailStatus.textContent='';
    if(restore&&!pane.classList.contains('hidden')&&!accessDenied)(b||search).focus({preventScroll:true});
  }
  function openDetail(entry){
    if(!entry||accessDenied)return;
    if(current&&findRowButton(current)===findRowButton(entry)){closeDetail();return;}
    if(current)closeDetail(false);
    current=opener=entry;detailStatus.textContent='';drawDetail(entry);mountDetail(entry);
  }
  close.addEventListener('click',()=>closeDetail());
  dialog.addEventListener('keydown',e=>{if(e.key==='Escape'){e.preventDefault();closeDetail();}});
  list.addEventListener('click',e=>{
    const b=e.target.closest('[data-order-open]');if(b&&list.contains(b))openDetail(shown[Number(b.dataset.orderOpen)]);
  });
  filtersForm.addEventListener('submit',e=>e.preventDefault());search.addEventListener('input',render);
  [channelFilter,paymentFilter,fulfilFilter].forEach(el=>el.addEventListener('change',render));
  reset.addEventListener('click',()=>{filtersForm.reset();setQuick('all');render();search.focus({preventScroll:true});});
  filterToggle.addEventListener('click',()=>{
    const open=filterToggle.getAttribute('aria-expanded')==='false';filterToggle.setAttribute('aria-expanded',String(open));filterSet.hidden=!open;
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
    epoch++;pickupLoaded=!pickupOn;cardLoaded=!pickupOn;posRows.clear();posBusy=false;posLoaded=!posOn;posNext=null;if(posFeedback)posFeedback.textContent='';feedback.textContent='';if(cardFeedback)cardFeedback.textContent='';rows.clear();cards.clear();next=null;cardNext=null;cardBusy=false;lock(false);render();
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
    if(!pickupOn || accessDenied || cardBusy || (append&&cardNext===null))return;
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
  function confirmTransition(action, label,o){
    return new Promise(resolve=>{
      const existing=document.getElementById('mo-confirm-dialog');
      if(existing)existing.remove();
      const isCancel=action==='cancel';
      const dlg=document.createElement('dialog');
      dlg.id='mo-confirm-dialog';
      dlg.className='mo-confirm-dialog';
      dlg.setAttribute('aria-labelledby','mo-confirm-title');
      dlg.dataset.tone=isCancel?'danger':'issue';
      const iconWrap=document.createElement('div');
      iconWrap.className='mo-confirm-icon';
      iconWrap.setAttribute('aria-hidden','true');
      iconWrap.innerHTML=isCancel
        ?'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><path d="M12 8v4m0 4h.01"/></svg>'
        :'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16Z"/><path d="m3.3 7 8.7 5 8.7-5M12 22V12"/></svg>';
      const title=document.createElement('h3');
      title.id='mo-confirm-title';
      title.className='mo-confirm-title';
      title.textContent=workflowLabel(o,actionLabel,action)+' · '+label+'?';
      const desc=document.createElement('p');
      desc.className='mo-confirm-desc';
      desc.textContent=isCancel
        ?'Замовлення буде скасовано, а резерв товарів звільниться.'
        :(o.carrier==='pickup'?'Замовлення буде позначено як видане клієнту.':'Підтвердіть передачу замовлення перевізнику.');
      const btns=document.createElement('div');
      btns.className='mo-confirm-actions';
      const noBtn=document.createElement('button');
      noBtn.type='button';
      noBtn.className='mo-confirm-btn mo-confirm-btn--ghost';
      noBtn.textContent='Повернутись';
      const yesBtn=document.createElement('button');
      yesBtn.type='button';
      yesBtn.className='mo-confirm-btn '+(isCancel?'mo-confirm-btn--danger':'mo-confirm-btn--primary');
      yesBtn.textContent=workflowLabel(o,actionLabel,action);
      btns.append(noBtn,yesBtn);
      const body=document.createElement('div');
      body.className='mo-confirm-card';
      body.append(iconWrap,title,desc,btns);
      dlg.append(body);
      document.body.append(dlg);
      let settled=false;
      const done=ok=>{
        if(settled)return;
        settled=true;
        if(dlg.open)dlg.close();
        dlg.remove();
        resolve(ok);
      };
      noBtn.addEventListener('click',()=>done(false));
      yesBtn.addEventListener('click',()=>done(true));
      dlg.addEventListener('cancel',e=>{e.preventDefault();done(false);});
      dlg.addEventListener('click',e=>{if(e.target===dlg)done(false);});
      if(typeof dlg.showModal==='function'){dlg.showModal();yesBtn.focus();}
      else done(window.confirm(workflowLabel(o,actionLabel,action)+' · '+label+'?'));
    });
  }
  async function transition(btn){
    const o=rows.get(btn.dataset.id),action=btn.dataset.action;
    if(accessDenied || busy || current?.source!=='pickup' || current.id!==o?.id || !o || !actions[o.state].includes(action))return;
    if(action!=='ready' && !(await confirmTransition(action,MedarOrderLabels.display(o,'pickup'),o)))return;
    const gen=epoch;lock(true);detailStatus.textContent='…';close.focus({preventScroll:true});let stale=false;
    try{
      const data=await api('order-transition',{body:{id:o.id,revision:o.revision,action}});
      if(gen!==epoch)return;
      if(!safeOrder(data.order)||data.order.id!==o.id)throw Error('invalid order');
      rows.set(o.id,data.order);render();window.dispatchEvent(new Event('medar:orders-changed'));
      const message=MedarOrderLabels.display(data.order,'pickup')+' · '+workflowLabel(data.order,stateLabel,data.order.state);(!dialog.hidden&&current?.id===o.id?detailStatus:feedback).textContent=message;
    }catch(err){
      if(gen!==epoch)return;stale=err.status===409;if(denied(err))signalDenied();
      (!dialog.hidden&&current?.id===o.id?detailStatus:feedback).textContent='Не вдалося зберегти замовлення. Спробуйте ще раз.';
    }finally{if(gen===epoch)lock(false);}
    if(stale){await load();}
  }
  function loadBoth(append=false){void load(append);void loadCards(append);void loadPos(append);}
  window.addEventListener('medar:pos-created',()=>{if(!pane.classList.contains('hidden'))void loadPos();});
  refresh.addEventListener('click',()=>loadBoth());more.addEventListener('click',()=>loadBoth(true));
  detail.addEventListener('click',e=>{
    const b=e.target.closest('button');if(accessDenied||!b||!detail.contains(b)||!current||dialog.hidden)return;
    if(current.source==='pickup'&&b.dataset.action&&current.id===b.dataset.id){void transition(b);return;}
    if(current.source!=='local'||adminUi.role!=='owner'||!b.dataset.localRefund||current.id!==b.dataset.localRefund)return;
    // Resolve against the current source array, not the displayed row index.
    const matches=store.orders.filter(o=>o&&localId(o)===b.dataset.localRefund);
    if(matches.length===1&&Array.isArray(matches[0].items)&&matches[0].items.every(Boolean)&&canRestoreOrder(matches[0])){
      close.focus({preventScroll:true});refundOrd(store.orders.indexOf(matches[0]));
      // A local refund mutates the same object; refresh the details explicitly.
      if(current?.source==='local'&&!dialog.hidden)drawDetail(current);
    }
  });
  window.addEventListener('medar:local-orders-render',()=>{if(!pane.classList.contains('hidden'))render();});
  // Invalidate pending reads before rendering the next pane. Clear only the
  // view’s transient cache/DOM, never the authoritative shared order store.
  function leaveOrders(){
    started=false;closeDetail(false);search.value='';resetRemote();
  }
  function onTab(){
    if(pane.classList.contains('hidden')){if(started)leaveOrders();return;}
    if(!started){started=true;if(!accessDenied){loadBoth();render();}}
  }
  new MutationObserver(onTab).observe(pane,{attributes:true,attributeFilter:['class']});onTab();
  window.addEventListener('pagehide',leaveOrders);
  window.addEventListener('pageshow',onTab);
})();
