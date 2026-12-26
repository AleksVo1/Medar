(() => {
  'use strict';
  const paymentUrl = '/api/medar-checkout';
  const states = new Set(['pending','paid','failed','expired','reversed']);
  const tokenPattern = /^[A-Za-z0-9_-]{20,128}$/;
  function hosted(value) {
    if(typeof value!=='string' || value.length>2048 || !value.startsWith('https://pay.rozetkapay.com/') ||
       /[\u0000-\u0020\u007f\\#]/.test(value))return '';
    try{
      const url=new URL(value);
      return url.origin==='https://pay.rozetkapay.com' && !url.username && !url.password && url.pathname.length>1 && !url.pathname.startsWith('//') ? value : '';
    }catch{return '';}
  }
  async function request(query, body, endpoint=paymentUrl) {
    const response=await fetch(endpoint+'?'+new URLSearchParams(query),{
      cache:'no-store',mode:'same-origin',credentials:'same-origin',redirect:'error',
      signal:AbortSignal.timeout(12000),
      ...(body?{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)}:{})
    });
    if(!response.ok) {
      const cause=(await response.json().catch(()=>null))?.error;
      if(response.status===429)throw Error('rate_limit');
      if(cause==='invalid'||cause==='unsupported_carrier'||cause==='unsupported_item')throw Error(cause);
      if(cause==='insufficient_stock' || cause==='invalid_promo' || cause==='conflict') throw Error(cause);
      throw Error('payment unavailable');
    }
    return response.json();
  }
  async function availability() {
    const data=await request({action:'availability'});
    return data?.available===true && data.mode==='sandbox';
  }
  // The DB sets the cutoff. Anchor it to the server sample rather than assuming
  // the device clock is correct, and persist the anchor, never a new duration.
  function holdWindow(data) {
    if(typeof data?.deadline!=='string'||typeof data.serverNow!=='string')return null;
    const deadline=Date.parse(data.deadline),server=Date.parse(data.serverNow);
    if(!Number.isFinite(deadline)||!Number.isFinite(server)||deadline-server>900000)return null;
    return {deadline,localEnd:Date.now()+Math.max(0,deadline-server)};
  }
  async function start(requestId,items,carrier,fulfillment,promoCode,expectedDiscountMinor,draftId,action='start') {
    const data=await request({action},{requestId,items,carrier,fulfillment,promoCode,expectedDiscountMinor,...(draftId?{draftId}:{})});
    const url=hosted(data?.url);
    if(!url || !tokenPattern.test(data?.id||'') || data.mode!=='sandbox' || data.status!=='pending')throw Error('payment link unavailable');
    return {url,id:data.id,hold:holdWindow(data)};
  }
  async function details(id) {
    if(!tokenPattern.test(id||''))throw Error('invalid payment reference');
    const data=await request({action:'status',id});
    if(data?.mode!=='sandbox'||!states.has(data.status))throw Error('invalid payment status');
    return {status:data.status,hold:data.status==='pending'?holdWindow(data):null};
  }
  const status=async id=>(await details(id)).status;
  const codUrl='/api/medar-cod';
  const startCatalogCard=(...args)=>start(args[0],args[1],args[2],args[3],args[4],args[5],args[6],'catalog-start');
  async function catalogCardAvailability(){ const data=await request({action:'catalog-availability'}); return data?.available===true && data.mode==='sandbox'; }
  async function codAvailability(){
    const data=await request({action:'availability'},undefined,codUrl);
    return data?.available===true && data.mode==='sandbox';
  }
  let pickupReady=false,deliveryReady=false,pickupCrm=false,checkedAt=0,lastPickup=null;
  let pickupStock=null,stockRequest=null,stockAt=0,stockFailed=false,uncertain='';
  const uncertainKey='medar-pickup-attempt';
  function uncertainPickup(){try{return sessionStorage.getItem(uncertainKey)||uncertain;}catch{return uncertain;}}
  function rememberAttempt(value){uncertain=value;try{if(value)sessionStorage.setItem(uncertainKey,value);else sessionStorage.removeItem(uncertainKey);}catch{}}
  async function refreshPickupStock(force=false){
    if(!pickupCrm || (!pickupReady&&!deliveryReady))return;
    if(stockRequest)return stockRequest;
    if(!force && Date.now()-stockAt<15000)return;
    stockRequest=(async()=>{
      try{
        const data=await request({action:'pickup-stock'},undefined,codUrl);
        if(!Array.isArray(data?.adjustments))throw Error('stock unavailable');
        const latest=new Map();for(const r of data.adjustments){
          if(!r || typeof r.productId!=='string' || !Number.isSafeInteger(r.availableUnits) || r.availableUnits<0 || latest.has(r.productId))throw Error('stock unavailable');
          latest.set(r.productId,r.availableUnits);
        }
        pickupStock=latest;stockFailed=false;
      }catch{pickupStock=null;stockFailed=true;}
      finally{stockAt=Date.now();stockRequest=null;}
    })();
    return stockRequest;
  }
  function pickupAdvice(items){
    if(!pickupCrm)return 'ok';
    if(!pickupStock)return stockFailed?'unavailable':'loading';
    const counts=new Map();
    for(const row of items||[])counts.set(row.productId,(counts.get(row.productId)||0)+row.quantity);
    for(const [id,n] of counts)if(pickupStock.has(id) && n>pickupStock.get(id))return 'low';
    return 'ok';
  }
  const receiptKey="medar-pickup-receipt";
  function pickupNumber(id) {
    let value=lastPickup;
    if(!value || value.id!==id)try{value=JSON.parse(sessionStorage.getItem(receiptKey));}catch{}
    return value?.id===id && /^M-[0-9]{1,18}$/.test(value.number) ? value.number : "";
  }
  async function catalogAvailability() {
    pickupReady=false;
    const data=await request({action:'catalog-availability'},undefined,codUrl);
    pickupCrm=data?.pickupCrm===true;
    deliveryReady=data?.available===true&&data.mode==='sandbox'&&(!pickupCrm||data.deliveryAvailable===true);
    pickupReady=data?.available===true && data.mode==='sandbox' && (!pickupCrm || data.pickupAvailable===true);
    checkedAt=Date.now();
    return data?.available===true && data.mode==='sandbox';
  }
  async function startCatalog(requestId,items,carrier,fulfillment,promoCode,expectedDiscountMinor,draftId) {
    const crm=pickupCrm;
    if(crm && !(carrier==='pickup'?pickupReady:deliveryReady))throw Error('order unavailable');
    // Recovery of one submitted request must still work when it consumed the last unit.
    if(crm && !draftId && uncertainPickup()!==requestId){
      await refreshPickupStock();
      const advice=pickupAdvice(items);
      if(advice!=='ok')throw Error(advice==='low'?'insufficient_stock':'order unavailable');
    }
    if(crm)rememberAttempt(requestId);
    let data;
    try{data=await request({action:'catalog-start'},{requestId,items,carrier,fulfillment,promoCode,expectedDiscountMinor,...(draftId?{draftId}:{})},codUrl);}
    catch(e){if(crm && ['insufficient_stock','invalid_promo'].includes(e.message)){rememberAttempt('');stockAt=0;
      if(e.message==='insufficient_stock')await refreshPickupStock(true);
    }throw e;}
    if(!tokenPattern.test(data?.id||'') || data.mode!=='sandbox' || data.status!=='unpaid')throw Error('order unavailable');
    if(pickupCrm || Object.hasOwn(data,'orderNumber')){
      if(!/^M-[0-9]{1,18}$/.test(data.orderNumber || ''))throw Error('order unavailable');
      lastPickup={id:data.id,number:data.orderNumber};
      try{sessionStorage.setItem(receiptKey,JSON.stringify(lastPickup));}catch{}
    }
    if(crm){rememberAttempt('');stockAt=0;}
    return data.id;
  }
  async function startCod(requestId,items,carrier,fulfillment,promoCode,expectedDiscountMinor){
    const data=await request({action:'start'},{requestId,items,carrier,fulfillment,promoCode,expectedDiscountMinor},codUrl);
    if(!tokenPattern.test(data?.id||'') || data.mode!=='sandbox' || data.status!=='unpaid')throw Error('order unavailable');
    return data.id;
  }
  async function codStatus(id){
    if(!tokenPattern.test(id||''))throw Error('invalid order reference');
    const data=await request({action:'status',id},undefined,codUrl);
    if(data?.mode!=='sandbox'||data.status!=='unpaid')throw Error('invalid order status');
    return 'unpaid';
  }
  let stopHoldClock=()=>{};
  function showHoldClock(hold,link,badge=document.getElementById('checkout-hold'),onExpire){
    stopHoldClock();
    if(!badge || !Number.isFinite(hold?.localEnd) || !Number.isFinite(hold.deadline))return;
    const time=badge.querySelector('time');
    let interval;
    const remaining=()=>Math.max(0,Math.min(900,Math.ceil((hold.localEnd-Date.now())/1000)));
    function disable(){if(link){link.hidden=true;link.removeAttribute('href');}}
    const guard=event=>{if(remaining()===0){event.preventDefault();disable();onExpire?.();}};
    const tick=()=>{
      if(!badge.isConnected){cleanup();return;}
      const seconds=remaining();
      time.textContent=String(Math.floor(seconds/60)).padStart(2,'0')+':'+String(seconds%60).padStart(2,'0');
      time.dateTime='PT'+seconds+'S';
      if(!seconds){disable();clearInterval(interval);onExpire?.();}
    };
    function cleanup(){
      if(stopHoldClock===cleanup)stopHoldClock=()=>{};
      clearInterval(interval);
      document.removeEventListener('visibilitychange',tick);
      window.removeEventListener('pageshow',tick);
      link?.removeEventListener('click',guard);
      badge.hidden=true;
    }
    badge.hidden=false;
    interval=setInterval(tick,250);
    document.addEventListener('visibilitychange',tick);window.addEventListener('pageshow',tick);
    link?.addEventListener('click',guard);stopHoldClock=cleanup;tick();
  }

  // Only the exact cart that produced a verified timed receipt owns its badge.
  // Keep this association separate from the receipt's hosted URL and any contact data.
  const basketHoldKey='medar-basket-hold';
  let savedBasketHold=null,stopBasketHold=()=>{};
  function basketSnapshot(items){
    if(!Array.isArray(items) || !items.length || items.length>20)return '';
    const lines=[];
    for(const item of items){
      if(!item || typeof item!=='object')return '';
      const fromCart=item.type==='prod';
      if('type' in item && !fromCart)return '';
      const id=fromCart?item.prodId:item.productId,variant=fromCart?item.vIdx:item.variantIndex,qty=fromCart?item.qty:item.quantity;
      if(typeof id!=='string' || !/^[A-Za-z0-9][A-Za-z0-9_-]{0,95}$/.test(id) ||
        !Number.isInteger(variant) || variant<0 || variant>99 || !Number.isInteger(qty) || qty<1 || qty>99)return '';
      lines.push([id,variant,qty]);
    }
    return JSON.stringify(lines.sort((x,y)=>x[0]<y[0]?-1:x[0]>y[0]?1:x[1]-y[1]));
  }
  function writeBasketHold(value){
    savedBasketHold=value;
    try{if(value)sessionStorage.setItem(basketHoldKey,JSON.stringify(value));else sessionStorage.removeItem(basketHoldKey);}catch{}
  }
  function readBasketHold(){
    try{return savedBasketHold ?? JSON.parse(sessionStorage.getItem(basketHoldKey));}
    catch{return savedBasketHold;}
  }
  function forgetBasketHold(id){
    if(readBasketHold()?.id===id)writeBasketHold(null);
  }
  function currentBasketHold(items){
    const row=readBasketHold(), snapshot=basketSnapshot(items);
    if(!row)return null;
    const remaining=row.localEnd-Date.now();
    if(!tokenPattern.test(row.id||'') || !Number.isFinite(row.deadline) || !Number.isFinite(row.localEnd) ||
       remaining<=0 || remaining>900000 || !snapshot || row.snapshot!==snapshot) {
      writeBasketHold(null);return null;
    }
    return row;
  }
  function rememberBasketHold(items,cart,id,hold){
    const snapshot=basketSnapshot(items);
    if(!snapshot || snapshot!==basketSnapshot(cart) || !tokenPattern.test(id||'') ||
       !Number.isFinite(hold?.deadline) || !Number.isFinite(hold.localEnd) || hold.localEnd<=Date.now())return;
    writeBasketHold({snapshot,id,deadline:hold.deadline,localEnd:hold.localEnd});
  }
  function mountBasketHold(container,getCart){
    stopBasketHold();
    const active=currentBasketHold(getCart()),badge=container?.querySelector('[role="timer"]'),link=container?.querySelector('a');
    if(!active || !badge || !link)return;
    let stopped=false,checking=false,lastCheck=-Infinity,interval;
    const reconcile=async()=>{
      if(stopped || checking || document.hidden || Date.now()-lastCheck<10000)return;
      if(currentBasketHold(getCart())?.id!==active.id){close();return;}
      lastCheck=Date.now();checking=true;
      try{
        const detail=await details(active.id);
        if(stopped || !container.isConnected)return;
        const current=currentBasketHold(getCart());
        if(current?.id!==active.id || detail.status!=='pending'){forgetBasketHold(active.id);close();return;}
        // A status read may recalibrate against server time but can never
        // substitute an invoice with a later deadline.
        const hold=detail.hold?.deadline===current.deadline && detail.hold.localEnd<current.localEnd?detail.hold:current;
        if(hold.localEnd<=Date.now()){forgetBasketHold(active.id);close();return;}
        if(hold===detail.hold)writeBasketHold({...current,localEnd:hold.localEnd});
        link.href='#/order-success?payment='+encodeURIComponent(active.id);
        link.hidden=false;container.hidden=false;
        showHoldClock(hold,link,badge,()=>{forgetBasketHold(active.id);close();});
      }catch{}finally{checking=false;}
    };
    function close(){
      stopped=true;clearInterval(interval);
      window.removeEventListener('focus',reconcile);window.removeEventListener('pageshow',reconcile);
      document.removeEventListener('visibilitychange',reconcile);
      stopHoldClock();
      container.hidden=true;link.hidden=true;link.removeAttribute('href');
      if(stopBasketHold===close)stopBasketHold=()=>{};
    }
    stopBasketHold=close;
    interval=setInterval(reconcile,30000);
    window.addEventListener('focus',reconcile);window.addEventListener('pageshow',reconcile);
    document.addEventListener('visibilitychange',reconcile);
    void reconcile();
  }
  window.MedarCardCheckout=Object.freeze({availability,start,status,details,showHoldClock,stopHoldClock:()=>stopHoldClock(),mountBasketHold,stopBasketHold:()=>stopBasketHold(),rememberBasketHold,currentBasketHold,forgetBasketHold,hosted,catalogCardAvailability,startCatalogCard,codAvailability,startCod,codStatus,catalogAvailability,startCatalog,pickupReady:()=>pickupReady,carrierReady:carrier=>carrier==='pickup'?pickupReady:deliveryReady,catalogFresh:()=>Date.now()-checkedAt<30000,pickupNumber,refreshPickupStock,pickupAdvice,uncertainPickup});
})();

// Delivery and contact inputs are confined to the sandbox storefront.
(() => {
  'use strict';
  function initialize() {
    if(typeof ui==='undefined'||!ui.checkout||!document.getElementById('app-main'))return;
    Object.assign(ui.checkout,{npCity:'',npCityRef:'',npBranch:'',upCity:'',upCityId:'',upIndex:'',upBranch:'',contactName:'',contactPhone:''});
    let npPointVersion=0;
    renderNpCityDropdownHtml = function() {
      const opts = ui.ddList.npCities.map(c => ({ title: c.name, sub: c.sub, selected: c.name === ui.checkout.npCity }));
      return searchableApiDropdownHtml('np-city', ui.checkout.npCity, ui.ddQuery.npCity, 'Оберіть місто', ui.ddLoading.npCities, ui.ddSource.npCities, opts, 'onNpCitySearch', 'pickNpCity');
    };
    renderNpPointDropdownHtml = function() {
      const ph = !ui.checkout.npCityRef ? 'Спочатку оберіть місто' : ui.checkout.npType === 'postomat' ? 'Пошук поштомату за № або вулицею...' : ui.checkout.npType === 'courier' ? 'Пошук вулиці в місті...' : 'Пошук відділення за № або адресою...';
      const opts = ui.ddList.npPoints.map(p => ({ title: p.label, sub: p.sub, selected: p.label === ui.checkout.npBranch }));
      return searchableApiDropdownHtml('np-point', ui.checkout.npBranch, ui.ddQuery.npPoint, ph, ui.ddLoading.npPoints, ui.ddSource.npPoints, opts, 'onNpPointSearch', 'pickNpPoint');
    };
    renderUpCityDropdownHtml = function() {
      const opts = ui.ddList.upCities.map(c => ({ title: c.name, sub: c.sub, selected: c.name === ui.checkout.upCity }));
      return searchableApiDropdownHtml('up-city', ui.checkout.upCity, ui.ddQuery.upCity, 'Оберіть населений пункт', ui.ddLoading.upCities, ui.ddSource.upCities, opts, 'onUpCitySearch', 'pickUpCity');
    };
    renderUpBranchDropdownHtml = function() {
      const opts = ui.ddList.upBranches.map(b => ({ title: b.label, sub: 'Індекс: ' + b.index, selected: b.label === ui.checkout.upBranch }));
      return searchableApiDropdownHtml('up-branch', ui.checkout.upBranch, ui.ddQuery.upBranch, 'Пошук за індексом або вулицею...', ui.ddLoading.upBranches, ui.ddSource.upBranches, opts, 'onUpBranchSearch', 'pickUpBranch');
    };

    hydrateDeliveryLists = async function() {
      if (ui.checkout.carrier === 'novaposhta') {
        const [cRes, pRes] = await Promise.all([
          MedarDeliveryAPI.searchNpCities(''),
          ui.checkout.npCityRef ? MedarDeliveryAPI.searchNpPoints(ui.checkout.npCityRef, ui.checkout.npCity, ui.checkout.npType, '') : Promise.resolve({items:[],source:''})
        ]);
        ui.ddList.npCities = cRes.items; ui.ddSource.npCities = cRes.source;
        ui.ddList.npPoints = pRes.items; ui.ddSource.npPoints = pRes.source;
        if (ui.openDd === null) {
          refreshCheckoutDd('np-city', renderNpCityDropdownHtml());
          refreshCheckoutDd('np-point', renderNpPointDropdownHtml());
        }
      } else if (ui.checkout.carrier === 'ukrposhta') {
        await Promise.all([
          !ui.ddLoading.upCities && loadUpOptions('upCities', ui.ddQuery.upCity),
          !ui.ddLoading.upBranches && ui.checkout.upCityId && loadUpOptions('upBranches', ui.ddQuery.upBranch)
        ]);
      }
    };

    let npCityTimer=null,npPointTimer=null,npCityVersion=0;
    onNpCitySearch = function(q) {
      ui.ddQuery.npCity = q;
      const version=++npCityVersion;
      clearTimeout(npCityTimer);
      npCityTimer = setTimeout(async () => {
        ui.ddLoading.npCities = true;
        refreshCheckoutDd('np-city', renderNpCityDropdownHtml());
        const res = await MedarDeliveryAPI.searchNpCities(q);
        if(version!==npCityVersion || ui.checkout.carrier!=='novaposhta')return;
        ui.ddList.npCities = res.items; ui.ddSource.npCities = res.source; ui.ddLoading.npCities = false;
        refreshCheckoutDd('np-city', renderNpCityDropdownHtml());
      }, 180);
    };

    onNpPointSearch = function(q) {
      if(!ui.checkout.npCityRef)return;
      ui.ddQuery.npPoint = q;
      const version=++npPointVersion;
      clearTimeout(npPointTimer);
      npPointTimer = setTimeout(async () => {
        ui.ddLoading.npPoints = true;
        refreshCheckoutDd('np-point', renderNpPointDropdownHtml());
        const res = await MedarDeliveryAPI.searchNpPoints(ui.checkout.npCityRef, ui.checkout.npCity, ui.checkout.npType, q);
        if(version!==npPointVersion || ui.checkout.carrier!=='novaposhta')return;
        ui.ddList.npPoints = res.items; ui.ddSource.npPoints = res.source; ui.ddLoading.npPoints = false;
        refreshCheckoutDd('np-point', renderNpPointDropdownHtml());
      }, 180);
    };

    // Initial loads, city changes and typed searches share one generation per picker.
    cancelUpRequest = function(key) {
      clearTimeout(upRequests[key].timer);
      upRequests[key].version++;
      ui.ddLoading[key] = false;
    };

    setUpBranch = function(branch) {
      ui.checkout.upBranch = branch?.label || '';
      ui.checkout.upIndex = branch?.index || '';
      const input = document.getElementById('up-index-input');
      if (input) input.value = ui.checkout.upIndex;
    };

    loadUpOptions = function(key, q, delay = 0) {
      const cities = key === 'upCities';
      const queryKey = cities ? 'upCity' : 'upBranch';
      const refresh = () => cities
        ? refreshCheckoutDd('up-city', renderUpCityDropdownHtml())
        : refreshCheckoutDd('up-branch', renderUpBranchDropdownHtml());
      const { upCityId, upCity } = ui.checkout;
      cancelUpRequest(key);
      const version = upRequests[key].version;
      if (ui.ddQuery[queryKey] !== q) ui.ddList[key] = [];
      ui.ddQuery[queryKey] = q;
      ui.ddLoading[key] = true;
      refresh();

      async function run() {
        const response = cities
          ? await MedarDeliveryAPI.searchUpCities(q)
          : await MedarDeliveryAPI.searchUpBranches(upCityId, upCity, q);
        if (version !== upRequests[key].version || ui.checkout.carrier !== 'ukrposhta') return;
        ui.ddList[key] = response.items;
        ui.ddSource[key] = response.source;
        ui.ddLoading[key] = false;
        refresh();
      }
      if (delay) upRequests[key].timer = setTimeout(run, delay);
      else return run();
    };

    onUpCitySearch = function(q) { loadUpOptions('upCities', q, 180); }
    onUpBranchSearch = function(q) { loadUpOptions('upBranches', q, 180); }
    onUpIndexInput = function(input) {
      input.value = input.value.replace(/\D/g, '').slice(0, 5);
      if (input.value === ui.checkout.upIndex) return;
      ui.checkout.upBranch = '';
      ui.checkout.upIndex = input.value;
      onUpBranchSearch(input.value);
    };

    pickNpCity = async function(idx) {
      const city = ui.ddList.npCities[idx];
      if (!city) return;
      const version=++npPointVersion;
      ui.checkout.step=1; ui.checkout.building='';
      ui.checkout.npBranch = '';
      ui.ddList.npPoints = [];
      ui.checkout.npCity = city.name;
      ui.checkout.npCityRef = city.ref;
      ui.ddQuery.npCity = '';
      ui.ddQuery.npPoint = '';
      ui.openDd = null;
      ui.ddLoading.npPoints = true;
      refreshCheckoutDd('np-city', renderNpCityDropdownHtml());
      refreshCheckoutDd('np-point', renderNpPointDropdownHtml());
      sync();
      const pRes = await MedarDeliveryAPI.searchNpPoints(city.ref, city.name, ui.checkout.npType, '');
      if(version!==npPointVersion)return;
      ui.ddList.npPoints = pRes.items; ui.ddSource.npPoints = pRes.source; ui.ddLoading.npPoints = false;
      refreshCheckoutDd('np-point', renderNpPointDropdownHtml());
    };

    pickNpPoint = function(idx) {
      const pt = ui.ddList.npPoints[idx];
      if (!pt) return;
      ui.checkout.npBranch = pt.label;
      ui.openDd = null;
      refreshCheckoutDd('np-point', renderNpPointDropdownHtml());
      sync();
      document.querySelector('[data-dd-wrap="np-point"] > button')?.focus({preventScroll:true});
    };

    switchNpType = function(npType) {
      if(ui.checkout.npType===npType)return;
      npPointVersion++;
      ui.checkout.step=1; ui.checkout.building='';
      ui.ddLoading.npPoints=false;
      ui.checkout.npType=npType;
      ui.checkout.npBranch='';
      ui.ddList.npPoints=[];
      ui.ddQuery.npPoint='';
      ui.openDd=null;
      renderRoute();
    };

    pickUpCity = async function(idx) {
      const city = ui.ddList.upCities[idx];
      if (!city) return;
      cancelUpRequest('upCities');
      ui.checkout.upCity = city.name;
      ui.checkout.upCityId = city.upCityId;
      ui.ddQuery.upCity = '';
      ui.ddList.upCities = [];
      ui.openDd = null;
      setUpBranch(null);
      refreshCheckoutDd('up-city', renderUpCityDropdownHtml());
      sync();
      await loadUpOptions('upBranches', '');
    };

    pickUpBranch = function(idx) {
      const b = ui.ddList.upBranches[idx];
      if (!b) return;
      cancelUpRequest('upBranches');
      setUpBranch(b);
      ui.openDd = null;
      refreshCheckoutDd('up-branch', renderUpBranchDropdownHtml());
      sync();
      document.querySelector('[data-dd-wrap="up-branch"] > button')?.focus({preventScroll:true});
    };

    const c=ui.checkout;
    const messages={carrier:'Оберіть спосіб доставки.',city:'Оберіть місто.',cityRef:'Оберіть місто.',point:'Оберіть адресу зі списку.',postcode:'Введіть індекс із п’яти цифр.',building:'Введіть номер будинку.',name:'Введіть прізвище та ім’я.',phone:'Введіть коректний номер телефону.',type:'Оберіть спосіб доставки.',tariff:'Оберіть тариф.',delivery:'Перевірте адресу доставки.'};
    const payload=()=>{
      const delivery=c.carrier==='pickup'?(c.pickupSlot?{pickupSlot:c.pickupSlot}:{}):c.carrier==='novaposhta'?
        {city:c.npCity,cityRef:c.npCityRef,type:c.npType,point:c.npBranch,...(c.npType==='courier'?{building:c.building}:{})}:
        {city:c.upCity,cityRef:String(c.upCityId||''),tariff:c.upTariff,point:c.upBranch,postcode:c.upIndex};
      return {name:c.contactName,phone:c.contactPhone,delivery};
    };
    const selectors=k=>({
      carrier:'[data-co-carrier]:not([hidden])', delivery:'[data-co-carrier]:not([hidden])',
      type:'[data-co-np-type]', tariff:'[data-co-up-tariff]',
      name:'#checkout-contact-name',phone:'#checkout-contact-phone',building:'#checkout-building',postcode:'#up-index-input',
      email:'#checkout-contact-email',recName:'#checkout-recipient-name',recPhone:'#checkout-recipient-phone',
      city:c.carrier==='novaposhta'?'[data-dd-wrap="np-city"] > button':'[data-dd-wrap="up-city"] > button',
      point:c.carrier==='novaposhta'?'[data-dd-wrap="np-point"] > button':'[data-dd-wrap="up-branch"] > button'
    })[k==='cityRef'?'city':k];
    const result=()=>{
      const r=window.MedarFulfillment.validate(c.carrier,payload());
      if(!deliverySettings[c.carrier] && !r.errors.includes('carrier'))r.errors.unshift('carrier');
      const email=document.getElementById('checkout-contact-email');
      if(email?.validity.typeMismatch)r.errors.push('email');
      if(c.otherRecipient){
        const recipient=window.MedarFulfillment.validate('pickup',{name:c.recName,phone:c.recPhone,delivery:{}});
        if(recipient.errors.includes('name'))r.errors.push('recName');
        if(recipient.errors.includes('phone'))r.errors.push('recPhone');
        if(!recipient.errors.length){r.data.receiver={name:recipient.data.name,phone:recipient.data.phone};}
      }
      return r;
    };
    const contactKeys=['name','phone','email','recName','recPhone'];
    const contactKey=k=>contactKeys.includes(k);
    const attempted={delivery:false,contact:false};
    const touched=new Set();
    let paymentRevealed=false;
    const controls=(form, keys)=>[...new Set(keys.flatMap(k=>{
      const selector=selectors(k);return selector?[...form.querySelectorAll(selector)]:[];
    }))];
    function sync(focus=false){
      const r=result(), del=r.errors.filter(k=>!contactKey(k)), con=r.errors.filter(contactKey);
      const prevStep=c.step;
      if(del.length){c.step=1;paymentRevealed=false;}
      else if(con.length)c.step=2;
      else {c.step=3;paymentRevealed=true;}
      if(c.step===3 && c.carrier==='pickup' && (prevStep<3 || (typeof checkoutPayment==='function' && checkoutPayment()==='cod' && window.MedarCardCheckout?.pickupAdvice?.([])==='loading')))void refreshCheckoutAvailability();
      const form=document.getElementById('checkout-form');
      if(!form)return r;
      const contact=document.getElementById('checkout-contact-step'), payment=document.getElementById('checkout-payment-step');
      if(contact){contact.hidden=c.step<2;contact.disabled=c.step<2;}
      if(payment)payment.hidden=c.step<3 && !(paymentRevealed && !del.length);
      for(const [scope,errors] of [['delivery',del],['contact',con]]) {
        const region=document.getElementById(scope+'-errors');
        if(!region)continue;
        const visibleErrors=attempted[scope]?errors:errors.filter(k=>touched.has(k));
        const errorText=k=>k==='email' ? 'Введіть коректну електронну адресу.' :
          messages[k==='recName'?'name':k==='recPhone'?'phone':k];
        const message=[...new Set(visibleErrors.map(errorText).filter(Boolean).map(text => window.MedarI18n?.t(text) || text))].join(' ');
        if(region.textContent!==message)region.textContent=message;
        const invalid=new Set(controls(form,visibleErrors));
        for(const node of controls(form,scope==='delivery'?['carrier','type','tariff','city','point','building','postcode']:contactKeys)){
          node.setAttribute('aria-invalid',String(invalid.has(node)));
          node.setAttribute('aria-describedby',scope+'-errors');
        }
      }
      if(focus){
        ui.openDd=null;
        closeOpenMenusDom();
        const invalid = new Set(controls(form,del.length?del:con));
        // DOM order is the order the customer sees, not the server schema order.
        const first=[...form.querySelectorAll('input,button')].find(node=>invalid.has(node)&&!node.disabled&&node.getClientRects().length);
        if(first)focusStorefrontControl(first);
      }
      renderPaymentControls();
      return r;
    }
    function next(stage) {
      if(stage!=='delivery' && stage!=='contact')return;
      attempted[stage]=true;
      if(stage==='contact')attempted.delivery=true;
      const r=sync();
      if(stage==='delivery' && !r.errors.some(k=>!contactKey(k)))c.step=Math.max(c.step,2);
      else if(stage==='contact' && c.step>=2 && !r.errors.length){c.step=3;if(c.carrier==='pickup')void refreshCheckoutAvailability();}
      else {sync(true);return;}
      sync();
      focusStorefrontControl(document.querySelector(stage==='delivery'?'#checkout-contact-name':'#checkout-payment-step input:checked'));
    }
    window.MedarCheckoutSteps=Object.freeze({next,sync:()=>sync(),paymentRevealed:()=>paymentRevealed,current:()=>{const r=result();return r.errors.length?null:r.data;}});
    const baseView=viewCheckout;
    viewCheckout=function(){
      const c=ui.checkout;
      return baseView().replace('placeholder="65069"','placeholder="Введіть індекс"')
        .replace('<!-- STEP 2: PAYMENT -->',`
<!-- CONTACT DETAILS: ephemeral during sandbox checkout -->
            <fieldset id="checkout-contact-step" ${c.step<2?'hidden disabled':''} class="medar-co-card p-5 sm:p-6 space-y-4">
              <div class="flex items-center justify-between gap-2">
                <div class="flex items-center gap-2.5">
                  <span aria-hidden="true" class="medar-step-badge w-6 h-6 rounded-full bg-[#1C1917] text-white text-[11px] font-bold flex items-center justify-center shrink-0">2</span>
                  <h2 class="text-base sm:text-lg font-extrabold text-[#1C1917]">Контактні дані</h2>
                </div>
                <span class="text-[11px] text-[#78716C]">Для ТТН та зв’язку</span>
              </div>
              <div class="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                <div>
                  <label for="checkout-contact-name" class="block font-bold text-xs text-[#1C1917] mb-1">ПІБ *</label>
                  <input id="checkout-contact-name" required minlength="2" maxlength="120" autocomplete="name"
                    placeholder="Введіть прізвище та ім’я"
                    value="${escapeDeliveryText(c.contactName)}"
                    aria-describedby="contact-errors"
                    style="background-color:#fff;color:#1C1917;color-scheme:light" class="w-full h-11 rounded-xl bg-white border border-[#DCD2C4] px-3.5 text-sm focus:outline-none focus:border-[#B86B14]" />
                </div>
                <div>
                  <label for="checkout-contact-phone" class="block font-bold text-xs text-[#1C1917] mb-1">Номер телефону *</label>
                  <input id="checkout-contact-phone" required maxlength="24" type="tel" inputmode="tel" autocomplete="tel"
                    placeholder="+380 XX XXX XX XX"
                    value="${escapeDeliveryText(c.contactPhone)}"
                    aria-describedby="contact-errors"
                    style="background-color:#fff;color:#1C1917;color-scheme:light" class="w-full h-11 rounded-xl bg-white border border-[#DCD2C4] px-3.5 text-sm tabular focus:outline-none focus:border-[#B86B14]" />
                </div>
              </div>
              <div>
                <label for="checkout-contact-email" class="block font-bold text-xs text-[#1C1917] mb-1">Email <span class="font-normal text-[#78716C]">(необов’язково — для чека)</span></label>
                <input id="checkout-contact-email" type="email" maxlength="254" autocomplete="email" placeholder="olena@example.com"
                  value="${escapeDeliveryText(c.contactEmail || '')}" oninput="ui.checkout.contactEmail=this.value"
                  class="w-full h-11 rounded-xl bg-[#FAF7F2]/60 focus:bg-white border border-[#DCD2C4] px-3.5 text-sm focus:outline-none focus:border-[#B86B14]" />
              </div>
              <div class="space-y-2 pt-1">
                <label class="flex items-start gap-2.5 cursor-pointer text-xs text-[#44403C]">
                  <input type="checkbox" ${c.noCall !== false ? 'checked' : ''} onchange="ui.checkout.noCall=this.checked" class="mt-0.5 w-4 h-4 accent-[#1C1917]" />
                  <span><strong class="text-[#1C1917]">Не телефонувати для підтвердження</strong> — надіслати ТТН у Viber / Telegram</span>
                </label>
                <label class="flex items-start gap-2.5 cursor-pointer text-xs text-[#44403C]">
                  <input type="checkbox" ${c.otherRecipient ? 'checked' : ''} onchange="ui.checkout.otherRecipient=this.checked;const box=document.getElementById('checkout-recipient-fields');if(box){box.hidden=!this.checked;box.classList.toggle('hidden',!this.checked);box.classList.toggle('grid',this.checked);for(const el of box.querySelectorAll('input'))el.required=this.checked;}window.MedarCheckoutSteps.sync();" class="mt-0.5 w-4 h-4 accent-[#1C1917]" />
                  <span>Отримувач — інша людина (наприклад, на подарунок)</span>
                </label>
              </div>
              <div id="checkout-recipient-fields" ${c.otherRecipient ? '' : 'hidden'} class="${c.otherRecipient ? 'grid' : 'hidden'} grid-cols-1 sm:grid-cols-2 gap-3 pt-2 border-t border-[#F2ECE3]">
                <input id="checkout-recipient-name" type="text" ${c.otherRecipient ? 'required' : ''} maxlength="120" aria-label="Ім’я отримувача" placeholder="Ім’я отримувача" value="${escapeDeliveryText(c.recName || '')}" oninput="ui.checkout.recName=this.value" class="w-full h-10 rounded-xl bg-white border border-[#DCD2C4] px-3 text-xs focus:outline-none focus:border-[#B86B14]" />
                <input id="checkout-recipient-phone" type="tel" ${c.otherRecipient ? 'required' : ''} maxlength="24" autocomplete="tel" aria-label="Телефон отримувача" placeholder="Телефон отримувача" value="${escapeDeliveryText(c.recPhone || '')}" oninput="ui.checkout.recPhone=this.value" class="w-full h-10 rounded-xl bg-white border border-[#DCD2C4] px-3 text-xs tabular focus:outline-none focus:border-[#B86B14]" />
              </div>
              <p id="contact-errors" class="text-xs text-[#B42318]" role="alert"></p>
              <button type="button" hidden class="h-10 px-6 rounded-xl bg-[#1C1917] hover:bg-[#B86B14] text-white text-xs font-bold cursor-pointer transition" id="checkout-next-contact" onclick="MedarCheckoutSteps.next('contact')">Далі</button>
            </fieldset>
        <!-- STEP 2: PAYMENT -->`)
        .replace(/(<!-- STEP 2: PAYMENT -->[\s\S]*?justify-center">)2(<\/span>)/,(_all,before,after)=>before+'3'+after);
    };
    const baseSubmit=submitCheckout;
    submitCheckout=function(event){
      event.preventDefault();
      attempted.delivery=attempted.contact=true;
      const fromMobile=Boolean(event.currentTarget?.closest?.('#medar-checkout-submit-bar')?.getClientRects().length);
      const r=sync();
      if(fromMobile && c.step===1 && !r.errors.some(k=>!contactKey(k))){
        // Valid delivery may reveal the contact step, never jump to payment.
        c.step=2;
        sync(true);
        if(!r.errors.length)focusStorefrontControl(document.getElementById('checkout-contact-name'));
        return;
      }
      if(r.errors.length){sync(true);return;}
      if(c.step!==3){
        focusStorefrontControl(document.getElementById(c.step<2?'checkout-next-delivery':'checkout-next-contact'));
        return;
      }
      return baseSubmit(event);
    };
    const main=document.getElementById('app-main');
    const errorKeyById={'checkout-contact-name':'name','checkout-contact-phone':'phone','checkout-building':'building','checkout-contact-email':'email','checkout-recipient-name':'recName','checkout-recipient-phone':'recPhone','up-index-input':'postcode'};
    main.addEventListener('input',event=>{
      const key={'checkout-contact-name':'contactName','checkout-contact-phone':'contactPhone','checkout-building':'building','checkout-contact-email':'contactEmail','checkout-recipient-name':'recName','checkout-recipient-phone':'recPhone'}[event.target?.id];
      if(key)c[key]=event.target.value;
      if(key||event.target?.id==='up-index-input')sync();
    });
    main.addEventListener('focusout',event=>{
      const errKey=errorKeyById[event.target?.id];
      if(!errKey)return;
      if(event.target.value && event.target.value.trim().length>0){
        touched.add(errKey);
        sync();
      }
    });
    main.addEventListener('click',event=>{
      if(!event.target.closest('#checkout-form'))return;
      queueMicrotask(()=>{if(document.getElementById('checkout-form'))sync();});
    });
    if(parseRoute().path==='/checkout')renderRoute();
  }
  if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',initialize,{once:true});
  else initialize();
})();
