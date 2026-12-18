'use strict';
function single(html,target,value){
  if(html.split(target).length!==2)throw Error('Admin metrics section changed');
  return html.replace(target,()=>value);
}
module.exports=function connectMetrics(html,enabled){
  // No verified real ledger is available. Raw localStorage, manual POS labels,
  // sandbox states and mock seeds are NEVER a trustworthy revenue source.
  html=single(html,"const rev = store.orders.filter(o => o.paySt !== 'Повернено').reduce((s, o) => s + o.total, 0);",'');
  html=single(html,"document.getElementById('kpi-rev').textContent = `${rev.toLocaleString('uk-UA')} ₴`;",'');
  html=single(html,"document.getElementById('kpi-ord').textContent = `${store.orders.length} зам.`;",'');
  html=html.replace(/(id="kpi-rev"[^>]*>)0 ₴</,'$1—<').replace(/(id="kpi-ord"[^>]*>)0</,'$1—<');
  html=single(html,'Онлайн + Каса Одеса','Немає даних');
  html=single(html,'НП • Укрпошта • Каса',enabled?'<span id="crm-metrics-day">Тестовий режим</span>':'Немає даних');
  // A decorative rising trend implies data that we do not have.
  html=html.replace(/<svg width="56" height="28"[^>]*>[\s\S]*?<\/svg>/,'');
  return enabled?single(html,'</head>','<script defer src="/admin-preview/crm-metrics.js?v=034-overview1"></script></head>'):html;
};
