(()=>{
  'use strict';
  const count=document.getElementById('kpi-ord'),caption=document.getElementById('crm-metrics-day');
  if(!count||!caption)return;
  const overviewCount=document.getElementById('overview-order-count'),overviewScope=document.getElementById('overview-metric-scope');
  const chBody=document.getElementById('overview-channels-body');
  const usesOverviewStage4=Boolean(document.querySelector('#apanel-overview[data-overview-stage4]'));
  function paintChannels(o){
    if(!chBody)return;
    if(!o || !o.orderCount){chBody.innerHTML='<p class="moverview-empty">Немає даних</p>';return;}
    const pct=n=>Math.round((n/o.orderCount)*100);
    const rows=[
      {label:'Картка онлайн',count:o.cardCount,cls:''},
      {label:'Доставка (післяплата)',count:o.deliveryCount,cls:'moverview-fill--dark'},
      {label:'Самовивіз · Одеса',count:o.pickupCount,cls:'moverview-fill--green'}
    ];
    chBody.innerHTML='<div class="moverview-bars">'+rows.map(r=>`
      <div class="moverview-bar-row">
        <div class="moverview-bar-meta"><span>${r.label}</span><strong>${r.count} (${pct(r.count)}%)</strong></div>
        <div class="moverview-track"><div class="moverview-fill ${r.cls}" style="width:${pct(r.count)}%"></div></div>
      </div>`).join('')+'</div>';
  }
  function paintOverview(countText, scopeText, metrics){
    if(usesOverviewStage4 || document.getElementById('apanel-overview')?.dataset.designInit==='1')return;
    if(overviewCount)overviewCount.textContent=countText;
    if(overviewScope)overviewScope.textContent=scopeText;
    paintChannels(metrics);
  }
  let serial=0,pending=null;
  function clear(){count.textContent='—';caption.textContent='—';paintOverview('—','Немає даних');}
  function invalidate(){serial++;pending?.abort();pending=null;clear();}
  async function load(){
    invalidate();
    const own=serial,ctl=new AbortController();pending=ctl;
    const timeout=setTimeout(()=>ctl.abort(),6500);
    try{
      const r=await fetch('/api/medar-cod?action=order-metrics',{method:'GET',credentials:'same-origin',
        mode:'same-origin',redirect:'error',cache:'no-store',signal:ctl.signal});
      if(own!==serial)return;
      if(r.status===401||r.status===403){window.dispatchEvent(new Event('medar:staff-access-denied'));return;}
      if(!r.ok)return;
      const o=await r.json();
      if(own!==serial||o?.mode!=='sandbox'||o.realRevenueMinor!==null||typeof o.day!=='string'||
         !/^\d{4}-\d\d-\d\d$/.test(o.day)||![o.orderCount,o.pickupCount,o.cardCount,o.deliveryCount].every(n=>Number.isSafeInteger(n)&&n>=0)||
         o.orderCount!==o.pickupCount+o.cardCount+o.deliveryCount)return;
      count.textContent=o.orderCount.toLocaleString('uk-UA')+' зам.';
      caption.textContent=o.day.split('-').reverse().join('.');
      paintOverview(o.orderCount.toLocaleString('uk-UA'),caption.textContent,o);
    }catch{}finally{clearTimeout(timeout);if(own===serial)pending=null;}
  }
  document.getElementById('crm-refresh')?.addEventListener('click',load);
  window.addEventListener('pagehide',invalidate);
  window.addEventListener('medar:staff-access-denied',invalidate);
  window.addEventListener('pageshow',e=>{if(e.persisted)load();});
  document.addEventListener('visibilitychange',()=>{if(document.hidden)invalidate();else load();});
  load();
})();
