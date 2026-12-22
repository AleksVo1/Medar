(()=>{
'use strict';
const pane=document.querySelector('#apanel-overview[data-overview-stage4]'),model=window.MedarOverviewModel;
if(!pane||!model||!['owner','seller'].includes(typeof serverRole==='string'&&serverRole))return;
const K=JSON.parse(pane.dataset.overviewStage4),p=id=>pane.querySelector('#overview-'+id);
const orders=p('order-count'),scope=p('metric-scope'),channels=p('channels-body'),attention=p('attention-body'),popular=p('popular-body');
const period=p('period'),metrics=pane.querySelector('.moverview-metrics'),panels=pane.querySelector('.moverview-panels');
const placeholders=new Map([channels,attention,popular].map(x=>[x,x.firstElementChild.cloneNode(true)]));
const initialScope=scope.textContent, initialCount=orders.textContent;
const E=(tag,value,cls)=>{const n=document.createElement(tag);if(value!==undefined)n.textContent=value;if(cls)n.className=cls;return n;};
const format=new Intl.NumberFormat('uk-UA');
let pending=null,epoch=0,days=7;

// Inject Unique Visitors (by IP) KPI card and Trend Chart panel cleanly without altering server markers.
let visitorCard=pane.querySelector('#overview-visitors-card');
if(!visitorCard && metrics){
  visitorCard=E('div',undefined,'moverview-metric');
  visitorCard.id='overview-visitors-card';
  const dt=E('dt','Унікальні клієнти (IP)');
  const dd=E('dd','—','moverview-value');dd.id='overview-visitors-count';
  const note=E('dd','За обраний період','moverview-note');note.id='overview-visitors-note';
  visitorCard.append(dt,dd,note);
  metrics.append(visitorCard);
}
const visitorsCount=pane.querySelector('#overview-visitors-count');
const visitorsNote=pane.querySelector('#overview-visitors-note');

let chartPanel=pane.querySelector('#overview-chart-panel');
if(!chartPanel && panels){
  chartPanel=E('section',undefined,'moverview-panel moverview-wide');
  chartPanel.id='overview-chart-panel';
  chartPanel.setAttribute('aria-labelledby','overview-chart-title');
  const h2=E('h2','Динаміка відвідувань та замовлень');h2.id='overview-chart-title';
  const body=E('div',undefined,'moverview-chart-wrap');body.id='overview-chart-body';
  chartPanel.append(h2,body);
  panels.prepend(chartPanel);
}
const chartBody=pane.querySelector('#overview-chart-body');

function shortDay(day){
  const parts=String(day||'').split('-');
  return parts.length===3 ? parts[2]+'.'+parts[1] : day;
}
function groupWeekly(series){
  const buckets=[];
  for(let i=0;i<series.length;i+=7){
    const slice=series.slice(i,i+7);
    const label=shortDay(slice[0].day)+'–'+shortDay(slice[slice.length-1].day);
    buckets.push({label,count:slice.reduce((s,x)=>s+(Number(x.count)||0),0)});
  }
  return buckets;
}
function renderChart(visitorSeries, modeDays){
  if(!chartBody)return;
  const rows=Array.isArray(visitorSeries)&&visitorSeries.length
    ? (modeDays===30 ? groupWeekly(visitorSeries) : visitorSeries.map(x=>({label:shortDay(x.day),count:Number(x.count)||0})))
    : [];
  if(!rows.length){
    chartBody.replaceChildren(E('p','Немає даних для графіка за цей період. Підключіть таблицю відвідувань або дочекайтеся перших даних.','moverview-empty'));
    return;
  }
  const head=E('div',undefined,'moverview-chart-head');
  const subtitle=modeDays===1?'Поточний день (Київ)':modeDays===7?'За останні 7 днів (по днях)':'За останні 30 днів (по тижнях)';
  head.append(E('span',subtitle));
  const legend=E('div',undefined,'moverview-chart-legend');
  const legItem=E('span');legItem.append(E('i',undefined,'moverview-dot moverview-dot--amber'),document.createTextNode('Унікальні IP'));
  legend.append(legItem);head.append(legend);
  const max=Math.max(1,...rows.map(r=>r.count));
  const bars=E('div',undefined,'moverview-chart-bars');
  const labels=E('div',undefined,'moverview-chart-labels');
  bars.style.gridTemplateColumns=`repeat(${rows.length},minmax(0,1fr))`;
  labels.style.gridTemplateColumns=`repeat(${rows.length},minmax(0,1fr))`;
  for(const r of rows){
    const col=E('div',undefined,'moverview-col');
    col.title=`${r.label}: ${r.count} унікальних IP`;
    const val=E('span',r.count>0?format.format(r.count):'0','moverview-col-val');
    const pair=E('div',undefined,'moverview-col-pair');
    const bar=E('div',undefined,'moverview-col-bar'+(r.count===0?' moverview-col-bar--zero':''));
    bar.style.height=r.count===0?'4%':Math.max(8,Math.round(r.count/max*100))+'%';
    pair.append(bar);
    col.append(val,pair);
    bars.append(col);
    labels.append(E('span',r.label));
  }
  chartBody.replaceChildren(head,bars,labels);
}

function clear(){
  orders.textContent=initialCount;scope.textContent=initialScope;
  if(visitorsCount)visitorsCount.textContent='—';
  if(visitorsNote)visitorsNote.textContent='За обраний період';
  for(const [target,original] of placeholders)target.replaceChildren(original.cloneNode(true));
  if(chartBody)chartBody.replaceChildren(E('p','Завантаження графіка…','moverview-empty'));
}
function invalidate(){
  epoch++;pending?.abort();pending=null;
  pane.removeAttribute('aria-busy');clear();
}
function apply(o){
  orders.textContent=format.format(o.webOrderCount);
  const date=day=>day.split('-').reverse().join('.');
  scope.textContent=(o.range.days===1?date(o.range.endDay):date(o.range.startDay)+' – '+date(o.range.endDay));
  const mode=scope.textContent,bars=E('div',undefined,'moverview-bars'),total=o.issuedPickupCount+o.recordedPosCount;
  channels.replaceChildren(bars);
  bars.setAttribute('role','group');bars.setAttribute('aria-label',mode);
  for(const [label,count,cls] of [[K.issued,o.issuedPickupCount,'moverview-fill--green'],[K.recorded,o.recordedPosCount,'moverview-fill--dark']]){
    const row=E('div',undefined,'moverview-bar-row'),meta=E('div',undefined,'moverview-bar-meta'),track=E('div',undefined,'moverview-track');
    const percent=total?Math.round(count/total*100):0;
    meta.append(E('span',label),E('strong',format.format(count)+(total?' ('+percent+'%)':'')));
    const fill=E('div',undefined,'moverview-fill '+cls);fill.style.width=percent+'%';track.append(fill);track.setAttribute('aria-hidden','true');
    row.append(meta,track);bars.append(row);
  }
  function list(target,entries){
    if(!entries.length)return;
    const ul=E('ul',undefined,'moverview-list');
    for(const [label,value] of entries){
      const li=E('li');li.append(E('span',label,'font-semibold'),E('span',value,'tabular font-bold'));ul.append(li);
    }
    target.replaceChildren(ul);
  }
  const queue=[[K.fresh,format.format(o.newPickupCount)],[K.ready,format.format(o.readyPickupCount)]];
  if(o.pendingReviewCount!==null)queue.push([K.reviews,format.format(o.pendingReviewCount)]);
  list(attention,queue);
  list(popular,o.popular.map(x=>[x.name,K.receipts+': '+format.format(x.receiptCount)]));
  if(o.popular.length)popular.firstElementChild.setAttribute('aria-label',mode);
}
function applyVisitors(v, modeDays){
  if(!visitorsCount||!visitorsNote)return;
  if(!v){
    visitorsCount.textContent='0';
    visitorsNote.textContent='Очікує даних / міграції';
    renderChart([],modeDays);
    return;
  }
  const val=modeDays===1?v.today:modeDays===7?v.week:v.month;
  visitorsCount.textContent=format.format(Number(val)||0);
  visitorsNote.textContent=`Всього: ${format.format(Number(v.total)||0)} · Сьогодні: ${format.format(Number(v.today)||0)}`;
  renderChart(v.series,modeDays);
}
const visible=()=>!pane.hidden&&!document.hidden;
async function refresh(){
  invalidate();if(!visible())return;
  const own=epoch,selected=days,ctl=new AbortController();pending=ctl;pane.setAttribute('aria-busy','true');
  const timer=setTimeout(()=>ctl.abort(),6500);
  try{
    const [ovResp, visResp] = await Promise.allSettled([
      fetch('/api/medar-cod?action=overview&days='+selected,{method:'GET',mode:'same-origin',
        credentials:'same-origin',redirect:'error',cache:'no-store',referrerPolicy:'no-referrer',headers:{Accept:'application/json'},signal:ctl.signal}),
      fetch('/api/medar-settings?section=visitors&days='+selected,{method:'GET',mode:'same-origin',
        credentials:'same-origin',redirect:'error',cache:'no-store',referrerPolicy:'no-referrer',headers:{Accept:'application/json'},signal:ctl.signal})
    ]);
    if(own!==epoch||!visible())return;
    if(ovResp.status==='fulfilled'){
      const response=ovResp.value;
      if(response.status===401||response.status===403){window.dispatchEvent(new Event('medar:staff-access-denied'));return;}
      if(response.status===200&&/^application\/json(?:;|$)/i.test(response.headers.get('content-type')||'')){
        const o=model.parse(await response.json(),serverRole,selected);
        if(o&&own===epoch&&visible())apply(o);
      }
    }
    if(visResp.status==='fulfilled' && visResp.value.status===200 && /^application\/json(?:;|$)/i.test(visResp.value.headers.get('content-type')||'')){
      const v=await visResp.value.json();
      if(own===epoch&&visible())applyVisitors(v,selected);
    } else if(own===epoch&&visible()){
      applyVisitors(null,selected);
    }
  }catch{}finally{clearTimeout(timer);if(own===epoch){pending=null;pane.removeAttribute('aria-busy');}}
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
  days=n;
  syncPeriodButtons();
  void refresh();
});
syncPeriodButtons();
new MutationObserver(()=>{if(visible())void refresh();else invalidate();}).observe(pane,{attributes:true,attributeFilter:['hidden']});
for(const evt of ['pagehide','medar:staff-access-denied','medar:staff-logout'])window.addEventListener(evt,invalidate);
window.addEventListener('pageshow',e=>{if(e.persisted&&visible())void refresh();});
document.addEventListener('visibilitychange',()=>{if(visible())void refresh();else invalidate();});
if(visible())void refresh();
})();
