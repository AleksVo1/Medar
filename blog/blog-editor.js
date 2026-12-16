(() => {
  'use strict';
  const root = document.getElementById('medar-blog');
  if (!root || root.dataset.initialized) return;
  root.dataset.initialized = 'true';

  const get = id => root.querySelector('#mb-' + id);
  const key = 'medar-blog-drafts-v1';
  const form = get('editor');
  const fields = ['title', 'category', 'image', 'description', 'body'];
  const field = name => form.elements.namedItem(name);
  const dialog = get('reader');
  const categories = Array.from(field('category').options, option => option.value);
  let active = null;
  let clean = '';
  let dirty = false;
  let conflict = false;

  function message(value, error = false) {
    get('message').textContent = value;
    get('message').dataset.error = String(error);
  }

  function validImage(value) {
    if (!/^https:\/\//i.test(value) || /[\s\\]/.test(value)) return false;
    try {
      const url = new URL(value);
      return url.protocol === 'https:' && !!url.hostname && !url.username && !url.password;
    } catch { return false; }
  }

  function isDraft(item) {
    return item && typeof item.id === 'string' && item.id.length > 0 && item.status === 'draft'
      && typeof item.updatedAt === 'string' && Number.isFinite(Date.parse(item.updatedAt))
      && fields.every(name => typeof item[name] === 'string'
        && (name === 'category' ? categories.includes(item[name]) : item[name].length <= field(name).maxLength))
      && !!item.title.trim() && (!item.image || validImage(item.image));
  }

  function read() {
    const raw = window.localStorage.getItem(key);
    if (raw === null) return [];
    const entries = JSON.parse(raw);
    if (!Array.isArray(entries) || !entries.every(isDraft)
      || new Set(entries.map(item => item.id)).size !== entries.length) throw new Error('bad draft data');
    return entries;
  }

  function collect() {
    return Object.fromEntries(fields.map(name => [name, field(name).value]));
  }

  function changed() {
    dirty = clean !== JSON.stringify(collect());
    get('state').textContent = dirty ? 'Є зміни' : 'Чернетка';
  }

  function load(item) {
    if (dirty && !window.confirm('Відкинути незбережені зміни?')) return;
    active = item;
    conflict = false;
    for (const name of fields) {
      field(name).value = item?.[name] ?? (name === 'category' ? categories[0] : '');
      field(name).removeAttribute('aria-invalid');
    }
    clean = JSON.stringify(collect());
    changed();
    get('edit-heading').textContent = active ? 'Редагування статті' : 'Нова стаття';
    message('');
    refresh();
    field('title').focus();
  }

  function render(entries) {
    get('count').textContent = String(entries.length);
    get('empty').hidden = entries.length > 0;
    get('empty').textContent = 'Немає збережених статей';
    const items = entries.map(entry => {
      const row = document.createElement('li');
      const button = document.createElement('button');
      button.type = 'button';
      button.setAttribute('aria-current', String(active?.id === entry.id));
      const title = document.createElement('span');
      title.textContent = entry.title;
      const time = document.createElement('time');
      time.dateTime = entry.updatedAt;
      time.textContent = new Date(entry.updatedAt).toLocaleString('uk-UA', {dateStyle:'short', timeStyle:'short'});
      button.append(title, time);
      button.addEventListener('click', () => load(entry));
      row.append(button);
      return row;
    });
    get('list').replaceChildren(...items);
  }

  function refresh() {
    try {
      const entries = read();
      render(entries);
      if (active && JSON.stringify(entries.find(entry => entry.id === active.id)) !== JSON.stringify(active)) {
        conflict = true;
        message('Ця чернетка змінилася в іншій вкладці. Скопіюйте свій текст і відкрийте її заново.', true);
      }
    } catch {
      get('list').replaceChildren();
      get('count').textContent = '—';
      get('empty').hidden = false;
      get('empty').textContent = 'Не вдалося прочитати чернетки. Можна переглядати текст без збереження.';
    }
  }

  function invalid(name, error) {
    field(name).setAttribute('aria-invalid','true');
    message(error, true);
    field(name).focus();
    return null;
  }

  function validate(preview) {
    const item = collect();
    for (const name of fields) {
      field(name).removeAttribute('aria-invalid');
      item[name] = item[name].trim();
    }
    if (!item.title) return invalid('title','Вкажіть заголовок.');
    if (item.image && !validImage(item.image)) return invalid('image','Вкажіть HTTPS-посилання на зображення без логіна й пароля.');
    if (preview && !item.image) return invalid('image','Додайте зображення для перегляду.');
    if (preview && !item.description) return invalid('description','Додайте короткий опис для перегляду.');
    if (preview && !item.body) return invalid('body','Додайте текст статті для перегляду.');
    return item;
  }

  form.addEventListener('input', event => {
    event.target.removeAttribute('aria-invalid');
    if (!conflict) message('');
    changed();
  });

  form.addEventListener('submit', event => {
    event.preventDefault();
    const item = validate(false);
    if (!item) return;
    try {
      const previous = read();
      if (conflict || (active && JSON.stringify(previous.find(entry => entry.id === active.id)) !== JSON.stringify(active))) {
        refresh();
        return;
      }
      const next = {
        ...item,
        id: active?.id || Array.from(crypto.getRandomValues(new Uint8Array(16)), byte => byte.toString(16).padStart(2,'0')).join(''),
        status:'draft',
        updatedAt:new Date().toISOString()
      };
      if (!isDraft(next)) throw new Error('bad data');
      const entries = [next, ...previous.filter(entry => entry.id !== next.id)];
      window.localStorage.setItem(key, JSON.stringify(entries));
      active = next;
      clean = JSON.stringify(collect());
      changed();
      get('edit-heading').textContent = 'Редагування статті';
      render(entries);
      message('Чернетку збережено в цьому браузері.');
    } catch {
      message('Не вдалося зберегти чернетку. Скопіюйте текст, перш ніж закрити сторінку.', true);
    }
  });

  get('new').addEventListener('click', () => load(null));
  get('preview').addEventListener('click', () => {
    const item = validate(true);
    if (!item) return;
    if (!conflict) message('');
    for (const name of ['title','category','description','body']) get('article-' + name).textContent = item[name];
    const image = document.createElement('img');
    image.alt = '';
    image.referrerPolicy = 'no-referrer';
    image.addEventListener('error', () => {
      if (image.isConnected) get('cover').textContent = 'Зображення не завантажилося. Перевірте посилання.';
    }, {once:true});
    get('cover').replaceChildren(image);
    image.src = item.image;
    dialog.showModal();
    dialog.scrollTop = 0;
  });
  get('export').addEventListener('click', () => {
    const item = validate(true);
    if (!item) return;
    if (!active || dirty || conflict) {
      message('Спочатку збережіть поточну версію чернетки.', true);
      return;
    }
    try {
      const saved = read().find(entry => entry.id === active.id);
      if (JSON.stringify(saved) !== JSON.stringify(active)) {
        refresh();
        return;
      }
      const exported = {version:1, status:'draft', ...item};
      const url = URL.createObjectURL(new Blob([JSON.stringify(exported, null, 2)], {type:'application/json;charset=utf-8'}));
      const link = document.createElement('a');
      link.href = url;
      link.download = 'medar-draft-' + active.updatedAt.slice(0, 10).replace(/[^0-9-]/g, '') + '.json';
      link.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 30000);
    } catch {
      message('Не вдалося підготувати файл. Текст залишився в редакторі.', true);
    }
  });
  get('close').addEventListener('click', () => dialog.close());
  dialog.addEventListener('close', () => get('cover').replaceChildren());
  window.addEventListener('storage', event => {
    if (event.key === key || event.key === null) refresh();
  });
  window.addEventListener('beforeunload', event => {
    if (!dirty) return;
    event.preventDefault();
    event.returnValue = '';
  });
  clean = JSON.stringify(collect());
  refresh();
})();
