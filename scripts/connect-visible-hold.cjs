'use strict';
// Apply narrowly checked replacements to the Vercel checkout, keeping the
// shared design document and the standalone GitHub Pages source unchanged.
module.exports = function connectVisibleHold(swap) {
  const icon='<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 6v6l4 2"/></svg>';
  const infoText='Товари зарезервовано на 15 хвилин. Після завершення строку товари видаляються з кошика та повертаються у вільний залишок.';
  const infoBtn=`<span class="medar-hold-info"><button type="button" class="medar-hold-info__btn" aria-label="${infoText}" onclick="const t=this.nextElementSibling;if(t)t.toggleAttribute('data-open')">i</button><span class="medar-hold-info__tip" role="tooltip">${infoText}</span></span>`;
  const timer=(id,heading)=>`<span id="${id}" data-med-hold role="timer" aria-labelledby="${heading}" aria-live="off" hidden>${icon}<time></time></span>`;
  const basketTimer=scope=>`<div data-basket-hold class="mt-2 inline-flex flex-wrap items-center gap-2" hidden>
              ${timer(scope+'-hold',scope+'-hold-title')}${infoBtn}
              <a hidden class="btn-ink px-3.5 py-1.5 rounded-full text-xs font-bold">До оплати</a>
              <button type="button" data-draft-renew hidden class="btn-glass px-3.5 py-1.5 rounded-full text-xs font-bold">Оновити</button>
            </div>`;
  for(const [scope,title] of [['cart','Ваш кошик'],['order','Оформлення замовлення']]){
    const heading='<h1 class="display-title text-3xl sm:text-4xl font-extrabold text-[#111113]">'+title+'</h1>';
    swap(heading,heading.replace('<h1 ','<h1 id="'+scope+'-hold-title" ')+'\n          '+basketTimer(scope));
  }
  swap('    let store = MedarStore.load();', `    let store = MedarStore.load();
    window.MedarDraftHold?.watchExpiry(()=>store.cart,()=>{
      store.cart=[];persist();
      if(typeof toast==='function')toast('Резерв завершився. Товари повернено у вільний залишок.','warn');
      renderRoute();
    });`);
  swap('    function persist() { MedarStore.save(store); updateNavCartCount(); }',
       '    function persist() { window.MedarDraftHold?.cartChanged(store.cart); window.MedarCardCheckout?.currentBasketHold?.(store.cart); MedarStore.save(store); updateNavCartCount(); }');
  swap('      updateRouteSeo(path, activeProduct);',`      if(path==='/cart' || path==='/checkout'){
        const slot=main.querySelector('[data-basket-hold]'),svc=window.MedarCardCheckout;
        const onHoldExpire=()=>{
          if(!store.cart.length)return;
          store.cart=[];persist();
          if(typeof toast==='function')toast('Резерв завершився. Товари повернено у вільний залишок.','warn');
          renderRoute();
        };
        if(svc?.currentBasketHold(store.cart)){
          if(path==='/cart' || checkoutPayment()==='card')svc.mountBasketHold(slot,()=>store.cart);
        }else if(slot && sharedCartKind()==='shared' && svc){
          stopDraftUi=window.MedarDraftHold?.mount(slot,()=>store.cart,svc.showHoldClock,svc.stopHoldClock,renderPaymentControls,onHoldExpire);
        }
      }
      updateRouteSeo(path, activeProduct);`);
  swap(`  <style>#checkout-pay-link[hidden]{display:none!important}</style>
`,
       `  <style>#checkout-pay-link[hidden],[data-med-hold][hidden],[data-basket-hold][hidden],[data-basket-hold] a[hidden],[data-draft-renew][hidden]{display:none!important}
    [data-med-hold]{display:inline-flex;align-items:center;justify-content:center;gap:5px;background:#fffbeb;color:#92400e;border:1px solid #fde68a;border-radius:999px;padding:4px 10px;line-height:1.15;font-weight:700;font-size:12.5px;font-variant-numeric:tabular-nums;white-space:nowrap}
    #checkout-hold[data-med-hold]{padding:6px 13px;font-size:14px;gap:6px}
    .medar-hold-info{position:relative;display:inline-flex;align-items:center}
    .medar-hold-info__btn{width:19px;height:19px;border-radius:999px;border:1px solid #d6d3d1;background:#fff;color:#78716c;font-size:11px;font-weight:800;line-height:1;display:inline-flex;align-items:center;justify-content:center;cursor:pointer;padding:0;transition:border-color .15s,color .15s}
    .medar-hold-info__btn:hover,.medar-hold-info__btn:focus-visible{border-color:#b45309;color:#92400e;outline:none}
    .medar-hold-info__tip{display:none;position:absolute;left:0;top:calc(100% + 6px);z-index:50;width:min(260px,78vw);padding:8px 10px;border-radius:10px;background:#1c1917;color:#fafaf9;font-size:11.5px;font-weight:500;line-height:1.45;box-shadow:0 10px 24px -8px rgba(0,0,0,.35)}
    .medar-hold-info:hover .medar-hold-info__tip,.medar-hold-info__btn:focus-visible+.medar-hold-info__tip,.medar-hold-info__tip[data-open]{display:block}</style>
`);
  swap('    let lastInvoice=null;', '    let lastInvoice=null, freshlyPrepared=null, stopDraftUi;');
  swap(`    function renderRoute() {
`,
       `    function renderRoute() {
      stopDraftUi?.();stopDraftUi=undefined;
      window.MedarCardCheckout?.stopBasketHold?.();
      window.MedarCardCheckout?.stopHoldClock();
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
  swap(`            <h1 id="checkout-result-title">Дякуємо! Замовлення оформлено</h1>
`,
       `            <h1 id="checkout-result-title">Дякуємо! Замовлення оформлено</h1>
          ${timer('checkout-hold','checkout-result-title')}
`);
  swap('id="checkout-pay-link" hidden target="_blank"','id="checkout-pay-link" hidden');
  swap('      if(reload)reload.onclick=()=>void refreshCheckoutResult(token,cod);\n','');
  swap('      const safeLink=!cod',`      // A provider return uses this order's same-tab receipt token.
      // It never confirms payment; the status API still verifies the result.
      if(!token && !cod && /^rz_[A-Za-z0-9_-]{43}$/.test(invoice?.id||'') && window.MedarCardCheckout?.hosted(invoice.url)){
        token=invoice.id;
        history.replaceState(null,'',routeHref('/order-success?payment='+encodeURIComponent(token)));
      }
      if(reload)reload.onclick=()=>void refreshCheckoutResult(token,cod);
      const safeLink=!cod`);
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
  swap("      const c=ui.checkout;\n      if (!store.cart.length", `      const c=ui.checkout, draftId=window.MedarDraftHold?.canUse(store.cart);
      if (!store.cart.length`);
  swap('(!isShared(it.prodId)||canRequest(getP(it.prodId),it.vIdx,it.qty))',
       '(!isShared(it.prodId)||draftId||canRequest(getP(it.prodId),it.vIdx,it.qty))');
  swap("      const cod=payment==='cod';\n      const fulfillment=", `      const cod=payment==='cod';
      const draft=shared?window.MedarDraftHold:null,draftId=draft?.canUse(store.cart);
      if(draft?.restrict(store.cart) && !draftId)return;
      const fulfillment=`);
  swap('JSON.stringify([payment,carrier,items,fulfillment,promoCode,expectedDiscountMinor])',
       'JSON.stringify(draftId?[payment,carrier,items,fulfillment,promoCode,expectedDiscountMinor,draftId]:[payment,carrier,items,fulfillment,promoCode,expectedDiscountMinor])');
  swap("      renderPaymentControls(cod?'Зберігаємо замовлення…':'Готуємо рахунок…');",
       `      draft?.begin(draftId);
      renderPaymentControls(cod?'Зберігаємо замовлення…':'Готуємо рахунок…');`);
  for(const command of ['startCatalog:window.MedarCardCheckout.startCod','startCatalogCard:window.MedarCardCheckout.start']){
    const anchor=command+')(pendingCheckout.id,items,carrier,fulfillment,promoCode,expectedDiscountMinor);';
    swap(anchor,anchor.replace('expectedDiscountMinor);','expectedDiscountMinor,draftId);'));
  }
  swap("          paymentBusy=false;\n          if(parseRoute().path==='/checkout')navigateToRoute(",
       `          paymentBusy=false;
          draft?.end(true,draftId);
          if(parseRoute().path==='/checkout')navigateToRoute(`);
  swap('        lastInvoice={url,id,hold};freshlyPrepared=hold?id:null;',
       '        draft?.end(true,draftId);lastInvoice={url,id,hold};freshlyPrepared=hold?id:null;');
  swap("      } catch (err) {\n        paymentBusy=false;",
       "      } catch (err) {\n        draft?.end(false,draftId);paymentBusy=false;");
};
