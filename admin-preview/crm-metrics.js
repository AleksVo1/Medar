(()=>{
  'use strict';
  const count=document.getElementById('kpi-ord'),caption=document.getElementById('crm-metrics-day');
  if(!count||!caption)return;
  const overviewCount=document.getElementById('overview-order-count'),overviewScope=document.getElementById('overview-metric-scope');
  function paintOverview(countText, scopeText){
    if(overviewCount)overviewCount.textContent=countText;
    if(overviewScope)overviewScope.textContent=scopeText;
  }
  let serial=0,pending=null;
  function clear(){count.textContent='—';caption.textContent='Тестовий режим';paintOverview('—','Немає даних');}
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
      caption.textContent='Тестовий режим · '+o.day.split('-').reverse().join('.');
      paintOverview(o.orderCount.toLocaleString('uk-UA'),caption.textContent);
    }catch{}finally{clearTimeout(timeout);if(own===serial)pending=null;}
  }
  document.getElementById('crm-refresh')?.addEventListener('click',load);
  window.addEventListener('pagehide',invalidate);
  window.addEventListener('medar:staff-access-denied',invalidate);
  window.addEventListener('pageshow',e=>{if(e.persisted)load();});
  document.addEventListener('visibilitychange',()=>{if(document.hidden)invalidate();else load();});
  load();
})();
