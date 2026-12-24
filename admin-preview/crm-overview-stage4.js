(()=>{
'use strict';
const pane=document.getElementById('apanel-overview'),model=window.MedarOverviewModel||null;
if(!pane||pane.dataset.designInit==='1'||!['owner','seller'].includes(typeof serverRole==='string'&&serverRole))return;
pane.dataset.designInit='1';
const defaultLabels={issued:'Видано самовивозом',recorded:'Записано в касі',fresh:'Нові самовивози',ready:'Готові до видачі',reviews:'Відгуки на перевірці',receipts:'Чеки'};
let K=defaultLabels;
try{if(pane.dataset.overviewStage4)K={...defaultLabels,...JSON.parse(pane.dataset.overviewStage4)};}catch{}
const p=id=>pane.querySelector('#overview-'+id);
const format=new Intl.NumberFormat('uk-UA');
const money=n=>format.format(Math.round(Number(n)||0))+' ₴';
const E=(tag,value,cls)=>{const n=document.createElement(tag);if(value!==undefined)n.textContent=value;if(cls)n.className=cls;return n;};
const svg=(d,cls='')=>{
  const s=document.createElementNS('http://www.w3.org/2000/svg','svg');
  s.setAttribute('viewBox','0 0 24 24');if(cls)s.setAttribute('class',cls);
  s.setAttribute('aria-hidden','true');s.innerHTML=d;return s;
};
const own=()=>typeof serverRole==='string'&&serverRole==='owner';
let pending=null,epoch=0,days=7,lastOv=null,lastVis=null,lastOrders=null,lastInquiries=null,lastLiveProducts=null;

// Build exact адмін.html layout inside #apanel-overview while keeping existing IDs.
let period=p('period');
if(!period){
  period=E('div',undefined,'moverview-period');period.id='overview-period';
  period.setAttribute('role','group');period.setAttribute('aria-labelledby','overview-title');
  for(const [d,lbl] of [[1,'Сьогодні'],[7,'7 днів'],[30,'30 днів']]){
    const b=E('button',lbl);b.type='button';b.dataset.days=String(d);b.setAttribute('aria-pressed',String(d===7));
    period.append(b);
  }
}
const heading=pane.querySelector('.moverview-heading');
if(heading&&!heading.dataset.designBuilt){
  heading.dataset.designBuilt='1';
  const left=E('div',undefined,'moverview-head-left');
  const title=pane.querySelector('#overview-title');
  const dateText=new Intl.DateTimeFormat('uk-UA',{weekday:'long',day:'numeric',month:'long',year:'numeric',timeZone:'Europe/Kyiv'}).format(new Date());
  left.append(title,E('p',dateText.charAt(0).toUpperCase()+dateText.slice(1),'moverview-date'));
  const right=E('div',undefined,'moverview-head-right');
  const pill=E('span',undefined,'moverview-status-pill');
  pill.append(E('i'),document.createTextNode('Оплата онлайн'));
  right.append(pill);
  if(own()){
    const addBtn=E('button','+ Новий товар','moverview-new-btn');
    addBtn.type='button';
    addBtn.addEventListener('click',()=>{if(typeof openAddModal==='function')openAddModal();});
    right.append(addBtn);
  }
  heading.replaceChildren(left,right);

  const toolbar=E('div',undefined,'moverview-toolbar');
  toolbar.append(period);
  const chips=E('div',undefined,'moverview-chips');
  const ipChip=E('span',undefined,'moverview-chip');ipChip.id='overview-ip-chip';
  ipChip.append(E('i',undefined,'is-blue'),E('span','Унікальні IP: —'));
  chips.append(ipChip);
  toolbar.append(chips);
  heading.after(toolbar);
}

// Build 4 KPI cards matching design: Виторг | Чистий прибуток / Унікальні IP | Замовлення | Закінчуються на складі
const metrics=pane.querySelector('.moverview-metrics');
if(metrics&&!metrics.dataset.designBuilt){
  metrics.dataset.designBuilt='1';
  metrics.replaceChildren();
  const makeCard=(id,label,cls,iconPath,valId,noteId)=>{
    const card=E('div',undefined,'moverview-metric'+(cls?' '+cls:''));card.id=id;
    const dt=E('dt',label);dt.append(svg(iconPath,'moverview-metric-icon'));
    const val=E('dd','—','moverview-value');val.id=valId||(id+'-val');
    const note=E('dd','','moverview-note');note.id=noteId||(id+'-note');
    card.append(dt,val,note);return card;
  };
  metrics.append(
    makeCard('overview-revenue','Виторг','','<rect x="2.5" y="5.5" width="19" height="13" rx="2.5"/><path d="M2.5 10h19"/>','overview-kpi-rev-val','overview-kpi-rev-note'),
    makeCard('overview-kpi-visitors','Унікальні клієнти (IP)','moverview-metric--green','<path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M22 21v-2a4 4 0 0 0-3-3.87"/>'),
    makeCard('overview-kpi-orders','Замовлення','','<path d="M6 2L3 6v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V6l-3-4z"/><path d="M3 6h18M16 10a4 4 0 0 1-8 0"/>','overview-order-count','overview-metric-scope'),
    makeCard('overview-kpi-low','Закінчуються на складі','moverview-metric--red','<path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z"/><path d="M12 9v4M12 17h.01"/>')
  );
  if(!own())pane.querySelector('#overview-revenue').hidden=true;
}

const revVal=pane.querySelector('#overview-kpi-rev-val'),revNote=pane.querySelector('#overview-kpi-rev-note');
const visVal=pane.querySelector('#overview-kpi-visitors-val'),visNote=pane.querySelector('#overview-kpi-visitors-note');
const ordVal=pane.querySelector('#overview-order-count'),ordNote=pane.querySelector('#overview-metric-scope');
const lowVal=pane.querySelector('#overview-kpi-low-val'),lowNote=pane.querySelector('#overview-kpi-low-note');
const ipChipText=pane.querySelector('#overview-ip-chip span');
const channelsBody=p('channels-body'),attentionBody=p('attention-body'),popularBody=p('popular-body');

// Enhance panel headers with legend & subtitle matching design
const chPanel=channelsBody?.closest('.moverview-panel');
if(chPanel&&!chPanel.dataset.designBuilt){
  chPanel.dataset.designBuilt='1';
  const head=E('div',undefined,'moverview-panel-head');
  const hLeft=E('div');hLeft.append(chPanel.querySelector('h2'),E('p','Онлайн-магазин','moverview-panel-sub'));
  const leg=E('div',undefined,'moverview-legend');
  const l1=E('span');l1.append(E('i',undefined,'is-amber'),document.createTextNode('Онлайн-магазин'));
  leg.append(l1);head.append(hLeft,leg);chPanel.prepend(head);
}
const attPanel=attentionBody?.closest('.moverview-panel');
if(attPanel&&!attPanel.dataset.designBuilt){
  attPanel.dataset.designBuilt='1';
  const head=E('div',undefined,'moverview-panel-head');
  const hLeft=E('div');hLeft.append(attPanel.querySelector('h2'),E('p','Пріоритетні завдання на сьогодні','moverview-panel-sub'));
  head.append(hLeft);attPanel.prepend(head);
}
const popPanel=popularBody?.closest('.moverview-panel');
if(popPanel&&!popPanel.dataset.designBuilt){
  popPanel.dataset.designBuilt='1';
  const head=E('div',undefined,'moverview-panel-head');
  const hLeft=E('div');hLeft.append(popPanel.querySelector('h2'),E('p','Лідери продажів за обраний період','moverview-panel-sub'));
  const link=E('button','Усі товари →','moverview-pop-link');link.type='button';
  link.addEventListener('click',()=>{if(typeof switchAdminTab==='function')switchAdminTab('inv');});
  head.append(hLeft,link);popPanel.prepend(head);
}

function localStats(){
  const orders=(typeof store==='object'&&Array.isArray(store?.orders))?store.orders:[];
  const products=(typeof store==='object'&&Array.isArray(store?.products))?store.products:[];
  const validOrders=orders.filter(o=>o.paySt!=='Повернено'&&o.paySt!=='Скасовано');
  const rev=validOrders.reduce((s,o)=>s+(Number(o.total)||0),0);
  let low;
  if(Array.isArray(lastLiveProducts)){
    const lowIds=new Set();
    for(const pr of lastLiveProducts){
      if(Number.isSafeInteger(pr?.availableUnits)&&pr.availableUnits<5){
        if(pr.id)lowIds.add(pr.id);
      }
    }
    low=lowIds.size;
    window.__medarLiveLowStock=low;
    window.__medarLiveLowIds=lowIds;
  }else{
    low=products.reduce((s,pr)=>s+(pr.variants||[]).filter((v,i)=>{
      const st=typeof getStock==='function'?getStock(pr,i):Number(v.stock||0);
      return st<5;
    }).length,0);
  }
  const waiting=orders.filter(o=>o.paySt==='Очікується'||o.st==='Нове').length;
  return {orders,products,validOrders,rev,low,waiting};
}

function buildChartSeries(ov, vis, modeDays){
  const today=new Date();
  const labels=[];
  const count=modeDays===1?1:modeDays===7?7:6;
  const stepDays=modeDays===30?5:1;
  for(let i=count-1;i>=0;i--){
    const d=new Date(today);d.setDate(today.getDate()-i*stepDays);
    const lbl=String(d.getDate()).padStart(2,'0')+'.'+String(d.getMonth()+1).padStart(2,'0');
    labels.push({lbl,web:0});
  }
  const webTotal=ov?Number(ov.issuedPickupCount||0)+Number(ov.newPickupCount||0)+Number(ov.readyPickupCount||0):0;
  const visArr=Array.isArray(vis?.series)?vis.series:[];
  if(visArr.length){
    if(modeDays===30){
      for(let i=0;i<labels.length;i++){
        const slice=visArr.slice(i*5,(i+1)*5);
        labels[i].web=slice.reduce((s,x)=>s+(Number(x.count)||0),0);
      }
    }else{
      visArr.slice(-labels.length).forEach((x,i)=>{
        const parts=String(x.day||'').split('-');
        if(parts.length===3)labels[i].lbl=parts[2]+'.'+parts[1];
        labels[i].web=Number(x.count)||0;
      });
    }
  }
  if(!visArr.length&&webTotal>0){
    const last=labels[labels.length-1];
    last.web=webTotal;
  }
  return labels;
}

function renderStackedChart(series, hasVisitors){
  if(!channelsBody)return;
  const max=Math.max(4,...series.map(r=>r.web));
  const topTick=Math.ceil(max/4)*4;
  const wrap=E('div',undefined,'moverview-chart');
  const yAxis=E('div',undefined,'moverview-yaxis');
  for(const t of [topTick,Math.round(topTick*0.75),Math.round(topTick*0.5),Math.round(topTick*0.25),0]){
    yAxis.append(E('span',format.format(t)));
  }
  const plot=E('div',undefined,'moverview-plot');
  const grid=E('div',undefined,'moverview-gridlines');
  for(let i=0;i<5;i++)grid.append(E('span'));
  const barsGrid=E('div',undefined,'moverview-bars-grid');
  const xAxis=E('div',undefined,'moverview-xaxis');
  barsGrid.style.gridTemplateColumns=`repeat(${series.length},minmax(0,1fr))`;
  xAxis.style.gridTemplateColumns=`repeat(${series.length},minmax(0,1fr))`;
  for(const r of series){
    const col=E('div',undefined,'moverview-bar-col');
    const sum=r.web;
    col.title=hasVisitors?`${r.lbl}: ${r.web} унікальних IP`:`${r.lbl}: Онлайн ${r.web}`;
    if(sum>0){
      const stack=E('div',undefined,'moverview-stack');
      stack.style.height=Math.max(8,Math.round(sum/topTick*100))+'%';
      const sWeb=E('div',undefined,'moverview-seg-web');
      sWeb.style.height='100%';
      stack.append(sWeb);
      col.append(stack);
    }else{
      col.append(E('div',undefined,'moverview-seg-empty'));
    }
    barsGrid.append(col);
    xAxis.append(E('span',r.lbl));
  }
  plot.append(grid,barsGrid,xAxis);
  wrap.append(yAxis,plot);
  channelsBody.replaceChildren(wrap);
}

function renderAll(){
  const loc=localStats();
  const ov=lastOv, vis=lastVis;
  // KPI 1: Виторг
  if(revVal)revVal.textContent=money(loc.rev);
  if(revNote){
    revNote.textContent=days===1?'За сьогодні':days===7?'За останні 7 днів':'За останні 30 днів';
    revNote.className='moverview-note moverview-note--up';
  }
  // KPI 2: Унікальні клієнти (IP)
  const vCount=vis?(days===1?vis.today:days===7?vis.week:vis.month):0;
  if(visVal)visVal.textContent=format.format(Number(vCount)||0);
  if(visNote)visNote.textContent=vis?`Всього: ${format.format(vis.total||0)} · Сьогодні: ${format.format(vis.today||0)}`:'Очікує даних (IP)';
  if(ipChipText)ipChipText.textContent=`Унікальні IP: ${format.format(Number(vCount)||0)}`;
  // KPI 3: Замовлення
  const orderCount=ov?Number(ov.webOrderCount||0)+Number(ov.recordedPosCount||0):loc.orders.length;
  const avg=orderCount>0&&loc.rev>0?Math.round(loc.rev/orderCount):0;
  if(ordVal)ordVal.textContent=format.format(orderCount);
  if(ordNote)ordNote.textContent=avg>0?`Середній чек ${money(avg)}`:(ov?`${K.issued}: ${ov.issuedPickupCount} · ${K.recorded}: ${ov.recordedPosCount}`:'За обраний період');
  // KPI 4: Закінчуються на складі
  const lowLabel=loc.low===0?'0':`${loc.low} ${loc.low===1?'позиція':loc.low<5?'позиції':'позицій'}`;
  if(lowVal)lowVal.textContent=loc.low===0?'0':`${loc.low} ${loc.low===1?'товар':loc.low<5?'товари':'товарів'}`;
  if(lowNote){
    lowNote.replaceChildren();
    const badge=E('span',loc.low>0?'Час поповнити запас':'Запаси в нормі','moverview-alert-pill'+(loc.low===0?' is-ok':''));
    lowNote.append(badge);
  }
  const invLow=document.getElementById('kpi-low');
  if(invLow){
    invLow.textContent=lowLabel;
    invLow.classList.toggle('text-[#DC2626]',loc.low>0);
    invLow.classList.toggle('text-[#047857]',loc.low===0);
  }
  const invLowBadge=document.getElementById('kpi-low-badge');
  if(invLowBadge){
    invLowBadge.textContent=loc.low>0?'Потрібно поповнити':'Запаси в нормі';
    invLowBadge.style.background=loc.low>0?'#FEE2E2':'#D1FAE5';
    invLowBadge.style.color=loc.low>0?'#B91C1C':'#047857';
  }

  // Chart
  const hasVis=Boolean(vis&&Array.isArray(vis.series)&&vis.series.some(x=>Number(x.count)>0));
  renderStackedChart(buildChartSeries(ov,vis,days),hasVis);

  // Attention cards
  if(attentionBody){
    const list=E('div',undefined,'moverview-att-list');
    const makeAtt=(cls,iconPath,title,desc,onClick)=>{
      const btn=E('button',undefined,'moverview-att-card moverview-att-card--'+cls);btn.type='button';
      const txt=E('div');txt.append(E('strong',title),E('small',desc));
      btn.append(svg(iconPath),txt);btn.addEventListener('click',onClick);return btn;
    };
    const liveNew=lastOrders?lastOrders.filter(o=>o.state==='new'||o.state==='ready').length:null;
    const freshCnt=ov?(Number(ov.newPickupCount||0)+Number(ov.readyPickupCount||0)):(liveNew!==null?liveNew:loc.waiting);
    const inqCnt=lastInquiries!==null?lastInquiries.length:null;
    const openTab=id=>{
      const btn=document.getElementById('atab-'+id);
      if(btn){btn.click();return;}
      if(typeof switchAdminTab==='function')switchAdminTab(id);
    };
    list.append(
      makeAtt('amber','<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
        freshCnt>0?`${freshCnt} ${freshCnt===1?'замовлення потребує':'замовлень потребують'} уваги`:'Нових замовлень немає',
        freshCnt>0?'Перевірити оплату або підготувати до видачі':'Усі замовлення опрацьовано',
        ()=>openTab('ord')),
      makeAtt('green','<path d="M21 8l-9-5-9 5v8l9 5 9-5V8z"/><path d="M3 8l9 5 9-5M12 13v8"/>',
        'Поповнити склад',
        loc.low>0?`${loc.low} позицій опустилися нижче мінімуму`:'Усі товари в достатній кількості',
        ()=>openTab('inv')),
      inqCnt!==null
        ? makeAtt('neutral','<path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/>',
            inqCnt>0?`${inqCnt} звернень з сайту`:'Звернень з сайту немає',
            inqCnt>0?'Відкрити список повідомлень клієнтів':'Нові питання з’являться тут',
            ()=>openTab('inquiries'))
        : makeAtt('neutral','<path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/>',
            'База клієнтів',
            'Історія замовлень та контакти покупців',
            ()=>openTab('customers'))
    );
    attentionBody.replaceChildren(list);
  }

  // Popular products 3-col cards
  if(popularBody){
    const pop=ov&&Array.isArray(ov.popular)&&ov.popular.length?ov.popular:null;
    const grid=E('div',undefined,'moverview-pop-grid');
    if(pop){
      for(const x of pop.slice(0,3)){
        const match=loc.products.find(pr=>pr.id===x.productId||pr.name===x.name);
        const card=E('div',undefined,'moverview-pop-card');
        const img=E('img',undefined,'moverview-pop-thumb');img.src=match?.img||'/assets/prod_acacia.webp';img.alt='';img.referrerPolicy='no-referrer';
        const info=E('div',undefined,'moverview-pop-info');
        info.append(E('strong',x.name),E('span',`${K.receipts}: ${format.format(x.receiptCount)}`));
        card.append(img,info);grid.append(card);
      }
      popularBody.replaceChildren(grid);
    }else if(loc.products.length){
      for(const pr of loc.products.slice(0,3)){
        const card=E('div',undefined,'moverview-pop-card');
        const img=E('img',undefined,'moverview-pop-thumb');img.src=pr.img||'/assets/prod_acacia.webp';img.alt='';img.referrerPolicy='no-referrer';
        const info=E('div',undefined,'moverview-pop-info');
        const price=pr.variants?.[0]?.price||0;
        info.append(E('strong',pr.name),E('span',money(price)));
        card.append(img,info);grid.append(card);
      }
      popularBody.replaceChildren(grid);
    }else{
      popularBody.replaceChildren(E('p','Поки немає даних про продажі.','moverview-empty'));
    }
  }
}

const visible=()=>!pane.hidden&&!document.hidden;
async function refresh(){
  epoch++;pending?.abort();pending=null;
  if(!visible())return;
  renderAll();
  const ownEpoch=epoch,selected=days,ctl=new AbortController();pending=ctl;pane.setAttribute('aria-busy','true');
  const timer=setTimeout(()=>ctl.abort(),6500);
  try{
    const opts={method:'GET',mode:'same-origin',credentials:'same-origin',redirect:'error',cache:'no-store',referrerPolicy:'no-referrer',headers:{Accept:'application/json'},signal:ctl.signal};
    const [ovResp,visResp,ordResp,inqResp,catResp]=await Promise.allSettled([
      fetch('/api/medar-cod?action=overview&days='+selected,opts),
      fetch('/api/medar-settings?section=visitors&days='+selected,opts),
      fetch('/api/medar-cod?action=orders',opts),
      fetch('/api/medar-contact?action=inbox',opts),
      fetch('/api/medar-prom-catalog',opts)
    ]);
    if(ownEpoch!==epoch||!visible())return;
    if(ovResp.status==='fulfilled'){
      const response=ovResp.value;
      if(response.status===401||response.status===403){window.dispatchEvent(new Event('medar:staff-access-denied'));return;}
      if(response.status===200&&/^application\/json(?:;|$)/i.test(response.headers.get('content-type')||'')){
        const rawOv=await response.json();
        const parsed=model?model.parse(rawOv,serverRole,selected):rawOv;
        if(parsed)lastOv=parsed;
      }
    }
    if(visResp.status==='fulfilled'&&visResp.value.status===200&&/^application\/json(?:;|$)/i.test(visResp.value.headers.get('content-type')||'')){
      lastVis=await visResp.value.json();
    }
    if(ordResp.status==='fulfilled'&&ordResp.value.status===200&&/^application\/json(?:;|$)/i.test(ordResp.value.headers.get('content-type')||'')){
      const oData=await ordResp.value.json();
      if(Array.isArray(oData?.orders))lastOrders=oData.orders;
    }
    if(inqResp.status==='fulfilled'&&inqResp.value.status===200&&/^application\/json(?:;|$)/i.test(inqResp.value.headers.get('content-type')||'')){
      const iData=await inqResp.value.json();
      if(Array.isArray(iData?.inquiries))lastInquiries=iData.inquiries;
    }
    if(catResp.status==='fulfilled'&&catResp.value.status===200&&/^application\/json(?:;|$)/i.test(catResp.value.headers.get('content-type')||'')){
      const cData=await catResp.value.json();
      if(Array.isArray(cData?.products))lastLiveProducts=cData.products;
    }
    if(ownEpoch===epoch&&visible())renderAll();
  }catch{}finally{clearTimeout(timer);if(ownEpoch===epoch){pending=null;pane.removeAttribute('aria-busy');}}
}
function syncPeriodButtons(){
  if(!period)return;
  for(const item of period.querySelectorAll('button[data-days]')){
    item.setAttribute('aria-pressed',String(Number(item.dataset.days)===days));
  }
}
period?.addEventListener('click',event=>{
  const button=event.target.closest('button[data-days]');
  if(!button||!period.contains(button))return;
  const n=Number(button.dataset.days);if(![1,7,30].includes(n)||n===days)return;
  days=n;syncPeriodButtons();void refresh();
});
syncPeriodButtons();
new MutationObserver(()=>{if(visible())void refresh();}).observe(pane,{attributes:true,attributeFilter:['hidden']});
for(const evt of ['pagehide','medar:staff-access-denied','medar:staff-logout'])window.addEventListener(evt,()=>{epoch++;pending?.abort();pending=null;});
window.addEventListener('pageshow',e=>{if(e.persisted&&visible())void refresh();});
document.addEventListener('visibilitychange',()=>{if(visible())void refresh();});
if(visible())void refresh();
else if(document.getElementById('kpi-low')){
  fetch('/api/medar-prom-catalog',{method:'GET',mode:'same-origin',credentials:'same-origin',cache:'no-store',headers:{Accept:'application/json'}})
    .then(r=>(r.ok?r.json():null))
    .then(cData=>{if(Array.isArray(cData?.products)){lastLiveProducts=cData.products;renderAll();if(typeof renderAdmin==='function')renderAdmin();}})
    .catch(()=>{});
}
})();
