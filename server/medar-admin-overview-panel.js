'use strict';
const approved=Object.freeze({
  issued:'Видано самовивозом',recorded:'Записано в касі',fresh:'Нові самовивози',
  ready:'Готові до видачі',reviews:'Відгуки на перевірці',receipts:'Чеки'
});
const esc=s=>s.replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));

module.exports=function renderOverview(html,enabled){
  if(!enabled)return html;
  const marker='<section id="apanel-overview" aria-labelledby="overview-title" hidden>';
  if(html.split(marker).length!==2||html.split('</head>').length!==2)throw Error('Overview template changed');
  return html.replace(marker,()=>marker.slice(0,-1)+' data-overview-stage4="'+esc(JSON.stringify(approved))+'">')
     .replace('</head>','<script defer src="/admin-preview/overview-model.js"></script><script defer src="/admin-preview/crm-overview-stage4.js"></script></head>');
};
