(() => {
  'use strict';
  const byId = id => document.getElementById(id);
  const pane = byId('apanel-ord'), customers = byId('crm-customers'), root = byId('crm-contact-inbox');
  if (!pane || !customers || !root) return;
  const nav = document.querySelector('.ms-nav');
  const summary = root.querySelector('summary');
  const list = byId('crm-contact-list'), refresh = byId('crm-contact-refresh'), more = byId('crm-contact-more');
  const status = byId('crm-contact-status'), card = byId('crm-contact-card'), fields = byId('crm-contact-fields');
  const heading = byId('crm-contact-topic'), close = byId('crm-contact-close'), detailStatus = byId('crm-contact-detail-status');
  const name = byId('crm-contact-name'), contact = byId('crm-contact-value'), message = byId('crm-contact-message');
  const issue = 'Не вдалося завантажити звернення.';
  const empty = 'Звернень поки немає.';
  const format = new Intl.DateTimeFormat('uk-UA', {dateStyle:'short', timeStyle:'short', timeZone:'Europe/Kyiv'});
  const uuid = value => typeof value === 'string' && /^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i.test(value);
  const actualText = (value,max) => typeof value === 'string' && value.trim().length > 0 && [...value].length <= max;
  const actualDate = value => typeof value === 'string' && Number.isFinite(Date.parse(value));
  const pos = value => Number.isSafeInteger(value) && value > 0;
  let listRequest = null, detailRequest = null, selected = null, cursor = null, revoked = false;
  const rows = new Map();
  const visible = () => root.open && customers.open && !pane.classList.contains('hidden') && !document.hidden;
  const available = () => visible() && !revoked;
  function renderControls() {
    refresh.disabled = more.disabled = revoked;
    refresh.setAttribute('aria-disabled',String(revoked || Boolean(listRequest)));
    more.setAttribute('aria-disabled',String(revoked || Boolean(listRequest)));
    more.hidden = cursor === null;
    list.setAttribute('aria-busy', String(Boolean(listRequest)));
    card.setAttribute('aria-busy', String(Boolean(detailRequest)));
  }
  function closeDetail(restore = false) {
    const row = rows.get(selected)?.button;
    detailRequest?.abort();
    detailRequest = null;
    selected = null;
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
    list.replaceChildren();
    status.textContent = '';
    renderControls();
  }
  async function request(action, param, controller) {
    const url = new URL('/api/medar-contact', location.origin);
    url.searchParams.set('action', action);
    if (param) url.searchParams.set(...param);
    const timeout = setTimeout(() => controller.abort(), 12000);
    try {
      const response = await fetch(url, {
        method:'GET', mode:'same-origin', credentials:'same-origin', cache:'no-store',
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
    const ids = new Set();
    let edge = before ?? Infinity;
    const entries = data.inquiries.map(({id,createdAt,topic,sequence}) => {
      if (!uuid(id) || ids.has(id) || (before !== null && rows.has(id)) ||
          !actualDate(createdAt) || !actualText(topic,100) || !pos(sequence) || sequence >= edge) throw Error();
      edge = sequence;
      ids.add(id);
      return {id,createdAt,topic};
    });
    if (!(data.nextBefore === null || (entries.length === 50 && data.nextBefore === edge))) throw Error();
    return {entries,next:data.nextBefore};
  }
  function draw(row) {
    const li = document.createElement('li'), button = document.createElement('button');
    const topic = document.createElement('strong'), time = document.createElement('time');
    button.type = 'button';
    button.dataset.contactId = row.id;
    button.setAttribute('aria-controls',card.id);
    button.setAttribute('aria-expanded','false');
    topic.textContent = row.topic;
    time.dateTime = row.createdAt;
    time.textContent = format.format(Date.parse(row.createdAt));
    button.append(topic,time);
    li.append(button);
    list.append(li);
    rows.set(row.id,{topic:row.topic,button});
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
      cursor = next;
      status.textContent = rows.size ? '' : empty;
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
    card.hidden = false;
    detailStatus.textContent = '…';
    const controller = new AbortController();
    detailRequest = controller;
    renderControls();
    heading.focus();
    try {
      const data = await request('detail', ['id',id], controller);
      if (detailRequest !== controller || selected !== id || !available() || controller.signal.aborted) return;
      if (data?.id !== id || data.topic !== row.topic || !actualText(data.name,80) ||
          !actualText(data.contact,80) || !actualText(data.message,2000)) throw Error();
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
  function hide() {reset();root.open = false;}
  root.addEventListener('toggle', () => {
    if (available()) void loadList();
    else if (visible() && revoked) status.textContent = issue;
    else reset();
  });
  customers.addEventListener('toggle', () => {if (!customers.open) hide();});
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
  new MutationObserver(() => {if (pane.classList.contains('hidden')) hide();})
    .observe(pane,{attributes:true,attributeFilter:['class']});
  if (nav) new MutationObserver(records => {
    if (records.some(record => record.oldValue === 'true') && nav.dataset.customerActive !== 'true') hide();
  }).observe(nav,{attributes:true,attributeFilter:['data-customer-active'],attributeOldValue:true});
  window.addEventListener('medar:staff-access-denied',revoke);
  window.addEventListener('medar:staff-logout',hide);
  window.addEventListener('pagehide',hide);
  document.addEventListener('visibilitychange', () => {if (document.hidden) hide();});
  renderControls();
})();
