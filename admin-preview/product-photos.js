'use strict';
// Existing catalogue product only. Files and AI candidates stay in memory until Save.
window.MedarProductPhotos = function ({allowedImage,metadata,live,busy}) {
 const $=id=>document.getElementById(id), el=id=>$('ep-photo-'+id), root=$('ep-gallery'), links=$('ep-published-photos');
 const thumbs=el('thumbs'), candidateBox=el('candidate'), accept=el('accept'), cancel=el('discard'),
   pick=el('pick'), files=el('files'), generate=el('generate'), remove=el('remove'), notice=el('notice');
 const max=50, maxFileBytes=12*1024*1024, maxBytes=1024*1024;
 const supported=new Set(['image/jpeg','image/png','image/webp']);
 const invalidFile='Оберіть файл зображення (PNG, WebP або JPG).';
 let state=null, job=null;
 function current(s){return s===state&&!!s&&live();}
 function clearJob(){if(job)job.abort();job=null;}
 function close(){
  clearJob();state=null;files.value='';links.value='';links.setCustomValidity('');
  thumbs.replaceChildren();notice.textContent='';candidateBox.hidden=true;
  el('before').removeAttribute('src');el('after').removeAttribute('src');
  root.querySelector('details').open=false;
 }
 function open(product){
  close();
  const entries=product.imageUrls.map(url=>({url}));
  state={id:product.id,entries,selected:entries[0]||null,candidate:null,invalid:false,saving:false};
  syncLinks();paint();
 }
 function syncLinks(s=state){links.value=s.entries.filter(p=>p.url).map(p=>p.url).join('\n');}
 function display(p){return p.data?'data:image/jpeg;base64,'+p.data:p.url;}
 function paint(focusSelection=false){
  const s=state;if(!s)return;
  const locked=!!job||s.saving, invalid=s.invalid;
  thumbs.replaceChildren(...s.entries.map((p,i)=>{
   const b=document.createElement('button'),img=document.createElement('img');
   b.type='button';b.disabled=locked||invalid;b.setAttribute('aria-pressed',String(p===s.selected));
   b.setAttribute('aria-label','Фото товару '+(i+1)+' / '+s.entries.length);img.alt='';img.referrerPolicy='no-referrer';
   img.loading='lazy';img.src=display(p);b.append(img);
   b.onclick=()=>{if(!current(s)||job||s.saving)return;s.candidate=null;s.selected=p;notice.textContent='';paint(true);};
   return b;
  }));
  if(focusSelection)thumbs.querySelector('[aria-pressed=true]')?.focus({preventScroll:true});
  if(s.candidate&&s.selected){
   el('before').src=display(s.selected);el('before').referrerPolicy='no-referrer';el('after').src=display(s.candidate);
  }else{el('before').removeAttribute('src');el('after').removeAttribute('src');}
  candidateBox.hidden=!s.candidate;
  links.disabled=locked;pick.disabled=files.disabled=locked||invalid||s.entries.length>=max;
  generate.disabled=locked||invalid||!s.selected||!!s.candidate||s.entries.length>=max;
  remove.disabled=locked||invalid||!s.selected;accept.disabled=locked||invalid||!s.candidate||s.entries.length>=max;cancel.disabled=locked;
  busy(locked||invalid||!!s.candidate);
 }
 const saveMessage=t=>{notice.textContent=t||'';};
 function start(s){
  if(!current(s)||s.invalid||s.saving||job)return null;
  const ctl=new AbortController();job=ctl;paint();return ctl;
 }
 function finish(s,ctl){if(s===state&&job===ctl){job=null;paint();}}
 async function jpeg(blob){
  if(blob.size>maxFileBytes)throw Error('size');
  if(!supported.has(blob.type)||!blob.size)throw Error('file');
  const src=URL.createObjectURL(blob);
  try{
   const img=new Image();img.src=src;await img.decode();
   const w=img.naturalWidth,h=img.naturalHeight;if(!w||!h)throw Error('file'); if(w*h>50000000)throw Error('size');
   const size=Math.min(1,1600/Math.max(w,h)),canvas=document.createElement('canvas');
   canvas.width=Math.max(1,Math.round(w*size));canvas.height=Math.max(1,Math.round(h*size));
   const ctx=canvas.getContext('2d',{alpha:false});ctx.fillStyle='#fff';ctx.fillRect(0,0,canvas.width,canvas.height);
   ctx.drawImage(img,0,0,canvas.width,canvas.height);
   for(const q of [.87,.75,.6,.45]){
    const uri=canvas.toDataURL('image/jpeg',q),prefix='data:image/jpeg;base64,';
    if(uri.startsWith(prefix)&&uri.length-prefix.length<=Math.floor(maxBytes/3)*4)return uri.slice(prefix.length);
   }
   throw Error('size');
  }finally{URL.revokeObjectURL(src);}
 }
 pick.onclick=()=>{if(current(state)&&!pick.disabled)files.click();};
 files.onchange=async()=>{
  const s=state,chosen=Array.from(files.files);files.value='';
  if(!current(s)||!chosen.length)return;
  if(s.entries.length+chosen.length>max){saveMessage('Фото товару: '+(s.entries.length+chosen.length)+' / '+max);return;}
  const ctl=start(s);if(!ctl)return;
  try{
   saveMessage('Завантаження…');
   const added=[];
   for(const file of chosen){
    if(!current(s)||ctl.signal.aborted)return;
    added.push({data:await jpeg(file)});
   }
   if(!current(s)||ctl.signal.aborted)return;
   s.entries.push(...added);s.selected=added[0];s.candidate=null;saveMessage('');
  }catch(err){if(current(s))saveMessage(err.message==='size'?'Файл завеликий для імпорту.':invalidFile);}
  finally{finish(s,ctl);}
 };
 links.oninput=()=>{
  const s=state;if(!current(s)||s.saving||job)return;
  const urls=links.value.split(/\r?\n/).map(v=>v.trim()).filter(Boolean);
  s.invalid=!urls.every(u=>allowedImage(u,s.id))||s.entries.filter(p=>!p.url).length+urls.length>max;
  links.setCustomValidity(s.invalid?'Посилання: https://images.prom.ua/…':'');
  s.candidate=null;
  if(!s.invalid){
   // Keep files staged in the same slots when changing existing URLs.
   const rest=urls.slice(),ordered=[];
   for(const old of s.entries){if(!old.url)ordered.push(old);else if(rest.length){const u=rest.shift();ordered.push(u===old.url?old:{url:u});}}
   ordered.push(...rest.map(url=>({url})));s.entries=ordered;
   if(!ordered.includes(s.selected))s.selected=ordered[0]||null;
  }
  saveMessage(s.invalid?'Посилання: https://images.prom.ua/…':'');paint();
 };
 remove.onclick=()=>{
  const s=state;if(!current(s)||!s.selected||remove.disabled)return;
  const i=s.entries.indexOf(s.selected);s.entries.splice(i,1);s.selected=s.entries[i]||s.entries.at(-1)||null;
  s.candidate=null;syncLinks(s);saveMessage('');paint();(thumbs.querySelector('[aria-pressed=true]')||pick).focus({preventScroll:true});
 };
 generate.onclick=async()=>{
  const s=state,source=s?.selected;if(!current(s)||!source||generate.disabled)return;
  const meta=metadata();
  if(!meta.name){saveMessage('Спочатку введіть назву товару.');return;}
  const ctl=start(s);if(!ctl)return;
  const timer=setTimeout(()=>ctl.abort(),90000);
  try{
   saveMessage('Генерація…');
   const r=await fetch('/api/medar-ai',{method:'POST',credentials:'same-origin',mode:'same-origin',redirect:'error',cache:'no-store',
    signal:ctl.signal,headers:{'Content-Type':'application/json'},body:JSON.stringify({type:'image_edit',...meta,
     source:source.data?{data:source.data}:{id:s.id,url:source.url}})});
   const reply=await r.json();
   if(!current(s)||job!==ctl)return;
   if(!r.ok){
    saveMessage(reply?.error==='not_configured'?'Провайдер не налаштований на сервері.':
     r.status===429?'Ліміт генерацій. Спробуйте пізніше.':'Не вдалося згенерувати. Дані не змінено.');
    return;
   }
   const {data,mime}=reply.image||{};
   if(!supported.has(mime)||typeof data!=='string'||!data.length||data.length>3000000)throw Error('image');
   const binary=atob(data),bytes=Uint8Array.from(binary,c=>c.charCodeAt(0));
   const candidate={data:await jpeg(new Blob([bytes],{type:mime}))};
   if(!current(s)||job!==ctl||s.selected!==source)return;
   s.candidate=candidate;saveMessage('Чернетка готова до перевірки.');
  }catch{if(current(s)&&job===ctl)saveMessage('Не вдалося згенерувати. Дані не змінено.');}
  finally{clearTimeout(timer);finish(s,ctl);if(current(s)&&s.candidate)accept.focus({preventScroll:true});}
 };
 accept.onclick=()=>{
  const s=state;if(!current(s)||accept.disabled||!s.candidate)return;
  const idx=s.entries.indexOf(s.selected);if(idx<0)return;
  s.entries.splice(idx,0,s.candidate);s.selected=s.candidate;s.candidate=null;
  saveMessage('');paint(true);
 };
 cancel.onclick=()=>{const s=state;if(!current(s)||cancel.disabled)return;s.candidate=null;saveMessage('');paint();generate.focus({preventScroll:true});};
 function snapshot(){
  const s=state;
  if(!current(s)||s.invalid||s.saving||job||s.candidate)return null;
  return s.entries.slice();
 }
 async function resolveForSave(id,rows){
  const s=state;
  if(!current(s)||s.id!==id||s.invalid||job||s.candidate)throw Error('editor changed');
  s.saving=true;
  try{
   const urls=[];
   for(const p of rows){
    if(!current(s))throw Error('editor changed');
    if(p.url){urls.push(p.url);continue;}
    if(!p.staged){
     const r=await fetch('/api/medar-products-admin?action=photo',{method:'POST',mode:'same-origin',credentials:'same-origin',
      cache:'no-store',redirect:'error',signal:AbortSignal.timeout(20000),headers:{'Content-Type':'application/json'},
      body:JSON.stringify({id,data:p.data})});
     if(!r.ok)throw Object.assign(Error('upload'),{status:r.status});
     const {url}=await r.json();
     if(!current(s)||!allowedImage(url,id)||!url.startsWith('/api/medar-prom-catalog?photo='))throw Error('invalid upload');
     p.staged=url;
    }
    urls.push(p.staged);
   }
   return urls;
  }finally{s.saving=false;}
 }
 return Object.freeze({open,close,snapshot,resolveForSave});
};
