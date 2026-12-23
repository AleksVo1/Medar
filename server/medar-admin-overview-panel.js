'use strict';
const approved=Object.freeze({
  issued:'Видано самовивозом',recorded:'Записано в касі',fresh:'Нові самовивози',
  ready:'Готові до видачі',reviews:'Відгуки на перевірці',receipts:'Чеки'
});
const esc=s=>s.replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));

module.exports=function renderOverview(html,enabled){
  if(!enabled)return html;
  const marker='<section id="apanel-overview" aria-labelledby="overview-title" hidden>';
  const title='<h1 id="overview-title" tabindex="-1">Огляд</h1>';
  if(html.split(marker).length!==2||html.split(title).length!==2||html.split('</head>').length!==2)throw Error('Overview template changed');
  return html.replace(marker,()=>marker.slice(0,-1)+' data-overview-stage4="'+esc(JSON.stringify(approved))+'">')
     .replace(title,title+'<div id="overview-period" class="moverview-period" role="group" aria-labelledby="overview-title"><button type="button" data-days="1" aria-pressed="false">Сьогодні</button><button type="button" data-days="7" aria-pressed="true">7 днів</button><button type="button" data-days="30" aria-pressed="false">30 днів</button></div>')
     .replace('</head>','<script defer src="/admin-preview/overview-model.js?v=design-1"></script><script defer src="/admin-preview/crm-overview-stage4.js?v=design-2"></script></head>');
};
