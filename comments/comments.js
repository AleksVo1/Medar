(() => {
  'use strict';
  const config = document.currentScript?.dataset;
  const cityDataUrl = new URL('../assets/ua-review-cities.json', document.currentScript.src);
  let cityNames;
  let cityRequest;
  const foldCity = value => value.normalize('NFC').replace(/[’ʼ]/g,"'").toLocaleLowerCase('uk-UA');
  const enabled = config?.commentsEnabled === 'true';
  const devAuth = enabled && config?.commentsLocalAuth === 'true'
    && ['localhost','127.0.0.1','[::1]'].includes(location.hostname);
  const statuses = {pending:'На модерації',approved:'Схвалені',rejected:'Відхилені',hidden:'Приховані'};
  const actions = {approved:'Схвалити',rejected:'Відхилити',hidden:'Приховати'};
  const transitions = {pending:['approved','rejected'],approved:['hidden'],rejected:[],hidden:['approved']};
  const requests = '/api';
  const catalog = requests+'/medar-catalog';
  let products = new Map();
  const ID = /^[A-Za-z0-9][A-Za-z0-9_-]{0,95}$/;
  const utfLen = value => Array.from(value).length;
  const get = (root, sel) => root.querySelector(sel);
  const dateFmt = new Intl.DateTimeFormat('uk-UA',{day:'2-digit',month:'2-digit',year:'numeric',timeZone:'Europe/Kyiv'});
  const publicTemplate = `
    <div class="mc-row">
      <button id="mc-add-comment" type="button" class="btn-glass" aria-expanded="false" aria-controls="mc-public-form" hidden>Додати коментар</button>
      <button id="mc-public-retry" type="button" class="btn-glass" hidden>Повторити</button>
    </div>
    <p role="status" id="mc-public-status"></p>
    <form id="mc-public-form" class="mc-stack" hidden>
      <input name="contactWebsite" type="text" hidden tabindex="-1" autocomplete="off">
      <div class="mc-review-identity">
        <div class="mc-field"><label for="mc-display-name">Ім’я</label><input id="mc-display-name" name="displayName" maxlength="80" type="text" autocomplete="nickname" required></div>
        <div class="mc-field"><label for="mc-city">Місто в Україні (необов’язково)</label><input id="mc-city" name="city" maxlength="100" type="text" list="mc-city-options" autocomplete="off"><datalist id="mc-city-options"></datalist></div>
      </div>
      <div class="mc-field"><label for="mc-text">Коментар</label><textarea id="mc-text" name="text" maxlength="2000" rows="2" required aria-describedby="mc-public-hint"></textarea></div>
      <div class="mc-review-actions">
        <fieldset class="mc-rating" aria-label="Оцінка від 1 до 5"><div class="mc-stars">
          ${[1,2,3,4,5].map(n=>`<label><input type="radio" name="rating" value="${n}" aria-label="${n} з 5" ${n===5?'checked':''} required><span aria-hidden="true">★</span></label>`).join('')}
        </div></fieldset>
        <div class="mc-row"><button type="submit" id="mc-send" class="btn-ink">Надіслати на модерацію</button></div>
      </div>
      <p class="mc-hint" id="mc-public-hint">Після схвалення коментар з’явиться на сайті.</p>
      <p role="status" id="mc-public-receipt"></p>
    </form>
    <ul id="mc-public-list" class="mc-list"></ul>`;
  const adminTemplate = `
    <h2 id="mc-admin-heading">Модерація коментарів</h2>
    <div class="mc-admin-card admin-card mc-stack">
      <form id="mc-dev-auth" hidden class="mc-stack" autocomplete="off">
        <div class="mc-field"><label for="mc-dev-token">Ключ</label><input id="mc-dev-token" type="password" autocomplete="off" required></div>
        <div class="mc-row"><button type="submit" class="btn-amber">Підключити</button><button id="mc-dev-disconnect" type="button" hidden>Від’єднати</button></div>
      </form>
      <div class="mc-field mc-status">
        <label for="mc-moderation-status">Статус</label>
        <select id="mc-moderation-status" disabled></select>
      </div>
      <p role="status" id="mc-admin-status"></p>
      <div class="mc-row"><button id="mc-admin-retry" type="button" hidden>Повторити</button></div>
      <ul id="mc-admin-list" class="mc-list"></ul>
    </div>`;

  function node(tag, text, className) {
    const item = document.createElement(tag);
    if (text != null) item.textContent = text;
    if (className) item.className = className;
    return item;
  }
  function notify(el, message = '', tone = '') {
    el.textContent = message;
    el.dataset.tone = tone;
  }
  function validRow(row) {
    return row && typeof row.id === 'string' && ID.test(row.id)
      && typeof row.productId === 'string' && ID.test(row.productId)
      && (row.displayName === null || typeof row.displayName === 'string' && utfLen(row.displayName) <= 80)
      && typeof row.text === 'string' && !!row.text.trim() && utfLen(row.text) <= 2000
      && typeof row.createdAt === 'string' && Number.isFinite(Date.parse(row.createdAt));
  }
  function rowsFrom(payload) {
    if (!Array.isArray(payload?.comments) || payload.comments.length > 100 || !payload.comments.every(validRow)
      || payload.comments.length !== new Set(payload.comments.map(comment => comment.id)).size) {
      throw new Error('invalid comments receipt');
    }
    return payload.comments;
  }
  async function api(path, options = {}) {
    const {method='GET', body, token} = options;
    const url = new URL(path, location.origin);
    if (url.origin !== location.origin || !url.pathname.startsWith(requests + '/')) throw new Error('invalid API route');
    const headers = new Headers({Accept:'application/json'});
    if (body !== undefined) headers.set('Content-Type','application/json');
    if (devAuth && token) headers.set('Authorization','Bearer ' + token);
    const ac = new AbortController();
    const timeout = setTimeout(()=>ac.abort(), 9000);
    try {
      const r = await fetch(url,{method,headers,body:body===undefined?undefined:JSON.stringify(body),
        credentials:'same-origin',redirect:'error',cache:'no-store',mode:'same-origin',signal:ac.signal});
      if ([401,403,409,429].includes(r.status)) {
        const auth = new Error('unauthorized');
        auth.status = r.status;
        throw auth;
      }
      if (!r.ok || !r.headers.get('content-type')?.toLowerCase().includes('application/json')
        || method==='POST' && r.status!==201) throw new Error('invalid API response');
      return await r.json();
    } finally { clearTimeout(timeout); }
  }

  function entry(comment, product = null) {
    const row = node('li',null,'mc-entry');
    row.dataset.commentId = comment.id;
    const top = node('div', null, 'mc-entry-head');
    const identity = node('div',null,'mc-entry-identity');
    identity.append(node('h3',comment.displayName?.trim() || 'Гість'));
    if (comment.city) identity.append(node('span',comment.city,'mc-entry-city'));
    top.append(identity);
    if (comment.createdAt) {
      const date = node('time',dateFmt.format(new Date(comment.createdAt)));
      date.dateTime = comment.createdAt;
      top.append(date);
    }
    row.append(top);
    if (Number.isInteger(comment.rating) && comment.rating>=1 && comment.rating<=5) {
      const rating = node('span','★'.repeat(comment.rating)+'☆'.repeat(5-comment.rating),'mc-entry-rating');
      rating.setAttribute('role','img');
      rating.setAttribute('aria-label',comment.rating+' з 5');
      row.append(rating);
    }
    if (product) row.append(node('p',product,'mc-product'));
    row.append(node('p',comment.text,'mc-body'));
    return row;
  }

  function fromLegacy(item,index) {
    const parts = /^(\d{2})\.(\d{2})\.(\d{4})$/.exec(String(item.date||''));
    const date = parts ? parts[3]+'-'+parts[2]+'-'+parts[1]+'T12:00:00Z' : null;
    return {
      id:'legacy-'+index,
      displayName:typeof item.author==='string'?item.author:null,
      city:typeof item.city==='string'?item.city:null,
      rating:item.rating,
      text:item.text,
      createdAt:date && Number.isFinite(Date.parse(date)) ? date : null
    };
  }

  function mountPublic(anchor, productId, previous, previousReviews, allowLive, onCount) {
    if (!anchor || typeof productId !== 'string' || !ID.test(productId)) return;
    const live = enabled && allowLive && (products.has(productId) || window.MedarPublished?.has(productId) === true);
    if (previous?.dataset.productComments === productId && previous.dataset.liveReviews === String(live)) {
      anchor.replaceWith(previous);
      return previous;
    }
    const root = node('div',null,'medar-comments medar-comments--public mc-stack');
    root.dataset.productComments = productId;
    root.dataset.liveReviews = String(live);
    root.innerHTML = publicTemplate; // Static interface text only. API data is rendered as text nodes.
    anchor.replaceWith(root);
    const route = catalog+'?action=comments&product='+encodeURIComponent(productId);
    const add = get(root,'#mc-add-comment');
    const form = get(root,'#mc-public-form');
    const name = get(root,'#mc-display-name');
    const city = get(root,'#mc-city');
    const cityOptions = get(root,'#mc-city-options');
    const text = get(root,'#mc-text');
    const receive = get(root,'#mc-public-receipt');
    const list = get(root,'#mc-public-list');
    const status = get(root,'#mc-public-status');
    const legacy = Array.isArray(previousReviews) ? previousReviews.filter(item=>item && typeof item.text==='string').map(fromLegacy) : [];
    function showReviews(approved) {
      const ordered = [...approved,...legacy].sort((a,b)=>(Date.parse(b.createdAt)||0)-(Date.parse(a.createdAt)||0));
      list.replaceChildren(...ordered.map(comment=>entry(comment)));
    }
    showReviews([]);
    if (!live) return root;
    const retry = get(root,'#mc-public-retry');
    const send = get(root,'#mc-send');
    let ready=false, loading=false, posting=false, reviewDetails=false;
    async function loadList() {
      if (loading || posting) return;
      ready=false; loading=true; add.hidden=true; form.hidden=true; retry.hidden=true;
      list.setAttribute('aria-busy','true');
      notify(status,'Завантаження…');
      try {
        const payload=await api(route);
        const data = rowsFrom(payload).filter(comment=>comment.productId===productId
          && (!Object.hasOwn(comment,'status') || comment.status==='approved'));
        showReviews(data);
        root.dataset.approvedCount = String(data.length);
        if (root.isConnected) onCount?.(data.length);
        add.hidden=false;
        reviewDetails=payload.reviewDetails===true;
        const stars=get(root,'.mc-rating');
        stars.hidden=!reviewDetails;
        stars.disabled=!reviewDetails;
        city.closest('.mc-field').hidden=!reviewDetails;
        city.disabled=!reviewDetails;
        ready=true;
        notify(status);
      } catch {
        notify(status,'Коментарі тимчасово недоступні.','error');
        retry.hidden=false;
      } finally { loading=false; list.removeAttribute('aria-busy'); }
    }
    add.addEventListener('click',()=>{
      const open=form.hidden;
      form.hidden=!open;
      add.setAttribute('aria-expanded',String(open));
      if (open && reviewDetails && !cityOptions.childElementCount) {
        cityRequest ||= fetch(cityDataUrl,{credentials:'same-origin',mode:'same-origin'})
          .then(r=>{if(!r.ok) throw Error('city list');return r.json();})
          .then(items=>{
            if (!Array.isArray(items) || items.length>1000 || items.some(item=>typeof item!=='string')) throw Error('city list');
            cityNames=new Map(items.map(item=>[foldCity(item),item]));
            return items;
          }).catch(()=>{cityRequest=null;return [];});
        void cityRequest.then(items=>{
          if (cityOptions.childElementCount) return;
          cityOptions.append(...items.map(item=>{const option=node('option');option.value=item;return option;}));
        });
      }
    });
    city.addEventListener('input',()=>city.setCustomValidity(''));
    name.addEventListener('input',()=>name.setCustomValidity(''));
    retry.addEventListener('click',loadList);
    text.addEventListener('input',()=>text.removeAttribute('aria-invalid'));
    form.addEventListener('submit',async e=>{
      e.preventDefault();
      if (!ready || posting) return;
      const cityValue=city.value.trim();
      const matched=cityValue&&cityNames?.get(foldCity(cityValue));
      if (!name.value.trim()) {name.setCustomValidity('Вкажіть ім’я.');name.reportValidity();return;}
      if (cityValue && cityNames && !matched) {city.setCustomValidity('Оберіть місто зі списку.');city.reportValidity();return;}
      const rating = Number(new FormData(form).get('rating'));
      if (reviewDetails && (!Number.isInteger(rating) || rating<1 || rating>5)) return;
      const body = {displayName:name.value.trim(), text:text.value.trim(), contactWebsite:form.elements.contactWebsite.value,
        ...(reviewDetails?{city:matched||cityValue||null,rating}:{})};
      if (!body.text || utfLen(body.text)>2000 || utfLen(body.displayName)>80) {
        text.setAttribute('aria-invalid','true'); text.focus();
        notify(receive,'Напишіть коментар.','error');
        return;
      }
      posting=true; send.disabled=true; name.readOnly=true; text.readOnly=true; city.readOnly=true;
      notify(receive,'Завантаження…');
      try {
        const result = (await api(route,{method:'POST',body})).comment;
        if (!validRow(result) || result.productId!==productId || result.status!=='pending' || reviewDetails && (result.rating!==rating || foldCity(result.city||'')!==foldCity(body.city||''))) throw new Error('unexpected comment receipt');
        form.reset();
        notify(receive,'Коментар надіслано на модерацію.','success');
      } catch {
        notify(receive,'Не вдалося надіслати. Спробуйте ще раз.','error');
      } finally { posting=false; send.disabled=false; name.readOnly=false; text.readOnly=false; city.readOnly=false; }
    });
    void loadList();
    return root;
  }

  let moderator = null;
  let testToken = '';
  function setModerator(container, show, isOwner, productLabel) {
    if (!container || !enabled) return;
    if (!isOwner) testToken='';
    if (!show || !isOwner) {
      moderator?.close();
      moderator=null;
      return;
    }
    if (moderator) return;
    moderator = mountModerator(container,productLabel);
  }

  function mountModerator(container, productLabel) {
    const root = node('section',null,'medar-comments medar-comments--admin mc-stack');
    root.setAttribute('aria-labelledby','mc-admin-heading');
    // Do not put any credentials or content from comments into template strings.
    root.innerHTML=adminTemplate;
    container.replaceChildren(root);
    const filter = get(root,'#mc-moderation-status');
    const list = get(root,'#mc-admin-list');
    const status = get(root,'#mc-admin-status');
    const retry = get(root,'#mc-admin-retry');
    const auth = get(root,'#mc-dev-auth');
    const tokenInput = get(root,'#mc-dev-token');
    const disconnect = get(root,'#mc-dev-disconnect');
    const tokenSubmit = get(auth,'button[type="submit"]');
    // Public builds do not retain even the inactive local token form.
    if (!devAuth) auth.remove();
    else auth.hidden=false;
    const filterOptions = [['all','Всі'],...Object.entries(statuses)];
    for (const [value,label] of filterOptions) {
      const x=node('option',label); x.value=value; filter.append(x);
    }
    filter.value='all';
    let epoch=0, modifying=false, authorized=false;
    const adminUrl=catalog+'?action=moderation';
    const current = version => root.isConnected && version===epoch;
    function blocked(error, message) {
      authorized=false; list.replaceChildren(); filter.disabled=true; retry.hidden=false;
      if (error?.status===401 || error?.status===403) {
        testToken=''; disconnect.hidden=true;
        notify(status,'Увійдіть, щоб модерувати коментарі.','error');
      } else notify(status,message,'error');
    }

    async function loadQueue(refreshNotice='') {
      const version=++epoch;
      const category=filter.value;
      retry.hidden=true; tokenSubmit.disabled=true;
      list.replaceChildren(); list.setAttribute('aria-busy','true');
      notify(status,'Завантаження…');
      try {
        const payload = await api(adminUrl+'&status='+encodeURIComponent(category),{token:testToken});
        const data = rowsFrom(payload);
        if (category==='all') {
          if (!data.every(comment=>Object.hasOwn(statuses,comment.status))) throw new Error('wrong moderation status');
        } else if (!data.every(comment=>comment.status===category)) throw new Error('wrong moderation status');
        if (!current(version)) return;
        authorized=true; filter.disabled=false; disconnect.hidden=!testToken;
        list.replaceChildren(...data.map(comment=>{
          const row=entry(comment,productLabel?.(comment.productId)||comment.productId);
          if (category==='all') {
            const stBadge=node('span',statuses[comment.status]||comment.status,'mc-meta');
            stBadge.style.cssText='display:inline-flex;align-items:center;padding:2px 8px;border-radius:999px;font-size:11px;font-weight:700;background:#f4efe7;color:#57534e;width:max-content;';
            row.prepend(stBadge);
          }
          const controls=node('div',null,'mc-row');
          for (const value of (transitions[comment.status]||[])) {
            const button=node('button',actions[value],value==='approved'?'btn-amber':'');
            button.type='button'; button.dataset.action=value;
            button.addEventListener('click',()=>change(comment,value));
            controls.append(button);
          }
          if (controls.childElementCount) row.append(controls);
          return row;
        }));
        notify(status,refreshNotice || (data.length?'':'Немає коментарів із цим статусом.'),refreshNotice?'success':'');
      } catch(error) {
        if (current(version)) blocked(error,'Не вдалося завантажити коментарі.');
      } finally {
        if (current(version)) { list.removeAttribute('aria-busy'); tokenSubmit.disabled=false; }
      }
    }

    async function change(original, value) {
      if (!authorized || modifying || original.status!==filter.value || !transitions[original.status]?.includes(value)) return;
      modifying=true;
      const version=epoch;
      const buttons=Array.from(list.querySelectorAll('button'));
      buttons.forEach(button=>{button.disabled=true;});
      filter.disabled=true; tokenSubmit.disabled=true;
      notify(status,'Завантаження…');
      try {
        const result = (await api(adminUrl+'&comment='+encodeURIComponent(original.id),{method:'PATCH',body:{status:value},token:testToken})).comment;
        if (!validRow(result) || result.id!==original.id || result.productId!==original.productId || result.status!==value) throw new Error('invalid moderation receipt');
        if (!current(version)) return;
        modifying=false;
        await loadQueue('Коментар оновлено.');
      } catch(error) {
        if (!current(version)) return;
        if (error?.status===401 || error?.status===403) blocked(error,'Не вдалося оновити коментар.');
        else {
          filter.disabled=false; tokenSubmit.disabled=false; buttons.forEach(button=>{button.disabled=false;});
          notify(status,'Не вдалося оновити коментар.','error');
        }
      } finally { modifying=false; }
    }

    filter.addEventListener('change',()=>{if (!modifying) void loadQueue();});
    retry.addEventListener('click',()=>{if (!modifying) void loadQueue();});
    auth.addEventListener('submit',event=>{
      event.preventDefault();
      if (!devAuth || modifying || !tokenInput.value.trim()) return;
      testToken=tokenInput.value.trim();
      tokenInput.value='';
      void loadQueue();
    });
    disconnect.addEventListener('click',()=>{if (!modifying) {testToken=''; void loadQueue();}});
    void loadQueue();
    return {close(){ epoch++; container.replaceChildren(); }};
  }

  // Render only existing catalogue entries; URL/images/stock remain managed by the
  // current storefront. No Prom import or local stock upload is performed.
  async function loadProducts() {
    if (!enabled || /(^|\.)github\.io$/.test(location.hostname)) return false;
    try {
      const result = await api(catalog+'?action=products');
      if (!Array.isArray(result?.products) || result.products.length > 100) return false;
      products = new Map(result.products.filter(row => row && ID.test(row.id)
        && Number.isSafeInteger(row.price_kop) && row.price_kop >= 0
        && typeof row.name === 'string' && typeof row.description === 'string'
        // The existing templates also render the fields in HTML attributes.
        && !/[<>&"']/u.test(row.name+row.description)).map(row=>[row.id,row]));
      return products.size>0;
    } catch { return false; }
  }
  function applyProducts(list) {
    for (const product of list) {
      const row=products.get(product.id);
      if (!row || !product.variants?.length) continue;
      product.name=row.name;
      if (row.description) product.desc=row.description;
      product.variants[0].price=row.price_kop/100;
    }
  }
  window.MedarComments=Object.freeze({enabled,mountPublic,setModerator,loadProducts,applyProducts});
})();
