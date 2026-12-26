'use strict';
(() => {
  const byId = id => document.getElementById(id);
  const menu = byId('apanel-pay').querySelector('.menu[role="tablist"]');
  const controls = [...menu.querySelectorAll('[role="tab"]:not([hidden])')];
  const targetOf = tab => tab.getAttribute('aria-controls');
  const switches = [...byId('carrier-options').querySelectorAll('input[type="checkbox"]')];
  const freeInput = byId('delivery-free-shipping');
  const form = byId('delivery-form');
  const save = byId('delivery-save');
  const reload = byId('delivery-reload');
  const notice = byId('delivery-status');
  let active = 'settings-payment', open = false;
  let saved = null, busy = false, stale = false;
  const owner = () => serverRole === 'owner' && adminUi.role === 'owner';
  function badge(el, label, kind = '') {
    el.textContent = label;
    el.dataset.kind = kind;
  }
  async function call(url, options = {}) {
    const abort = new AbortController();
    const timer = setTimeout(() => abort.abort(), 18500);
    try {
      const res = await fetch(url, {...options, cache:'no-store', redirect:'error', signal:abort.signal});
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        throw Object.assign(Error('status'), {status:res.status, code:body?.error});
      }
      return await res.json();
    } finally { clearTimeout(timer); }
  }
  const payForm = byId('payment-form');
  const payCheck = byId('payment-check');
  const paySave = byId('payment-save');
  const payStatus = byId('payment-status');
  const payNotice = byId('payment-notice');
  const payOptions = byId('payment-options');
  const readinessNode = byId('payment-readiness');
  const missingList = byId('payment-missing');
  const paymentUrl = '/api/medar-settings?section=payment';
  const missingLabels = {
    supabase:'Перевірте SUPABASE_URL і MEDAR_DB_SECRET_KEY у Vercel.',
    checkout_mode:'Статус недоступний.',
    checkout_origin:'Перевірте адресу магазину в MEDAR_CHECKOUT_ORIGIN і MEDAR_ORIGINS.',
    test_key:'Перевірте ключ і спробуйте ще раз.',
    schema:'Застосуйте міграції платіжного модуля в Supabase.',
    catalog:'Перевірте наявність дозволеного способу доставки.'
  };
  let payment = null, paymentBusy = false, paymentStale = false;
  const providerKeys=byId('payment-provider-keys');
  const providers=['rozetkapay'];
  const keyForms=Object.fromEntries(providers.map(provider=>{
    const form=byId('payment-secret-form-'+provider);
    return [provider,{form,login:form.elements.login,input:form.elements.password,save:byId('payment-secret-save-'+provider),
      clear:byId('payment-secret-clear-'+provider),status:byId('payment-secret-status-'+provider),
      notice:byId('payment-secret-notice-'+provider),details:byId('payment-provider-'+provider)}];
  }));
  const credentialSources={admin:'Збережено в адмінці',environment:'Налаштовано на сервері',none:'Не налаштовано'};
  let credentials=null;
  function setCredentials(input){
    const entries=providers.map(provider=>{
      const row=input?.[provider];
      if(!row||!Object.hasOwn(credentialSources,row.source)||typeof row.configured!=='boolean'||
         (row.source==='none'&&row.configured)||(row.source==='environment'&&!row.configured)||
         !Number.isSafeInteger(row.revision)||row.revision<1)return null;
      return [provider,{source:row.source,revision:row.revision,configured:row.configured}];
    });
    credentials=entries.every(Boolean)?Object.fromEntries(entries):null;
  }
  function clearDrafts(){
    for(const {input,login} of Object.values(keyForms)){input.value='';login.value='';}
  }
  function credentialNotice(node,text,error=false){
    node.textContent=text;
    node.toggleAttribute('data-error',error);
  }
  function syncCredentials(){
    const allowed=owner();
    providerKeys.hidden=!allowed;
    for(const provider of providers){
      const {form,input,login,save,clear,status}=keyForms[provider];
      const row=credentials?.[provider];
      login.disabled=input.disabled=!allowed||paymentBusy||paymentStale||!row;
      save.disabled=input.disabled||!login.value.trim()||!input.value||login.value.trim().length+1+input.value.length>128;
      clear.disabled=input.disabled||row?.source==='none';
      form.setAttribute('aria-busy',String(paymentBusy));
      const label=paymentStale||!row?'Статус недоступний':
        row.source==='admin'&&!row.configured?'Ключ недоступний':credentialSources[row.source];
      badge(status,label,!paymentStale&&row?.configured?'ok':'');
    }
  }

  const payChoice = () => payForm.elements.mode.value;
  const payDirty = () => payment && payChoice() && payChoice() !== payment.mode;
  const sandboxReady = () => payment?.readiness.sandbox === 'ready';
  const payText = (value, error = false) => {
    payNotice.textContent = value;
    payNotice.toggleAttribute('data-error',error);
  };
  function syncPayment() {
    payOptions.disabled = paymentBusy || !payment || paymentStale;
    payForm.querySelector('[value="sandbox"]').disabled = !sandboxReady() && payment?.mode !== 'sandbox';
    paySave.disabled = paymentBusy || paymentStale || !payDirty() ||
      (payChoice() === 'sandbox' && !sandboxReady());
    payCheck.disabled = paymentBusy;
    payForm.setAttribute('aria-busy',String(paymentBusy));
    syncCredentials();
  }
  function renderReadiness(data) {
    const kind = {ready:['Налаштовано на сервері','ok'],not_configured:['Потребує налаштування','test'],
      unavailable:['Не вдалося перевірити','']};
    badge(readinessNode,...kind[data.sandbox]);
    const missing = data.missing.filter(k => Object.hasOwn(missingLabels,k));
    missingList.replaceChildren(...missing.map(k => {
      const item = document.createElement('li');
      item.textContent = missingLabels[k];
      return item;
    }));
    missingList.hidden = !missing.length;
  }
  function renderPayment(data) {
    if (!['off','sandbox'].includes(data.mode) || !Number.isInteger(data.revision) || data.revision < 1 ||
        !['ready','not_configured','unavailable'].includes(data.readiness?.sandbox) ||
        !Array.isArray(data.readiness.missing) || data.readiness.live !== 'disabled') throw Error('invalid response');
    payment = {mode:data.mode,revision:data.revision,readiness:data.readiness};
    setCredentials(data.credentials);
    paymentStale = false;
    payForm.elements.mode.value = data.mode;
    badge(payStatus,data.mode === 'off' ? 'Вимкнено' :
      data.readiness.sandbox === 'ready' ? 'Увімкнено' : 'Налаштування недоступні', data.mode === 'sandbox' ? 'test' : '');
    renderReadiness(data.readiness);
  }
  async function changeCredential(provider,operation){
    if(!owner()||paymentBusy||paymentStale||!credentials?.[provider])return;
    const {input,login,save,clear,notice}=keyForms[provider];
    if((operation==='set'&&save.disabled)||(operation==='clear'&&clear.disabled))return;
    if(operation==='clear'&&!confirm('Вимкнути ключ цього провайдера? Оплата через нього стане недоступною.'))return;
    const revision=credentials[provider].revision;
    let payload=JSON.stringify({provider,operation,revision,
      ...(operation==='set'?{login:login.value.trim(),password:input.value}:{})});
    input.value='';login.value='';
    paymentBusy=true;
    syncPayment();
    credentialNotice(notice,operation==='set'?'Збереження…':'Вимкнення…');
    try{
      const pending=call(paymentUrl,{method:'PATCH',headers:{'Content-Type':'application/json'},body:payload});
      payload='';
      renderPayment(await pending);
      const updated=credentials?.[provider];
      if(updated?.source!==(operation==='set'?'admin':'none')||updated.revision!==revision+1||updated.configured!==(operation==='set'))throw Error('credentials unavailable');
      credentialNotice(notice,operation==='set'?'Ключ збережено':'Ключ вимкнено');
      window.MedarStore?.notifyAdminSync?.('settings');
    }catch(e){
      const denied=e.status===403;
      const inputError=e.status===400;
      paymentStale=!inputError;
      credentialNotice(notice,denied?'Увійдіть як власник.':inputError?'Не вдалося зберегти ключ. Перевірте ключ і спробуйте ще раз.':
        e.status===409?'Налаштування змінилися. Оновіть дані.':'Не вдалося підтвердити зміни. Оновіть дані.',true);
    }finally{
      payload='';
      paymentBusy=false;
      syncPayment();
    }
  }
  for(const provider of providers){
    const {form,input,login,clear,notice,details}=keyForms[provider];
    form.addEventListener('input',()=>{credentialNotice(notice,'');syncCredentials();});
    form.addEventListener('submit',e=>{e.preventDefault();changeCredential(provider,'set');});
    clear.addEventListener('click',()=>changeCredential(provider,'clear'));
    details.addEventListener('toggle',()=>{if(!details.open){input.value='';login.value='';syncCredentials();}});
  }
  window.addEventListener('pagehide',clearDrafts);
  clearDrafts();
  syncCredentials();
  async function updatePayment(write = false) {
    if (!owner() || paymentBusy || (write && (!payDirty() || paySave.disabled))) return;
    const options = write ? {
      method:'PATCH', headers:{'Content-Type':'application/json'},
      body:JSON.stringify({mode:payChoice(),revision:payment.revision})
    } : {};
    paymentBusy = true;
    syncPayment();
    payText(write ? 'Збереження…' : 'Оновлення…');
    try {
      const data = await call(paymentUrl,options);
      renderPayment(data);
      payText(write ? 'Збережено' : '');
      if (write) window.MedarStore?.notifyAdminSync?.('settings');
    } catch (e) {
      paymentStale = true;
      if (e.status === 409) {
        payText(e.code === 'not_ready' ? 'Налаштування недоступні. Оновіть дані.' :
          'Налаштування змінилися. Оновіть дані.',true);
      } else if (e.status === 403) payText('Увійдіть як власник.',true);
      else payText(write ? 'Не вдалося підтвердити збереження. Оновіть дані.' :
        'Налаштування недоступні.',true);
      badge(payStatus,'Статус недоступний');
      renderReadiness({sandbox:'unavailable',missing:[]});
    } finally {
      paymentBusy = false;
      syncPayment();
    }
  }
  payCheck.addEventListener('click',() => {
    if (!payDirty() || paymentStale || confirm('Скасувати незбережені зміни?')) {
      clearDrafts();
      for(const {notice} of Object.values(keyForms))credentialNotice(notice,'');
      updatePayment();
    }
  });
  payForm.addEventListener('change',() => {payText(''); syncPayment();});
  payForm.addEventListener('submit',e => {e.preventDefault(); updatePayment(true);});
  function message(value, error = false) {
    notice.textContent = value;
    notice.toggleAttribute('data-error', error);
  }
  const freeValue = () => {
    if (!freeInput) return null;
    const raw = freeInput.value.trim();
    if (!/^\d+$/.test(raw)) return null;
    const n = Number(raw);
    return Number.isInteger(n) && n >= 0 && n <= 100000 ? n : null;
  };
  const savedFree = () => Number.isInteger(saved?.delivery?.freeShippingUah) ? saved.delivery.freeShippingUah : 1100;
  const dirty = () => saved && (switches.some(el => el.checked !== saved.delivery[el.name]) || (freeInput && freeValue() !== savedFree()));
  const enabled = () => switches.some(el => el.checked) && (!freeInput || freeValue() !== null);
  function syncForm() {
    byId('carrier-options').disabled = busy || !saved || stale;
    save.disabled = busy || stale || !dirty() || !enabled();
    reload.disabled = busy;
  }
  async function updateDelivery(write = false) {
    if (!owner() || busy || (write && (!dirty() || !enabled() || stale))) return;
    const payload = Object.fromEntries(switches.map(el => [el.name,el.checked]));
    if (freeInput && freeValue() !== null) payload.freeShippingUah = freeValue();
    const options = write ? {
      method:'PATCH', headers:{'Content-Type':'application/json'},
      body:JSON.stringify({revision:saved.revision, delivery:payload})
    } : {};
    busy = true;
    syncForm();
    message(write ? 'Збереження…' : 'Оновлення…');
    try {
      const data = await call('/api/medar-settings',options);
      if (!Number.isInteger(data.revision) || data.revision < 1 ||
          !switches.every(el => typeof data.delivery?.[el.name] === 'boolean') ||
          !switches.some(el => data.delivery[el.name])) throw Error('config');
      saved = data;
      stale = false;
      switches.forEach(el => {el.checked = saved.delivery[el.name];});
      if (freeInput) freeInput.value = String(savedFree());
      message(write ? 'Збережено' : '');
      if (write) window.MedarStore?.notifyAdminSync?.('settings');
    } catch (e) {
      if (e.status === 409) {
        stale = true;
        message('Налаштування змінилися. Оновіть дані.', true);
      } else if (e.status === 403) {
        stale = true;
        message('Увійдіть як власник.', true);
      } else {
        if (!write) stale = true;
        message(write ? 'Не вдалося зберегти. Оновіть дані.' : 'Налаштування недоступні.', true);
      }
    } finally {
      busy = false;
      syncForm();
    }
  }
  const onDeliveryEdit = () => {
    const hasCarrier = switches.some(el => el.checked);
    const validFree = !freeInput || freeValue() !== null;
    message(!hasCarrier ? 'Залиште хоча б один спосіб доставки.' : !validFree ? 'Вкажіть цілу суму від 0 до 100 000 ₴.' : '', !hasCarrier || !validFree);
    syncForm();
  };
  form.addEventListener('change', onDeliveryEdit);
  form.addEventListener('input', onDeliveryEdit);
  form.addEventListener('submit', e => {e.preventDefault(); updateDelivery(true);});
  reload.addEventListener('click', () => {
    if (!dirty() || stale || confirm('Скасувати незбережені зміни?')) updateDelivery();
  });
  byId('directory-check').addEventListener('click',async e => {
    if (!owner()) return;
    const check = e.currentTarget;
    check.disabled = true;
    try {
      await Promise.all([['directory-np',MedarDeliveryAPI.searchNpCities],['directory-up',MedarDeliveryAPI.searchUpCities]]
        .map(async ([key, search]) => {
          const node = byId(key);
          badge(node,'Перевірка…');
          try {
            const result = await search('Одеса',true);
            if (!result.items.length) badge(node,'Статус недоступний');
            else if (result.source === 'live-api') badge(node,'API','ok');
            else badge(node,'Локальний довідник','test');
          } catch {badge(node,'Статус недоступний');}
        }));
    } finally {check.disabled = false;}
  });
  function renderFeed() {
    if (!owner()) return;
    const google = adminUi.feed === 'google';
    byId('fbtn-g').setAttribute('aria-pressed', String(google));
    byId('fbtn-p').setAttribute('aria-pressed', String(!google));
    const download = byId('feed-download');
    download.textContent = google ? 'Завантажити XML' : 'Завантажити YML';
    download.disabled = true;
    byId('feed-xml').textContent = '';
    try {
      const result = MedarFeeds.create({channel:adminUi.feed, products:store.products, stock:getStock,
        origin:'https://medarstore.vercel.app/', categories:MedarStore.CATEGORIES});
      byId('feed-note').textContent = 'Локальний каталог · Позицій: ' + result.count +
        (result.skipped ? ' · Пропущено: ' + result.skipped : '');
      byId('feed-xml').textContent = result.text;
      download.disabled = !result.count;
    } catch {byId('feed-note').textContent = 'Фід недоступний';}
  }
  byId('fbtn-g').addEventListener('click', () => {adminUi.feed = 'google'; renderFeed();});
  byId('fbtn-p').addEventListener('click', () => {adminUi.feed = 'prom'; renderFeed();});
  byId('feed-download').addEventListener('click', () => {
    if (!owner() || byId('feed-download').disabled) return;
    const url = URL.createObjectURL(new Blob([byId('feed-xml').textContent], {type:'application/xml;charset=utf-8'}));
    const link = document.createElement('a');
    link.href = url;
    link.download = adminUi.feed === 'google' ? 'medar-google.xml' : 'medar-prom.yml';
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url),30000);
  });
  const promoForm=byId('promo-form'), promoFields=byId('promo-fields'), promoSave=byId('promo-save'), promoStatus=byId('promo-status'), promoDelete=byId('promo-delete');
  let promoRevision=null,promoBusy=false,promoSavedCode='';
  function promoSync() {
    const f=promoForm.elements;
    f.code.required=f.enabled.checked;
    promoFields.disabled=promoBusy||promoRevision===null;
    promoSave.disabled=promoBusy||promoRevision===null||!promoForm.checkValidity();
    if(promoDelete){promoDelete.hidden=!promoSavedCode;promoDelete.disabled=promoBusy||promoRevision===null;}
    byId('promo-reload').disabled=promoBusy;
  }
  async function loadPromo(write=false, remove=false) {
    if(!owner()||promoBusy||(write&&!remove&&(promoRevision===null||!promoForm.reportValidity())))return;
    const f=promoForm.elements;
    const opts=write?{method:'PATCH',headers:{'Content-Type':'application/json'},body:JSON.stringify(remove?{
      revision:promoRevision,enabled:false,code:'',percent:1
    }:{
      revision:promoRevision,enabled:f.enabled.checked,code:f.code.value.trim().toUpperCase(),percent:Number(f.percent.value)
    })}:{};
    promoBusy=true;promoSync();
    promoStatus.textContent=remove?'Видалення…':write?'Збереження…':'Оновлення…';
    try{
      const v=await call('/api/medar-settings?section=promo',opts);
      if(!Number.isInteger(v.revision)||typeof v.enabled!=='boolean'||typeof v.code!=='string'||!Number.isInteger(v.percent))throw Error('invalid');
      f.code.value=v.code;f.enabled.checked=v.enabled;f.percent.value=String(v.percent);
      promoSavedCode=v.code;
      promoRevision=v.revision;promoStatus.textContent=remove?'Промокод видалено':write?'Збережено':'';
      if(write)window.MedarStore?.notifyAdminSync?.('settings');
    }catch(e){
      promoRevision=null;promoStatus.textContent=e.status===409?'Налаштування змінилися. Оновіть дані.':'Налаштування недоступні.';
    }finally{promoBusy=false;promoSync();}
  }
  promoForm.addEventListener('input',promoSync);
  promoForm.addEventListener('submit',e=>{e.preventDefault();loadPromo(true);});
  if(promoDelete)promoDelete.addEventListener('click',()=>{if(confirm('Видалити збережений промокод?'))loadPromo(true,true);});
  byId('promo-reload').addEventListener('click',()=>loadPromo());
  const bannerForm=byId('promo-banner-form'),bannerEn=byId('promo-banner-enabled'),bannerTxt=byId('promo-banner-text'),
    bannerBadge=byId('promo-banner-badge'),bannerLinkTxt=byId('promo-banner-link-text'),bannerLinkUrl=byId('promo-banner-link-url'),
    bannerBadgeRu=byId('promo-banner-badge-ru'),bannerLinkTxtRu=byId('promo-banner-link-text-ru'),bannerTxtRu=byId('promo-banner-text-ru'),
    bannerClosable=byId('promo-banner-closable'),bannerDot=byId('promo-banner-dot'),bannerPreview=byId('promo-banner-preview'),
    bannerSt=byId('promo-banner-status');
  const bannerPresets={
    holiday:{badge:'ВАЖЛИВО',text:'Святковий графік: замовлення після 30 грудня відправимо 2 січня',linkText:'Детальніше →',linkUrl:'/contacts',badgeRu:'ВАЖНО',textRu:'Праздничный график: заказы после 30 декабря отправим 2 января',linkTextRu:'Подробнее →',closable:true,showDot:true},
    shipping:{badge:'АКЦІЯ',text:'Безкоштовна доставка Новою Поштою та Укрпоштою при замовленні від 1 000 ₴',linkText:'До каталогу →',linkUrl:'/catalog',badgeRu:'АКЦИЯ',textRu:'Бесплатная доставка Новой Почтой и Укрпочтой при заказе от 1 000 ₴',linkTextRu:'В каталог →',closable:true,showDot:true},
    boxes:{badge:'ХІТ',text:'Зберіть подарунковий бокс з улюблених сортів меду та крем-меду',linkText:'Обрати бокс →',linkUrl:'/catalog?cat=gifts',badgeRu:'ХИТ',textRu:'Соберите подарочный бокс из любимых сортов мёда и крем-мёда',linkTextRu:'Выбрать бокс →',closable:true,showDot:true},
    tech:{badge:'ІНФО',text:'Оновлюємо каталог та ціни — оформлення замовлень працює у звичайному режимі',linkText:'Перейти в каталог →',linkUrl:'/catalog',badgeRu:'ИНФО',textRu:'Обновляем каталог и цены — оформление заказов работает в обычном режиме',linkTextRu:'Перейти в каталог →',closable:true,showDot:true}
  };
  function currentBannerDraft(){
    return {
      enabled:Boolean(bannerEn?.checked),
      badge:String(bannerBadge?.value||'').trim().slice(0,24),
      text:String(bannerTxt?.value||'').trim().slice(0,200),
      linkText:String(bannerLinkTxt?.value||'').trim().slice(0,40),
      linkUrl:String(bannerLinkUrl?.value||'').trim().slice(0,240),
      badgeRu:String(bannerBadgeRu?.value||'').trim().slice(0,24),
      textRu:String(bannerTxtRu?.value||'').trim().slice(0,200),
      linkTextRu:String(bannerLinkTxtRu?.value||'').trim().slice(0,40),
      closable:bannerClosable?Boolean(bannerClosable.checked):true,
      showDot:bannerDot?Boolean(bannerDot.checked):true
    };
  }
  function renderBannerPreview(){
    if(!bannerPreview)return;
    const d=currentBannerDraft();
    bannerPreview.replaceChildren();
    if(d.showDot){
      const dot=document.createElement('span');
      dot.style.cssText='width:8px;height:8px;border-radius:999px;background:#F5B335;display:inline-block;flex-shrink:0;';
      bannerPreview.append(dot);
    }
    if(d.badge){
      const b=document.createElement('span');
      b.textContent=d.badge;
      b.style.cssText='background:#F5B335;color:#1C1917;font-size:10.5px;font-weight:800;letter-spacing:.04em;text-transform:uppercase;padding:2px 9px;border-radius:999px;line-height:1.4;flex-shrink:0;';
      bannerPreview.append(b);
    }
    const t=document.createElement('span');
    t.textContent=d.text||'Введіть текст оголошення…';
    t.style.cssText='font-weight:600;opacity:'+(d.text?'1':'.55')+';';
    bannerPreview.append(t);
    if(d.linkText){
      const l=document.createElement('span');
      l.textContent=d.linkText;
      l.style.cssText='color:#FCD34D;font-weight:700;text-decoration:underline;text-underline-offset:3px;flex-shrink:0;';
      bannerPreview.append(l);
    }
    if(d.closable){
      const x=document.createElement('span');
      x.innerHTML='<svg width="14" height="14" viewBox="0 0 14 14" fill="none" aria-hidden="true"><path d="M3.5 3.5L10.5 10.5M10.5 3.5L3.5 10.5" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>';
      x.style.cssText='position:absolute;right:10px;top:50%;transform:translateY(-50%);width:26px;height:26px;display:inline-flex;align-items:center;justify-content:center;opacity:.72;';
      bannerPreview.append(x);
    }
    bannerPreview.style.opacity=d.enabled?'1':'.5';
  }
  function loadBanner(){
    if(!bannerForm)return;
    const b=(typeof store==='object'&&store?.promoBanner)||{...bannerPresets.boxes,enabled:false};
    const translatedField = key => b[key+'Ru'] || Object.values(bannerPresets).find(preset => preset[key] === b[key])?.[key+'Ru'] || '';
    if(bannerEn)bannerEn.checked=Boolean(b.enabled);
    if(bannerBadge)bannerBadge.value=typeof b.badge==='string'?b.badge:'';
    if(bannerTxt)bannerTxt.value=typeof b.text==='string'?b.text:'';
    if(bannerLinkTxt)bannerLinkTxt.value=typeof b.linkText==='string'?b.linkText:'';
    if(bannerLinkUrl)bannerLinkUrl.value=typeof b.linkUrl==='string'?b.linkUrl:'';
    if(bannerBadgeRu)bannerBadgeRu.value=translatedField('badge');
    if(bannerTxtRu)bannerTxtRu.value=translatedField('text');
    if(bannerLinkTxtRu)bannerLinkTxtRu.value=translatedField('linkText');
    if(bannerClosable)bannerClosable.checked=b.closable!==false;
    if(bannerDot)bannerDot.checked=b.showDot!==false;
    renderBannerPreview();
  }
  if(bannerForm){
    loadBanner();
    bannerForm.addEventListener('input',renderBannerPreview);
    bannerForm.addEventListener('change',renderBannerPreview);
    bannerForm.querySelectorAll('[data-banner-preset]').forEach(btn=>{
      btn.addEventListener('click',()=>{
        const preset=btn.dataset.bannerPreset;
        const p={...bannerPresets[preset]};
        if (!p.text) return;
        if (preset==='shipping' && saved?.delivery) {
          const limit=savedFree().toLocaleString('uk-UA');
          p.text=p.text.replace('1 000',limit);
          p.textRu=p.textRu.replace('1 000',limit);
        }
        if(bannerBadge)bannerBadge.value=p.badge;
        if(bannerTxt)bannerTxt.value=p.text;
        if(bannerLinkTxt)bannerLinkTxt.value=p.linkText;
        if(bannerLinkUrl)bannerLinkUrl.value=p.linkUrl;
        if(bannerBadgeRu)bannerBadgeRu.value=p.badgeRu||'';
        if(bannerTxtRu)bannerTxtRu.value=p.textRu||'';
        if(bannerLinkTxtRu)bannerLinkTxtRu.value=p.linkTextRu||'';
        if(bannerClosable)bannerClosable.checked=p.closable;
        if(bannerDot)bannerDot.checked=p.showDot;
        if(bannerEn)bannerEn.checked=true;
        renderBannerPreview();
      });
    });
    bannerForm.addEventListener('submit',e=>{
      e.preventDefault();
      if(typeof store!=='object'||!store)return;
      store.promoBanner=currentBannerDraft();
      if(typeof persist==='function')persist();
      else if(typeof MedarStore?.save==='function')MedarStore.save(store);
      try{sessionStorage.removeItem('medar-promo-dismissed');}catch{}
      if(bannerSt)bannerSt.textContent=store.promoBanner.enabled&&store.promoBanner.text?'Банер акції збережено!':'Банер вимкнено.';
    });
  }
  function tabStop(tab) {
    for (const button of controls) button.tabIndex = button === tab ? 0 : -1;
  }
  function activate(id) {
    if (!owner()) return;
    const selected = controls.find(button => targetOf(button) === id);
    if (!selected) return;
    if(id!=='settings-payment')clearDrafts();
    active = id;
    tabStop(selected);
    for (const button of controls) {
      const panel = targetOf(button);
      button.setAttribute('aria-selected', String(button === selected));
      byId(panel).hidden = panel !== id;
    }
    if (id === 'settings-payment' && !payDirty()) updatePayment();
    if (id === 'settings-delivery' && !dirty()) updateDelivery();
    if (id === 'settings-promo') loadPromo();
    if (id === 'settings-feeds') renderFeed();
  }
  controls.forEach(button => button.addEventListener('click',() => {
    if (!owner()) return;
    const next = targetOf(button);
    if (next !== active) activate(next);
    else tabStop(button);
  }));
  // Moving focus does not activate a tab or start a settings request.
  // Native button Enter/Space uses the same activation as a mouse or tap.
  menu.addEventListener('keydown', event => {
    if (!owner() || event.altKey || event.ctrlKey || event.metaKey) return;
    const index = controls.indexOf(event.target), count = controls.length;
    if (index < 0) return;
    let next;
    if (event.key === 'ArrowLeft') next = (index + count - 1) % count;
    else if (event.key === 'ArrowRight') next = (index + 1) % count;
    else if (event.key === 'Home') next = 0;
    else if (event.key === 'End') next = count - 1;
    else return;
    event.preventDefault();
    tabStop(controls[next]);
    controls[next].focus();
  });
  menu.addEventListener('focusout', event => {
    if (!menu.contains(event.relatedTarget)) tabStop(controls.find(button => targetOf(button) === active));
  });
  window.MedarSettings = {render(visible) {
    if (visible && !open) activate(active);
    else if (visible && active === 'settings-feeds') renderFeed();
    if(!visible && open)clearDrafts();
    open = visible;
  }};
})();
