(() => {
  'use strict';
  const root = document.getElementById('medar-blog');
  if (!root || root.dataset.initialized || (typeof adminUi!=='undefined' && adminUi.role!=='owner')) return;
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
  let serverMode = null;
  let busy = false;
  const apiRoot='/api/medar-blog?mode=admin';
  const localTag = entry => ({...entry,local:true});
  async function api(path='',method='GET',data) {
    const reply=await fetch(apiRoot+path,{method,credentials:'same-origin',redirect:'error',cache:'no-store',
      signal:AbortSignal.timeout(8500),
      ...(data?{headers:{'Content-Type':'application/json'},body:JSON.stringify(data)}:{})});
    if(!reply.ok){const e=new Error('request');e.status=reply.status;throw e;}
    return reply.json();
  }
  function setBusy(value) {
    busy=value;
    for(const id of ['save','publish','new','preview','export']) get(id).disabled=value;
    for(const name of fields) field(name).disabled=value;
  }


  function message(value, error = false) {
    get('message').textContent = value;
    get('message').dataset.error = String(error);
  }

  function validImage(value) {
    if (/^\/(?:assets|blog\/assets)\/[a-z0-9_.-]+\.(?:avif|webp|png|jpe?g|gif)$/i.test(value)) return true;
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
    get('state').textContent = dirty ? 'Є зміни' : active?.publishedAt ? 'Опубліковано' : 'Чернетка';
    get('publish').hidden = !serverMode || !active?.version || dirty || conflict;
  }

  function load(item) {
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
      title.textContent = entry.title + (entry.local && serverMode ? ' (у браузері)' : '');
      const time = document.createElement('time');
      time.dateTime = entry.updatedAt;
      time.textContent = new Date(entry.updatedAt).toLocaleString('uk-UA', {dateStyle:'short', timeStyle:'short'});
      button.append(title, time);
      button.addEventListener('click', async () => {
        if (busy || (dirty && !window.confirm('Відкинути незбережені зміни?'))) return;
        if (entry.local) {load(entry);return;}
        setBusy(true);
        try {const result=await api('&id='+encodeURIComponent(entry.id));setBusy(false);load(result.article);}
        catch {setBusy(false);message('Не вдалося відкрити статтю.',true);}
      });
      row.append(button);
      return row;
    });
    get('list').replaceChildren(...items);
  }

  async function refresh() {
    const storageNote=get('storage-note');
    let local=[];
    try {local=read().map(localTag);} catch { /* A failed local store does not hide shared drafts. */ }
    try {
      const data=await api();
      if(!Array.isArray(data.articles)) throw Error('list');
      serverMode=true;
      storageNote.textContent='Чернетки зберігаються в базі. На сайті видно лише опубліковану версію.';
      get('list-heading').textContent='Статті';
      render([...data.articles,...local]);
      if(active?.version && data.articles.find(x=>x.id===active.id)?.version!==active.version) {
        conflict=true;changed();
        message('Стаття змінилася в іншій вкладці. Відкрийте її заново.',true);
      }
    } catch (error) {
      get('list-heading').textContent='Чернетки';
      if(!active?.version && serverMode!==true && error.status===503) serverMode=false;
      else if (serverMode!==true) serverMode=null;
      // Local drafts remain visible but are never silently sent to the server.
      render(local);
      if(serverMode!==false) message('Не вдалося підключитися до редактора статей. Текст залишився в редакторі.',true);
    }
    changed();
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

  form.addEventListener('submit', async event => {
    event.preventDefault();
    if (busy || conflict) return;
    const item = validate(false);
    if (!item) return;
    if (serverMode===null) return message('Перевірте підключення до редактора статей і повторіть.',true);
    if (serverMode===true) {
      setBusy(true);
      try {
        const existing=active?.version;
        const result=await api(existing?'&id='+encodeURIComponent(active.id):'',existing?'PATCH':'POST',
          existing?{...item,action:'save',version:active.version}:item);
        active=result.article;
        clean=JSON.stringify(collect());
        changed();
        get('edit-heading').textContent='Редагування статті';
        await refresh();
        if(!conflict) message('Чернетку збережено. Опублікована версія не змінилася.');
      }catch(error) {
        if(error.status===409){conflict=true;changed();}
        message(conflict?'Стаття змінилася в іншій вкладці. Відкрийте її заново.':'Не вдалося зберегти чернетку. Текст залишився в редакторі.',true);
      } finally{setBusy(false);}
      return;
    }
    try {
      const previous = read();
      if (conflict || (active && JSON.stringify(previous.find(entry => entry.id === active.id)) !== JSON.stringify(Object.fromEntries(Object.entries(active).filter(([key])=>key!=='local'))))) {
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
      active = localTag(next);
      clean = JSON.stringify(collect());
      changed();
      get('edit-heading').textContent = 'Редагування статті';
      render(entries.map(localTag));
      message('Чернетку збережено в цьому браузері.');
    } catch {
      message('Не вдалося зберегти чернетку. Скопіюйте текст, перш ніж закрити сторінку.', true);
    }
  });

  get('new').addEventListener('click', () => {
    if (!busy && (!dirty || window.confirm('Відкинути незбережені зміни?'))) load(null);
  });
  get('publish').addEventListener('click', async () => {
    if (busy || !serverMode || !active?.version || dirty || conflict || !validate(true)) return;
    if (!window.confirm('Опублікувати збережену версію статті на сайті?')) return;
    setBusy(true);
    try {
      const result=await api('&id='+encodeURIComponent(active.id),'PATCH',{action:'publish',version:active.version});
      active=result.article;
      clean=JSON.stringify(collect());
      changed();
      await refresh();
      if(!conflict) message('Статтю опубліковано.');
    }catch(error) {
      if(error.status===409){conflict=true;changed();}
      message(conflict?'Стаття змінилася в іншій вкладці. Відкрийте її заново.':'Не вдалося опублікувати статтю.',true);
    }finally{setBusy(false);}
  });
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
      if (!active.version && !read().some(entry => entry.id === active.id && entry.updatedAt === active.updatedAt)) {
        void refresh();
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
