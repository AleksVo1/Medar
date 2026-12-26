(() => {
  'use strict';
  const byId = id => document.getElementById(id);
  const oldPane = byId('apanel-customers'), customers = byId('crm-customers'), root = byId('crm-contact-inbox');
  if (!oldPane || !customers || !root) return;

  // Move Contact Inbox into its own dedicated tab panel without altering server HTML structure.
  let pane = byId('apanel-inquiries');
  const workspace = byId('workspace');
  const customersTab = byId('atab-customers');
  if (!pane && workspace && customersTab) {
    pane = document.createElement('section');
    pane.id = 'apanel-inquiries';
    pane.hidden = true;
    pane.setAttribute('aria-labelledby', 'inquiries-page-title');
    const head = document.createElement('header');
    head.className = 'mci-page-head';
    const h1 = document.createElement('h1');
    h1.id = 'inquiries-page-title';
    h1.tabIndex = -1;
    h1.textContent = 'Звернення з сайту';
    const sub = document.createElement('p');
    sub.textContent = 'Повідомлення, залишені клієнтами через форму зворотного зв’язку.';
    head.append(h1, sub);
    root.open = false;
    pane.append(head, root);
    workspace.append(pane);

    const li = document.createElement('li');
    const tabBtn = document.createElement('button');
    tabBtn.id = 'atab-inquiries';
    tabBtn.type = 'button';
    tabBtn.className = 'ms-row';
    tabBtn.setAttribute('aria-controls', 'apanel-inquiries');
    tabBtn.setAttribute('aria-pressed', 'false');
    tabBtn.innerHTML = '<svg aria-hidden="true" focusable="false" class="ms-icon" viewBox="0 0 24 24"><use href="#mi-comment"></use></svg><span>Звернення</span>';
    li.append(tabBtn);
    customersTab.closest('li')?.after(li);

    const hideInquiries = (nextBtn = null) => {
      pane.hidden = true;
      tabBtn.setAttribute('aria-pressed', 'false');
      tabBtn.removeAttribute('aria-current');
      if (oldPane) oldPane.hidden = false;
      if (nextBtn?.id === 'atab-customers') customers.open = true;
      const giftsPane = byId('apanel-gifts');
      if (giftsPane && document.querySelector('#atab-bom[aria-pressed="true"]')) giftsPane.hidden = false;
    };
    tabBtn.addEventListener('click', () => {
      // Match the visibility mechanism that renderAdmin uses to reopen each panel.
      workspace.querySelectorAll(':scope > [id^="apanel-"]').forEach(el => {
        if (el === pane) return;
        if (['apanel-inv', 'apanel-pos', 'apanel-ord', 'apanel-customers'].includes(el.id)) {
          el.classList.add('hidden');
        } else {
          el.hidden = true;
        }
      });
      const stageKpis = byId('stage-a-kpis');
      const wsTitle = byId('admin-workspace-title');
      const wsSearch = byId('admin-q');
      const wsAdd = byId('btn-add-prod');
      if (stageKpis) stageKpis.hidden = true;
      if (wsTitle) wsTitle.hidden = true;
      if (wsSearch) wsSearch.hidden = true;
      if (wsAdd) wsAdd.classList.add('hidden');
      document.querySelectorAll('.ms-row[aria-pressed]').forEach(b => b.setAttribute('aria-pressed', 'false'));
      document.querySelectorAll('.ms-row[aria-current]').forEach(b => b.removeAttribute('aria-current'));
      tabBtn.setAttribute('aria-pressed', 'true');
      tabBtn.setAttribute('aria-current', 'page');
      pane.hidden = false;
      root.open = true;
      const cg = byId('ms-crumb-group'), ct = byId('ms-crumb-tab');
      if (cg) cg.textContent = 'Робота';
      if (ct) ct.textContent = 'Звернення';
      h1.focus({ preventScroll: true });
      if (typeof loadList === 'function') void loadList();
    });
    document.addEventListener('click', e => {
      const btn = e.target.closest('button.ms-row');
      if (btn && btn !== tabBtn && !pane.hidden) hideInquiries(btn);
    });
    window.addEventListener('hashchange', () => {
      if (!pane.hidden) hideInquiries();
    });
  }
  pane = pane || oldPane;
  const standalone = pane.id === 'apanel-inquiries';

  const summary = root.querySelector('summary');
  const list = byId('crm-contact-list'), refresh = byId('crm-contact-refresh'), more = byId('crm-contact-more');
  const status = byId('crm-contact-status'), card = byId('crm-contact-card'), fields = byId('crm-contact-fields');
  const heading = byId('crm-contact-topic'), close = byId('crm-contact-close'), detailStatus = byId('crm-contact-detail-status');
  const name = byId('crm-contact-name'), contact = byId('crm-contact-value'), message = byId('crm-contact-message');
  const search = byId('crm-contact-search'), copy = byId('crm-contact-copy');
  function filterList() {
    const term = search.value.trim().toLocaleLowerCase('uk');
    let matches = 0;
    for (const [id, row] of rows) {
      const match = row.topic.toLocaleLowerCase('uk').includes(term);
      row.button.parentElement.hidden = !match;
      if (match) matches++;
      else if (selected === id) closeDetail();
    }
    if (rows.size) status.textContent = matches ? '' : 'Звернень не знайдено';
  }
  search.addEventListener('input', filterList);
  copy.addEventListener('click', async () => {
    const id = selected;
    try {
      await navigator.clipboard.writeText(contact.textContent);
      if (selected === id) copy.textContent = 'Скопійовано';
    } catch {
      if (selected === id) detailStatus.textContent = 'Скопіюйте контакт вручну';
    }
  });
  const toggle = byId('crm-contact-toggle');
  const filters = [...root.querySelectorAll('[data-filter]')];
  const labels = {all:'Усі', new:'Нові', done:'Опрацьовані'};
  const validStatus = value => value === 'new' || value === 'done';
  let filter = 'all', totals = null, saveRequest = null;
  function renderFilters() {
    for (const button of filters) {
      const key = button.dataset.filter;
      button.setAttribute('aria-pressed', String(key === filter));
      button.textContent = labels[key] + (totals ? ' (' + (key === 'all' ? totals.new + totals.done : totals[key]) + ')' : '');
    }
  }
  for (const button of filters) button.addEventListener('click', () => {
    if (filter === button.dataset.filter || !available() || saveRequest) return;
    filter = button.dataset.filter;
    reset();
    void loadList();
  });
  function setRowStatus(row, value) {
    row.status = value;
    row.button.dataset.status = value;
    row.button.querySelector('.mci-person small').textContent = value === 'new' ? 'Нове' : 'Опрацьовано';
  }
  function showToggle(value) {
    toggle.hidden = false;
    toggle.dataset.status = value;
    toggle.textContent = value === 'new' ? 'Позначити опрацьованим' : 'Повернути в нові';
  }
  const issue = 'Не вдалося завантажити звернення.';
  const empty = 'Звернень поки немає.';
  const format = new Intl.DateTimeFormat('uk-UA', {dateStyle:'short', timeStyle:'short', timeZone:'Europe/Kyiv'});
  const uuid = value => typeof value === 'string' && /^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i.test(value);
  const actualText = (value,max) => typeof value === 'string' && value.trim().length > 0 && [...value].length <= max;
  const actualDate = value => typeof value === 'string' && Number.isFinite(Date.parse(value));
  const pos = value => Number.isSafeInteger(value) && value > 0;
  let listRequest = null, detailRequest = null, selected = null, cursor = null, revoked = false;
  const rows = new Map();
  const visible = () => standalone ? (root.open && !pane.hidden && !document.hidden) : (root.open && customers.open && !pane.classList.contains('hidden') && !document.hidden);
  const available = () => visible() && !revoked;
  function renderControls() {
    toggle.disabled = Boolean(saveRequest || listRequest);
    for (const button of filters) button.disabled = Boolean(saveRequest || revoked);
    refresh.disabled = more.disabled = Boolean(saveRequest || revoked);
    refresh.setAttribute('aria-disabled',String(revoked || Boolean(listRequest)));
    more.setAttribute('aria-disabled',String(revoked || Boolean(listRequest)));
    more.hidden = cursor === null;
    list.setAttribute('aria-busy', String(Boolean(listRequest)));
    card.setAttribute('aria-busy', String(Boolean(detailRequest)));
  }
  function closeDetail(restore = false) {
    const row = rows.get(selected)?.button;
    saveRequest?.abort();
    saveRequest = null;
    toggle.hidden = true;
    detailRequest?.abort();
    detailRequest = null;
    selected = null;
    byId('crm-contact-avatar').textContent = byId('crm-contact-date').textContent = '';
    copy.textContent = 'Копіювати';
    card.hidden = fields.hidden = true;
    heading.textContent = detailStatus.textContent = name.textContent = contact.textContent = message.textContent = '';
    row?.setAttribute('aria-expanded','false');
    if (restore) (row || refresh).focus();
    renderControls();
  }
  function reset() {
    listRequest?.abort();
    listRequest = null;
    closeDetail();
    cursor = null;
    rows.clear();
    totals = null;
    renderFilters();
    list.replaceChildren();
    status.textContent = '';
    renderControls();
  }
  async function request(action, param, controller, body) {
    const url = new URL('/api/medar-contact', location.origin);
    url.searchParams.set('action', action);
    if (param) url.searchParams.set(...param);
    if (action === 'inbox' && filter !== 'all') url.searchParams.set('status', filter);
    const timeout = setTimeout(() => controller.abort(), 12000);
    try {
      const response = await fetch(url, {
        method:body ? 'POST' : 'GET', headers:body ? {'Content-Type':'application/json'} : undefined,
        body:body ? JSON.stringify(body) : undefined, mode:'same-origin', credentials:'same-origin', cache:'no-store',
        redirect:'error', signal:controller.signal
      });
      if (!response.ok) throw Object.assign(new Error(), {status:response.status});
      return await response.json();
    } finally {
      clearTimeout(timeout);
    }
  }
  function parseList(data, before) {
    if (!Array.isArray(data?.inquiries) || data.inquiries.length > 50) throw Error();
    if (![data.counts?.new,data.counts?.done].every(n => Number.isSafeInteger(n) && n >= 0)) throw Error();
    const ids = new Set();
    let edge = before ?? Infinity;
    const entries = data.inquiries.map(({id,createdAt,topic,sequence,status}) => {
      if (!validStatus(status) || (filter !== 'all' && status !== filter) || !uuid(id) || ids.has(id) || (before !== null && rows.has(id)) ||
          !actualDate(createdAt) || !actualText(topic,100) || !pos(sequence) || sequence >= edge) throw Error();
      edge = sequence;
      ids.add(id);
      return {id,createdAt,topic,status};
    });
    if (!(data.nextBefore === null || (entries.length === 50 && data.nextBefore === edge))) throw Error();
    return {entries,next:data.nextBefore};
  }
  function draw(row) {
    const li = document.createElement('li'), button = document.createElement('button');
    const avatar = document.createElement('span');
    const person = document.createElement('span');
    const topic = document.createElement('strong');
    const sub = document.createElement('small');
    const metric = document.createElement('span');
    const metricLabel = document.createElement('small');
    const time = document.createElement('time');
    button.type = 'button';
    button.className = 'mci-entry';
    button.dataset.contactId = row.id;
    button.setAttribute('aria-controls', card.id);
    button.setAttribute('aria-expanded', 'false');
    avatar.className = 'mci-avatar';
    avatar.setAttribute('aria-hidden', 'true');
    avatar.textContent = (String(row.topic || '?').trim()[0] || '?').toUpperCase();
    person.className = 'mci-person';
    topic.textContent = row.topic;
    sub.textContent = 'Звернення з сайту';
    person.append(topic, sub);
    metric.className = 'mci-metric';
    metricLabel.textContent = 'Отримано';
    time.dateTime = row.createdAt;
    time.textContent = format.format(Date.parse(row.createdAt));
    metric.append(metricLabel, time);
    button.append(avatar, person, metric);
    li.append(button);
    list.append(li);
    const entry = {topic:row.topic, button};
    setRowStatus(entry, row.status);
    rows.set(row.id, entry);
  }
  function revoke() {
    const focus = root.contains(document.activeElement);
    revoked = true;
    reset();
    if (visible()) {
      status.textContent = issue;
      if (focus) summary.focus();
    }
  }
  function deny(error) {
    if (error?.status !== 401 && error?.status !== 403) return false;
    window.dispatchEvent(new Event('medar:staff-access-denied'));
    return true;
  }
  async function loadList(append = false) {
    if (!available() || listRequest || (append && cursor === null)) return;
    if (!append) reset();
    const before = cursor;
    const controller = new AbortController();
    listRequest = controller;
    status.textContent = '…';
    renderControls();
    try {
      const data = await request('inbox', before === null ? null : ['before',String(before)], controller);
      if (listRequest !== controller || !available() || controller.signal.aborted) return;
      const {entries,next} = parseList(data,before);
      entries.forEach(draw);
      totals = data.counts;
      renderFilters();
      cursor = next;
      status.textContent = rows.size ? '' : filter === 'all' ? empty : 'Звернень із цим статусом немає.';
      filterList();
      if (append && document.activeElement === more) {
        if (entries.length) rows.get(entries[0].id)?.button.focus();
        else if (cursor === null) (list.querySelector('li:last-child button') || refresh).focus();
      }
    } catch (error) {
      if (listRequest === controller && available() && !deny(error)) status.textContent = issue;
    } finally {
      if (listRequest === controller) {
        listRequest = null;
        renderControls();
      }
    }
  }
  async function openDetail(id) {
    if (!available() || !rows.has(id)) return;
    if (selected === id) {closeDetail(true);return;}
    closeDetail();
    selected = id;
    const row = rows.get(id);
    row.button.setAttribute('aria-expanded','true');
    heading.textContent = row.topic;
    byId('crm-contact-avatar').textContent = row.button.querySelector('.mci-avatar').textContent;
    byId('crm-contact-date').textContent = 'Отримано ' + row.button.querySelector('time').textContent + ' · Сайт';
    card.hidden = false;
    detailStatus.textContent = '…';
    const controller = new AbortController();
    detailRequest = controller;
    renderControls();
    heading.focus();
    try {
      const data = await request('detail', ['id',id], controller);
      if (detailRequest !== controller || selected !== id || !available() || controller.signal.aborted) return;
      if (data?.id !== id || !validStatus(data.status) || data.topic !== row.topic || !actualText(data.name,80) ||
          !actualText(data.contact,80) || !actualText(data.message,2000)) throw Error();
      if (filter !== 'all' && data.status !== filter) {reset();void loadList();return;}
      setRowStatus(row, data.status);
      showToggle(data.status);
      name.textContent = data.name;
      contact.textContent = data.contact;
      message.textContent = data.message;
      fields.hidden = false;
      detailStatus.textContent = '';
    } catch (error) {
      if (detailRequest === controller && available() && !deny(error)) detailStatus.textContent = issue;
    } finally {
      if (detailRequest === controller) {
        detailRequest = null;
        renderControls();
      }
    }
  }
  toggle.addEventListener('click', async () => {
    if (!selected || !available() || saveRequest || listRequest) return;
    const id = selected, row = rows.get(id), previous = row.status;
    const desired = previous === 'new' ? 'done' : 'new';
    const controller = new AbortController();
    saveRequest = controller;
    renderControls();
    detailStatus.textContent = 'Збереження…';
    try {
      const saved = await request('set-status', null, controller, {id,status:desired});
      if (saveRequest !== controller || !available()) return;
      if (saved?.id !== id || saved.status !== desired || ![saved.counts?.new,saved.counts?.done].every(n => Number.isSafeInteger(n) && n >= 0)) throw Error();
      if (filter !== 'all') {
        void loadList();
        filters.find(button => button.dataset.filter === filter).focus();
        return;
      }
      setRowStatus(row, desired);
      showToggle(desired);
      totals = saved.counts;
      renderFilters();
      detailStatus.textContent = 'Статус збережено.';
    } catch (error) {
      if (saveRequest === controller && !deny(error)) detailStatus.textContent = 'Не вдалося підтвердити зміну статусу. Оновіть список або спробуйте ще раз.';
    } finally {
      if (saveRequest === controller) {saveRequest = null;renderControls();}
    }
  });
  function hide() {search.value = '';reset();if (!standalone) root.open = false;}
  root.addEventListener('toggle', () => {
    if (available()) void loadList();
    else if (visible() && revoked) status.textContent = issue;
    else reset();
  });
  customers.addEventListener('toggle', () => {if (!standalone && !customers.open) hide();});
  refresh.addEventListener('click', () => void loadList());
  more.addEventListener('click', () => void loadList(true));
  list.addEventListener('click', event => {
    const button = event.target.closest('button[data-contact-id]');
    if (button && list.contains(button)) void openDetail(button.dataset.contactId);
  });
  close.addEventListener('click', () => closeDetail(true));
  card.addEventListener('keydown', event => {
    if (event.key === 'Escape') {event.preventDefault();closeDetail(true);}
  });
  new MutationObserver(() => {if (pane.hidden || pane.classList.contains('hidden')) hide();})
    .observe(pane,{attributes:true,attributeFilter:['class','hidden']});
  window.addEventListener('medar:staff-access-denied',revoke);
  window.addEventListener('medar:staff-logout',hide);
  window.addEventListener('pagehide',hide);
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) hide();
    else if (standalone && available()) { root.open = true; void loadList(); }
  });
  renderControls();
})();
