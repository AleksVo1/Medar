(() => {
  'use strict';
  const root = document.getElementById('medar-blog');
  if (!root || root.dataset.initialized || (typeof adminUi!=='undefined' && adminUi.role!=='owner')) return;
  root.dataset.initialized = 'true';

  const get = id => root.querySelector('#mb-' + id);
  const key = 'medar-blog-drafts-v1';
  const form = get('editor');
  const fields = ['title', 'category', 'description', 'body'];
  const picker = get('image');
  const thumbnail = get('thumbnail');
  let coverPreview = '';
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
      signal:AbortSignal.timeout(data?.coverUpload?45000:20000),
      ...(data?{headers:{'Content-Type':'application/json'},body:JSON.stringify(data)}:{})});
    if(!reply.ok){const e=new Error('request');e.status=reply.status;throw e;}
    return reply.json();
  }
  function setBusy(value) {
    busy=value;
    picker.disabled=value;
    for(const id of ['save','publish','unpublish','delete','new','preview','export']) { const b=get(id); if(b) b.disabled=value; }
    for(const name of fields) field(name).disabled=value;
  }


  function message(value, error = false) {
    get('message').textContent = value;
    get('message').dataset.error = String(error);
  }

  function validImage(value) {
    if (/^\/api\/medar-blog\?cover=[a-f0-9-]{36}\.[a-f0-9-]{36}\.jpg$/.test(value)) return true;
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
      && !!item.title.trim() && typeof item.image==='string' && item.image.length<=2048 && (!item.image || validImage(item.image));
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
    return {...Object.fromEntries(fields.map(name => [name, field(name).value])),image:active?.image||''};
  }

  function changed() {
    dirty = !!coverPreview || clean !== JSON.stringify(collect());
    get('state').textContent = dirty ? 'Є зміни' : active?.publishedAt ? 'Опубліковано' : 'Чернетка';
    get('publish').hidden = !serverMode || !active?.version || dirty || conflict;
    if (get('unpublish')) get('unpublish').hidden = !serverMode || !active?.publishedAt || conflict;
    if (get('delete')) get('delete').hidden = !active;
  }

  function showCover(preview='') {
    coverPreview=preview;
    picker.value='';
    picker.removeAttribute('aria-invalid');
    const url=preview||active?.image;
    thumbnail.hidden=!url;
    if (url) thumbnail.src=url;
    else thumbnail.removeAttribute('src');
  }

  async function prepareCover(file) {
    if(!file.size || file.size>12*1024*1024) throw Error('size');
    const bytes=new Uint8Array(await file.slice(0,12).arrayBuffer());
    const has=(i,...sig)=>sig.every((value,n)=>bytes[i+n]===value);
    if(!((file.type==='image/jpeg'&&has(0,0xff,0xd8,0xff)) ||
         (file.type==='image/png'&&has(0,137,80,78,71,13,10,26,10)) ||
         (file.type==='image/webp'&&has(0,82,73,70,70)&&has(8,87,69,66,80))))throw Error('format');
    const source=new Image();
    const url=URL.createObjectURL(file);
    try {
      source.src=url;
      await source.decode();
      const w=source.naturalWidth,h=source.naturalHeight;
      if(!w||!h||w*h>60000000)throw Error('dimensions');
      const canvas=document.createElement('canvas');
      const scale=Math.min(1,1600/Math.max(w,h));
      canvas.width=Math.max(1,Math.round(w*scale));
      canvas.height=Math.max(1,Math.round(h*scale));
      const ctx=canvas.getContext('2d',{alpha:false});
      ctx.fillStyle='#fff';
      ctx.fillRect(0,0,canvas.width,canvas.height);
      ctx.drawImage(source,0,0,canvas.width,canvas.height);
      const prefix='data:image/jpeg;base64,';
      const maxBase64Length=4*Math.floor(1024*1024/3);
      for(const quality of [.88,.78,.64,.50,.38]) {
        const encoded=canvas.toDataURL('image/jpeg',quality);
        if(encoded.startsWith(prefix) && encoded.length-prefix.length<=maxBase64Length)return encoded;
      }
      throw Error('size');
    } finally {URL.revokeObjectURL(url);}
  }

  picker.addEventListener('change',async()=>{
    const file=picker.files[0];
    if(!file||busy)return;
    setBusy(true);
    try {showCover(await prepareCover(file));changed();}
    catch {
      picker.value='';
      picker.setAttribute('aria-invalid','true');
      message('Оберіть файл зображення (PNG, WebP або JPG).',true);
    } finally {setBusy(false);}
  });

  function load(item) {
    active = item;
    showCover();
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
    const control=name==='image'?picker:field(name);
    control.setAttribute('aria-invalid','true');
    message(error, true);
    control.focus();
    return null;
  }

  function validate(preview) {
    const item = collect();
    for (const name of fields) {
      field(name).removeAttribute('aria-invalid');
      item[name] = item[name].trim();
    }
    if (!item.title) return invalid('title','Вкажіть заголовок.');
    if (!coverPreview && item.image && !validImage(item.image)) return invalid('image','Оберіть файл зображення (PNG, WebP або JPG).');
    if (preview && !coverPreview && !item.image) return invalid('image','Додайте зображення для перегляду.');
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
    if (serverMode===null || (coverPreview && !serverMode)) return message('Перевірте підключення до редактора статей і повторіть.',true);
    if (serverMode===true) {
      setBusy(true);
      try {
        const existing=active?.version;
        if(coverPreview)item.coverUpload=coverPreview.split(',')[1];
        const result=await api(existing?'&id='+encodeURIComponent(active.id):'',existing?'PATCH':'POST',
          existing?{...item,action:'save',version:active.version}:item);
        active=result.article;
        showCover();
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
  get('unpublish')?.addEventListener('click', async () => {
    if (busy || !serverMode || !active?.version || !active?.publishedAt || conflict) return;
    if (!window.confirm('Приховати статтю з сайту? Вона залишиться в чернетках.')) return;
    setBusy(true);
    try {
      const result=await api('&id='+encodeURIComponent(active.id),'PATCH',{action:'unpublish',version:active.version});
      active=result.article;
      clean=JSON.stringify(collect());
      changed();
      await refresh();
      if(!conflict) message('Статтю приховано з сайту (переведено в чернетку).');
    }catch(error) {
      if(error.status===409){conflict=true;changed();}
      message(conflict?'Стаття змінилася в іншій вкладці. Відкрийте її заново.':'Не вдалося приховати статтю.',true);
    }finally{setBusy(false);}
  });
  get('delete')?.addEventListener('click', async () => {
    if (busy || !active) return;
    if (!window.confirm('Видалити статтю назавжди?')) return;
    if (!serverMode || active.local) {
      try {
        const entries = read().filter(entry => entry.id !== active.id);
        window.localStorage.setItem(key, JSON.stringify(entries));
        load(null);
        render(entries.map(localTag));
        message('Чернетку видалено.');
      } catch {
        message('Не вдалося видалити чернетку.', true);
      }
      return;
    }
    setBusy(true);
    try {
      await api('&id='+encodeURIComponent(active.id),'DELETE');
      load(null);
      await refresh();
      message('Статтю видалено.');
    }catch {
      message('Не вдалося видалити статтю.',true);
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
      if (image.isConnected) get('cover').textContent = 'Зображення не завантажилося.';
    }, {once:true});
    get('cover').replaceChildren(image);
    image.src = coverPreview || item.image;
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
