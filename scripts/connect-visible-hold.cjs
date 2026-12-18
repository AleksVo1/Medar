'use strict';
// Apply narrowly checked replacements to the Vercel checkout, keeping the
// shared design document and the standalone GitHub Pages source unchanged.
module.exports = function connectVisibleHold(swap) {
  const icon='<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 6v6l4 2"/></svg>';
  const timer=(id,heading)=>`<span id="${id}" data-med-hold role="timer" aria-labelledby="${heading}" aria-live="off" hidden>${icon}<time></time></span>`;
  const basketTimer=scope=>`<div data-basket-hold class="mt-3 flex flex-wrap items-center gap-2.5" hidden>
              ${timer(scope+'-hold',scope+'-hold-title')}
              <a hidden class="btn-ink px-5 py-3 rounded-full text-sm font-bold">До оплати</a>
            </div>`;
  for(const [scope,title] of [['cart','Ваш кошик'],['order','Оформлення замовлення']]){
    const heading='<h1 class="display-title text-3xl sm:text-4xl font-extrabold text-[#111113]">'+title+'</h1>';
    swap(heading,heading.replace('<h1 ','<h1 id="'+scope+'-hold-title" ')+'\n          '+basketTimer(scope));
  }
  swap('    function persist() { MedarStore.save(store); updateNavCartCount(); }',
       '    function persist() { window.MedarCardCheckout?.currentBasketHold?.(store.cart); MedarStore.save(store); updateNavCartCount(); }');
  swap('      updateRouteSeo(path, activeProduct);',`      if(path==='/cart' || (path==='/checkout' && checkoutPayment()==='card')){
        window.MedarCardCheckout?.mountBasketHold?.(main.querySelector('[data-basket-hold]'),()=>store.cart);
      }
      updateRouteSeo(path, activeProduct);`);
  swap(`  <style>#checkout-pay-link[hidden]{display:none!important}</style>
`,
       `  <style>#checkout-pay-link[hidden],[data-med-hold][hidden],[data-basket-hold][hidden],[data-basket-hold] a[hidden]{display:none!important}
    [data-med-hold]{display:inline-flex;align-items:center;justify-content:center;gap:.65rem;background:#fff1cd;color:#4c3005;border:1px solid #edcf83;border-radius:999px;padding:.55rem 1.1rem;line-height:1.15;font-weight:800;font-size:clamp(1.65rem,4vw,2.35rem);font-variant-numeric:tabular-nums}</style>
`);
  swap(`    function renderRoute() {
`,
       `    function renderRoute() {
      window.MedarCardCheckout?.stopBasketHold?.();
      window.MedarCardCheckout?.stopHoldClock();
`);
  swap(`    let lastInvoice=null;
`,
       `    let lastInvoice=null, freshlyPrepared=null;
`);
  swap(`        const {url,id}=await (shared?window.MedarCardCheckout.startCatalogCard:window.MedarCardCheckout.start)(pendingCheckout.id,items,carrier,fulfillment,promoCode,expectedDiscountMinor);
        lastInvoice={url,id};
`,
       `        const {url,id,hold:verifiedHold}=await (shared?window.MedarCardCheckout.startCatalogCard:window.MedarCardCheckout.start)(pendingCheckout.id,items,carrier,fulfillment,promoCode,expectedDiscountMinor);
        let remembered=lastInvoice;
        if(!remembered || remembered.id!==id)try{remembered=JSON.parse(sessionStorage.getItem('medar-sandbox-invoice'));}catch{}
        const hold=verifiedHold || (remembered?.id===id?remembered.hold:null);
        lastInvoice={url,id,hold};freshlyPrepared=hold?id:null;
        if(shared && hold)window.MedarCardCheckout.rememberBasketHold(items,store.cart,id,hold);
`);
  swap(`          location.assign(url);
`,
       `          // A timed invoice has its own handoff; the existing payment link
          // opens the hosted form while this Medar tab keeps the original clock.
          if(!hold)location.assign(url);
`);
  swap(`          <h1 class="section-title text-3xl font-extrabold text-[#111113]">Статус оплати</h1>
`,
       `          <h1 class="section-title text-3xl font-extrabold text-[#111113]" id="checkout-result-title">Статус оплати</h1>
          ${timer('checkout-hold','checkout-result-title')}
`);
  swap(`      if(safeLink&&link){link.href=safeLink;link.hidden=false;}
`,
       `      const localHold=!cod && invoice?.id===token ? invoice.hold : null;
      const offerLink=()=>{if(safeLink && link){link.href=safeLink;link.hidden=false;}};
      // Don't briefly resurrect an old payment link on refresh before status is known.
      if(link){link.hidden=true;link.removeAttribute('href');}
      if(safeLink && localHold && freshlyPrepared===token){offerLink();freshlyPrepared=null;}
      window.MedarCardCheckout?.showHoldClock(localHold,link);
`);
  swap(`        const status=await (cod?window.MedarCardCheckout.codStatus(token):window.MedarCardCheckout.status(token));
`,
       `        const detail=cod?{status:await window.MedarCardCheckout.codStatus(token)}:await window.MedarCardCheckout.details(token);
        const {status}=detail;
`);
  swap(`          if(link && status!=='pending') {link.hidden=true;link.removeAttribute('href');}
`,
       `          if(status==='pending'){
            offerLink();
            const hold=detail.hold || localHold;
            window.MedarCardCheckout?.showHoldClock(hold,link);
            if(invoice?.id===token && detail.hold){
              invoice.hold=detail.hold;lastInvoice=invoice;
              try{sessionStorage.setItem('medar-sandbox-invoice',JSON.stringify(invoice));}catch{}
            }
          } else {
            window.MedarCardCheckout?.stopHoldClock();
            if(!cod)window.MedarCardCheckout?.forgetBasketHold(token);
            if(link){link.hidden=true;link.removeAttribute('href');}
            if(!cod && invoice?.id===token){
              if(lastInvoice?.id===token)lastInvoice=null;
              try{if(JSON.parse(sessionStorage.getItem('medar-sandbox-invoice'))?.id===token)sessionStorage.removeItem('medar-sandbox-invoice');}catch{}
            }
          }

`);
};
