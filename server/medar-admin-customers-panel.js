'use strict';
const by='<!-- customer-directory-mount -->';
const begin='<details id="crm-customers"';
const bounded=s=>typeof s==='string'&&s.trim()&&s.length<=140;
const copyKeys=['manual','notes','addNote','conflict'];
// Approved customer copy; an incomplete injected catalog leaves the existing directory intact.
const approved=Object.freeze({
 manual:'Додані вручну',
 notes:'Внутрішні нотатки',
 addNote:'Додати нотатку',
 conflict:'Запис змінився. Оновіть картку.'
});
module.exports=function stage2Customers(html,enabled,messages=approved){
 if(!enabled||!copyKeys.every(k=>bounded(messages[k])))return html;
 const esc=x=>x.replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
 const headerAction='<!-- customer-header-action -->';
 const hasHeaderAction=html.includes(headerAction);
 const newCustomer='<button id="customer-new" type="button" data-new hidden><svg class="ms-icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M12 5v14M5 12h14"/></svg><span>Новий клієнт</span></button>';
 if(hasHeaderAction)html=html.replace(headerAction,newCustomer);
 const dir=`<section id="s2-directory" data-label-manual="${esc(messages.manual)}" data-label-notes="${esc(messages.notes)}" data-label-note="${esc(messages.addNote)}" data-label-conflict="${esc(messages.conflict)}" aria-label="Клієнти">
    <div class="s2-tools">

    <div role="group" aria-label="Клієнти"><button type="button" data-source="pickup" aria-pressed="true">Самовивіз</button> <button type="button" data-source="manual" aria-pressed="false">${esc(messages.manual)}</button></div>
    ${hasHeaderAction?'':'<button type="button" data-new hidden>Новий клієнт</button>'}<button type="button" data-refresh>Оновити</button></div>
    <div class="s2-columns"><div class="mc-directory"><form data-search><label class="mc-search"><span class="mc-sr">Пошук</span><input type="search" placeholder="Ім’я або телефон…" maxlength="120" autocomplete="off"></label><button>Пошук</button></form><p role="status" data-list-status></p><div data-list></div><button type="button" data-more hidden>Далі</button></div>
    <p class="mc-placeholder">Оберіть клієнта зі списку</p><section data-card hidden></section></div></section>`;
 html=html.replace(/<script defer src="\/admin-preview\/crm-customers\.js(?:\?v=[^"]*)?"><\/script>/,'');
 const anchor=html.indexOf(begin);
 if(anchor>=0){
  const summaryEnd=html.indexOf('</summary>',anchor);if(summaryEnd<0)throw Error('customer summary changed');
  const from=summaryEnd+10, inbox=html.indexOf('<details id="crm-contact-inbox">',from),end=html.indexOf('</details>',from);
  const finish=inbox>=0&&inbox<end?inbox:end;if(finish<0)throw Error('customer section changed');
  html=html.slice(0,from)+'\n'+dir+'\n'+html.slice(finish);
 }else{
  if(!html.includes(by))throw Error('customer mount changed');
  html=html.replace(by,'<details id="crm-customers" class="mci-standalone"><summary>Клієнти</summary>'+dir+'</details>');
 }
 if(!html.includes('/admin-preview/customer-profile.js?'))html=html.replace('</head>','<script defer src="/admin-preview/customer-profile.js?v=1"></script></head>');
 return html.replace('</head>','<link rel="stylesheet" href="/admin-preview/crm-customers-stage2.css?v=customer-profile-4"><script defer src="/admin-preview/crm-customers-stage2.js?v=customer-profile-4"></script></head>');
};
