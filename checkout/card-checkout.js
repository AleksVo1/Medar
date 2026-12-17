(() => {
  'use strict';
  const paymentUrl = '/api/medar-checkout';
  const supported = 'secure.wayforpay.com';
  const states = new Set(['pending','paid','failed','expired','reversed']);
  const tokenPattern = /^[A-Za-z0-9_-]{20,128}$/;
  function hosted(value) {
    try {
      const url=new URL(value);
      if (/^https:\/\/pay\.hutko\.org\/(?:checkout|merchants\/a02323cc7b79504f1fcae9e680bf5cb546c2f155\/default\/index\.html)\?token=[a-fA-F0-9]{40}$/.test(value))return url.href;
      return url.protocol==='https:' && url.hostname===supported && (url.pathname==='/pay/invoice' || /^\/invoice\/[a-zA-Z0-9_-]+\/?$/.test(url.pathname)) &&
        !url.username && !url.password && !url.port?url.href:'';
    }catch{return '';}
  }
  async function request(query, body, endpoint=paymentUrl) {
    const response=await fetch(endpoint+'?'+new URLSearchParams(query),{
      cache:'no-store',mode:'same-origin',credentials:'same-origin',redirect:'error',
      signal:AbortSignal.timeout(12000),
      ...(body?{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)}:{})
    });
    if(!response.ok) {
      if(query.action==='catalog-start' && response.status===409 && (await response.json().catch(()=>null))?.error==='insufficient_stock') throw Error('insufficient_stock');
      throw Error('payment unavailable');
    }
    return response.json();
  }
  async function availability() {
    const data=await request({action:'availability'});
    return data?.available===true && data.mode==='sandbox';
  }
  async function start(requestId,items,carrier) {
    const data=await request({action:'start'},{requestId,items,carrier});
    const url=hosted(data?.url);
    if(!url || !tokenPattern.test(data?.id||'') || data.mode!=='sandbox' || data.status!=='pending')throw Error('payment link unavailable');
    return {url,id:data.id};
  }
  async function status(id) {
    if(!tokenPattern.test(id||''))throw Error('invalid payment reference');
    const data=await request({action:'status',id});
    if(data?.mode!=='sandbox'||!states.has(data.status))throw Error('invalid payment status');
    return data.status;
  }
  const codUrl='/api/medar-cod';
  async function codAvailability(){
    const data=await request({action:'availability'},undefined,codUrl);
    return data?.available===true && data.mode==='sandbox';
  }
  async function catalogAvailability() {
    const data=await request({action:'catalog-availability'},undefined,codUrl);
    return data?.available===true && data.mode==='sandbox';
  }
  async function startCatalog(requestId,items,carrier) {
    const data=await request({action:'catalog-start'},{requestId,items,carrier},codUrl);
    if(!tokenPattern.test(data?.id||'') || data.mode!=='sandbox' || data.status!=='unpaid')throw Error('order unavailable');
    return data.id;
  }
  async function startCod(requestId,items,carrier){
    const data=await request({action:'start'},{requestId,items,carrier},codUrl);
    if(!tokenPattern.test(data?.id||'') || data.mode!=='sandbox' || data.status!=='unpaid')throw Error('order unavailable');
    return data.id;
  }
  async function codStatus(id){
    if(!tokenPattern.test(id||''))throw Error('invalid order reference');
    const data=await request({action:'status',id},undefined,codUrl);
    if(data?.mode!=='sandbox'||data.status!=='unpaid')throw Error('invalid order status');
    return 'unpaid';
  }
  window.MedarCardCheckout=Object.freeze({availability,start,status,hosted,codAvailability,startCod,codStatus,catalogAvailability,startCatalog});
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

    onNpCitySearch = function(q) {
      ui.ddQuery.npCity = q;
      clearTimeout(ddTimer);
      ddTimer = setTimeout(async () => {
        ui.ddLoading.npCities = true;
        refreshCheckoutDd('np-city', renderNpCityDropdownHtml());
        const res = await MedarDeliveryAPI.searchNpCities(q);
        ui.ddList.npCities = res.items; ui.ddSource.npCities = res.source; ui.ddLoading.npCities = false;
        refreshCheckoutDd('np-city', renderNpCityDropdownHtml());
      }, 180);
    };

    onNpPointSearch = function(q) {
      if(!ui.checkout.npCityRef)return;
      ui.ddQuery.npPoint = q;
      const version=++npPointVersion;
      clearTimeout(ddTimer);
      ddTimer = setTimeout(async () => {
        ui.ddLoading.npPoints = true;
        refreshCheckoutDd('np-point', renderNpPointDropdownHtml());
        const res = await MedarDeliveryAPI.searchNpPoints(ui.checkout.npCityRef, ui.checkout.npCity, ui.checkout.npType, q);
        if(version!==npPointVersion)return;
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
    };

    switchNpType = function(npType) {
      if(ui.checkout.npType===npType)return;
      npPointVersion++;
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
      await loadUpOptions('upBranches', '');
    };

    pickUpBranch = function(idx) {
      const b = ui.ddList.upBranches[idx];
      if (!b) return;
      cancelUpRequest('upBranches');
      setUpBranch(b);
      ui.openDd = null;
      refreshCheckoutDd('up-branch', renderUpBranchDropdownHtml());
    };

    function recordCheckoutContact(input,key) {
      if(key!=='contactName'&&key!=='contactPhone')return;
      ui.checkout[key]=input.value;
      input.setCustomValidity('');
    }
    function validateCheckoutContact() {
      const name=document.getElementById('checkout-contact-name');
      const phone=document.getElementById('checkout-contact-phone');
      if(!name||!phone)return false;
      const value=phone.value.trim();
      const rules=[
        [name,name.value.trim().length>=2 && /\p{L}/u.test(name.value),'Введіть ПІБ.'],
        [phone,/^\+?[\d ()-]+$/.test(value) && /^\d{10,15}$/.test(value.replace(/\D/g,'')),'Введіть коректний номер телефону.']
      ];
      for(const [input,valid,message] of rules) {
        input.setCustomValidity(valid?'':message);
        if(!valid){input.reportValidity();return false;}
      }
      return true;
    }


    const baseView=viewCheckout;
    viewCheckout=function(){
      const c=ui.checkout;
      return baseView().replace('placeholder="65069"','placeholder="Введіть індекс"')
        .replace('<!-- STEP 2: PAYMENT -->',`
<!-- CONTACT DETAILS: ephemeral during sandbox checkout -->
            <fieldset class="bento-surface rounded-[32px] p-6 sm:p-7 space-y-3">
              <div class="flex items-center gap-2.5">
                <span aria-hidden="true" class="w-7 h-7 rounded-full bg-[#111113] text-white text-xs font-extrabold flex items-center justify-center">2</span>
                <h2 class="text-lg font-extrabold text-[#111113]">Контактні дані</h2>
              </div>
              <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label for="checkout-contact-name" class="block font-bold text-xs mb-1">ПІБ</label>
                  <input id="checkout-contact-name" required minlength="2" maxlength="120" autocomplete="off"
                    placeholder="Введіть прізвище, ім’я та по батькові"
                    value="${escapeDeliveryText(c.contactName)}"
                    aria-describedby="checkout-contact-help"
                    class="w-full rounded-2xl bg-[#F5F5F7] border border-black/[0.06] px-3.5 py-2.5 text-sm" />
                </div>
                <div>
                  <label for="checkout-contact-phone" class="block font-bold text-xs mb-1">Номер телефону</label>
                  <input id="checkout-contact-phone" required maxlength="24" type="tel" inputmode="tel" autocomplete="off"
                    placeholder="+380 XX XXX XX XX"
                    value="${escapeDeliveryText(c.contactPhone)}"
                    aria-describedby="checkout-contact-help"
                    class="w-full rounded-2xl bg-[#F5F5F7] border border-black/[0.06] px-3.5 py-2.5 text-sm" />
                </div>
              </div>
              <p id="checkout-contact-help" class="text-xs text-[#52525B]">Під час тестування використовуйте вигадані дані.</p>
            </fieldset>
        <!-- STEP 2: PAYMENT -->`)
        .replace(/(<!-- STEP 2: PAYMENT -->[\s\S]*?justify-center">)2(<\/span>)/,(_all,before,after)=>before+'3'+after);
    };
    const baseSubmit=submitCheckout;
    submitCheckout=function(event){
      if(!validateCheckoutContact()){event.preventDefault();return;}
      return baseSubmit(event);
    };
    const main=document.getElementById('app-main');
    main.addEventListener('input',event=>{
      if(event.target?.id==='checkout-contact-name')recordCheckoutContact(event.target,'contactName');
      if(event.target?.id==='checkout-contact-phone')recordCheckoutContact(event.target,'contactPhone');
    });
    if(parseRoute().path==='/checkout')renderRoute();
  }
  if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',initialize,{once:true});
  else initialize();
})();
