'use strict';

const newCopy=Object.freeze({
  composition:'Склад набору',
  capacity:'Можна зібрати',
  addComponent:'Додати складник',
  saved:'Збережено як чернетку. Залишки не змінено.',
  conflict:'Набір змінився. Оновіть картку.'
});
// The owner expressly approved these unchanged shared labels in this placement.
const common=Object.freeze({
 title:'Подарункові набори',drafts:'Набори товарів',add:'Додати',refresh:'Оновити',more:'Далі',
 close:'Закрити',edit:'Редагувати',stock:'Залишок',save:'Зберегти чернетку',quantity:'Кількість',
 remove:'Видалити',search:'Пошук',catalogSku:'Товар / SKU',name:'Назва',retry:'Спробувати ще раз',
 retryHint:'Спробуйте ще раз.',unavailable:'Немає актуальних даних',
 unitPiece:'шт.',unitKg:'кг',unit100g:'100 г'
});
const commonKeys=Object.freeze(['title','drafts','add','refresh','more','close','edit','stock','save','quantity','remove','search','catalogSku','name','retry','retryHint','unavailable','unitPiece','unitKg','unit100g']);
const valid=x=>typeof x==='string'&&x.trim().length>0&&x.length<=150;
const esc=s=>s.replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));

module.exports=function renderGifts(html,enabled,shared=common){
  if(!enabled||!commonKeys.every(k=>valid(shared[k])))return html;
  const c=Object.fromEntries(commonKeys.map(k=>[k,shared[k]]));
  function patch(from,to){
    if(!html.includes(from)||html.indexOf(from)!==html.lastIndexOf(from))throw Error('Gift draft panel template changed');
    html=html.replace(from,()=>to);
  }
  const tab='id="atab-bom" type="button" class="ms-row" aria-controls="apanel-inv"';
  patch(tab,tab.replace('apanel-inv','apanel-gifts'));
  const toolbar='const hideToolbar = showCustomers || showOverview || showBlog || showComments || showSettings || showCrmOrders;';
  patch(toolbar,toolbar.slice(0,-1)+" || adminUi.tab === 'bom';");
  const inv="const showInv = adminUi.tab === 'inv' || adminUi.tab === 'bom';";
  patch(inv,"const showInv = adminUi.tab === 'inv';\n      document.getElementById('apanel-gifts').hidden = adminUi.tab !== 'bom';");
  const marker='<!-- PANEL 3: FULLSCREEN POS -->';
  patch(marker,`<section id="apanel-gifts" aria-labelledby="mg-title" hidden data-gift-labels="${esc(JSON.stringify({...c,...newCopy}))}">
    <header class="mg-head">
      <h1 id="mg-title">${esc(c.title)}</h1>
      <div class="mg-actions"><button type="button" data-new class="btn-amber" hidden>${esc(c.add)}</button>
      <button type="button" data-refresh>${esc(c.refresh)}</button></div>
    </header>
    <p role="status" data-feedback></p>
    <div class="mg-grid">
      <section class="mg-card" aria-labelledby="mg-list-title">
        <h2 id="mg-list-title">${esc(c.drafts)}</h2>
        <p role="status" data-list-state></p>
        <ul data-list></ul>
        <button type="button" data-more hidden>${esc(c.more)}</button>
      </section>
      <section class="mg-card" data-detail hidden></section>
    </div>
  </section>
  ${marker}`);
  patch('</head>','<link rel="stylesheet" href="/admin-preview/crm-gifts-stage3.css?v=builder-5"><script defer src="/admin-preview/gift-draft-model.js"></script><script defer src="/admin-preview/crm-gifts-stage3.js?v=builder-6"></script></head>');
  return html;
};
module.exports.commonKeys=commonKeys;
