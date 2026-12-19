// Mount only inside the open quick view or selected product page, never per tile.
// The caller provides approved localized messages; this module owns no marketing copy.
const endpoint = '/api/medar-catalog';
const keys = ['notify','email','consent','invalid','accepted','failed'];
const owners = new WeakMap();
let sequence = 0;

function normalizedId(id) {
  return typeof id === 'string' && /^[A-Za-z0-9][A-Za-z0-9_-]{0,95}$/u.test(id);
}
function requiredMessages(messages, names) {
  if (!messages || names.some(k => typeof messages[k] !== 'string' || !messages[k].trim())) {
    throw new TypeError('Missing approved message keys');
  }
}
async function request(fetcher, url, body, signal) {
  const op=new AbortController();
  if(signal.aborted) op.abort(); else signal.addEventListener('abort',stop,{once:true});
  function stop(){op.abort();}
  const timeout=setTimeout(stop,12000);
  try{
  const res = await fetcher(url, {
    method:body === undefined ? 'GET' : 'POST', cache:'no-store', redirect:'error',
    credentials:'same-origin', referrerPolicy:'no-referrer', signal:op.signal,
    headers:body === undefined ? {Accept:'application/json'} : {Accept:'application/json','Content-Type':'application/json'},
    ...(body === undefined ? {} : {body:JSON.stringify(body)})
  });
  const json = /^application\/json(?:;|$)/i.test(res.headers.get('content-type') || '') ? await res.json() : null;
  return {code:res.status,json};
  } finally{clearTimeout(timeout);signal.removeEventListener('abort',stop);}
}
export function createRestockEmail(host, {messages, fetcher = globalThis.fetch.bind(globalThis), onState = () => {}}) {
  requiredMessages(messages,keys);
  owners.get(host)?.();
  const doc=host.ownerDocument;
  let generation=0,controller=null,closed=false,currentId=null;
  function active(gen) { return !closed && generation === gen && host.isConnected; }
  function node(tag, text) { const el=doc.createElement(tag); if (text !== undefined) el.textContent=text; return el; }
  function clear() { controller?.abort(); ++generation; host.replaceChildren(); currentId=null; }
  function destroy() { if(!closed){closed=true;clear();owners.delete(host);} }
  owners.set(host,destroy);
  async function show(id,{openForm=false}={}) {
    if(closed) return;
    clear();
    if(!normalizedId(id)) return;
    currentId=id; const gen=generation; controller=new AbortController(); const signal=controller.signal;
    let result;
    try { result=await request(fetcher,endpoint+'?'+new URLSearchParams({action:'restock',productId:id}),undefined,signal); }
    catch { if(active(gen)) onState('unavailable',id); return; }
    if(!active(gen)) return;
    const {code,json}=result;
    if(code!==200 || !json || json.productId!==id || json.availability!=='out_of_stock' || json.subscriptionAvailable!==true) {
      onState(code===200 && json?.productId===id && json?.availability==='in_stock'?'in_stock':'unavailable',id); return;
    }
    const serial='medar-restock-'+(++sequence);
    const toggle=node('button',messages.notify); toggle.type='button';
    const form=node('form'); form.id=serial; form.method='post'; form.noValidate=true;
    const label=node('label',messages.email); const input=node('input'); input.type='email';input.id=serial+'-email';label.htmlFor=input.id;
    input.required=true; input.maxLength=254;input.autocomplete='off';input.spellcheck=false;input.autocapitalize='none';
    const hint=node('p',messages.consent);hint.id=serial+'-hint';
    const error=node('span');error.id=serial+'-error';error.setAttribute('aria-live','polite');
    input.setAttribute('aria-describedby',hint.id+' '+error.id);
    const submit=node('button',messages.notify); submit.type='submit';
    form.append(label,input,hint,error,submit);form.hidden=!openForm;
    toggle.setAttribute('aria-controls',serial);toggle.setAttribute('aria-expanded',String(openForm));
    const status=node('p');status.setAttribute('role','status');status.setAttribute('aria-live','polite');status.tabIndex=-1;
    host.replaceChildren(toggle,form,status);
    let pending=false, done=false;
    toggle.onclick=()=>{if(pending||done)return;form.hidden=!form.hidden;toggle.setAttribute('aria-expanded',String(!form.hidden));if(!form.hidden)input.focus();else{input.value='';error.textContent='';input.removeAttribute('aria-invalid');}};
    input.oninput=()=>{error.textContent='';input.removeAttribute('aria-invalid');};
    form.onsubmit=async event=>{
      event.preventDefault();
      if(pending||done||!active(gen)||form.hidden||currentId!==id)return;
      const email=input.value.trim();
      if(!input.validity.valid || email.length>254){error.textContent=messages.invalid;input.setAttribute('aria-invalid','true');input.focus();return;}
      pending=true;submit.disabled=true;toggle.disabled=true;input.readOnly=true;form.setAttribute('aria-busy','true');status.textContent='';
      try{
        const res=await request(fetcher,endpoint+'?action=restock-subscribe',{productId:id,email},signal);
        if(!active(gen))return;
        if(res.code===202 && res.json?.status==='accepted'){
          done=true;input.value='';form.remove();toggle.remove();status.textContent=messages.accepted;status.focus({preventScroll:true});onState('accepted',id);
        }else if(res.code===400 && res.json?.error==='input'){
          error.textContent=messages.invalid;input.setAttribute('aria-invalid','true');input.focus();
        }else if(res.code===409 || res.code===503){
          done=true;input.value='';form.remove();toggle.remove();status.textContent=messages.failed;status.focus({preventScroll:true});onState('unavailable',id);
        }else {status.textContent=messages.failed;}
      }catch{if(active(gen))status.textContent=messages.failed;}
      finally{if(active(gen)&&!done){pending=false;submit.disabled=false;toggle.disabled=false;input.readOnly=false;form.removeAttribute('aria-busy');}}
    };
    onState('eligible',id);
  }
  return {show,destroy};
}

// Call before metrics or the generic hash router. A navigation/preview alone cannot mutate a subscription.
export function mountRestockLink(host,{messages,fetcher=globalThis.fetch.bind(globalThis),location=globalThis.location,history=globalThis.history}={}){
  const m=/^#\/restock\/(confirm|cancel)\/([A-Za-z0-9_-]{43})$/u.exec(location.hash);
  if(!/^#\/restock(?:\/|$)/u.test(location.hash))return null;
  requiredMessages(messages,['confirm','cancel','confirmed','cancelled','invalidLink','failed']);
  owners.get(host)?.();
  const kind=m?.[1];let token=m?.[2]||'';
  const route=location.pathname+location.search+'#/restock'+(kind?'/'+kind:'');
  // A refresh needs the original email link again. Do not let browser back/history retain the token.
  try { history.replaceState(history.state,'',route); } catch { host.replaceChildren(); return null; }
  return mountPreparedRestockLink(host,{messages,fetcher,receipt:{kind,token}});
}

export function mountPreparedRestockLink(host,{messages,fetcher=globalThis.fetch.bind(globalThis),receipt}={}){
  requiredMessages(messages,['confirm','cancel','confirmed','cancelled','invalidLink','failed']);
  owners.get(host)?.();
  const kind=['confirm','cancel'].includes(receipt?.kind)?receipt.kind:null;
  let token=typeof receipt?.token==='string'&&/^[A-Za-z0-9_-]{43}$/u.test(receipt.token)?receipt.token:'';
  const doc=host.ownerDocument,btn=doc.createElement('button'),status=doc.createElement('p');
  btn.type='button';if(kind)btn.textContent=messages[kind];
  status.tabIndex=-1;status.setAttribute('role','status');status.setAttribute('aria-live','polite');
  if(!kind||!token){
    status.textContent=messages.invalidLink;host.replaceChildren(status);
    let closed=false;function destroy(){if(closed)return;closed=true;host.replaceChildren();owners.delete(host);}
    owners.set(host,destroy);return {destroy};
  }
  host.replaceChildren(btn,status);
  let busy=false,dead=false,finished=false; const ctrl=new AbortController();
  function finish(key){finished=true;token='';btn.remove();status.textContent=messages[key];status.focus({preventScroll:true});}
  btn.onclick=async event=>{
    if(!event.isTrusted||dead||busy||finished||!host.isConnected)return;
    busy=true;btn.disabled=true;status.textContent='';
    const expected=kind==='confirm'?'confirmed':'cancelled';
    try{
      const {code,json}=await request(fetcher,endpoint+'?action=restock-'+kind,{token},ctrl.signal);
      if(dead||!host.isConnected)return;
      if(code===200&&json?.status===expected)finish(expected);
      else if(code===410&&json?.error==='invalid_link')finish('invalidLink');
      else status.textContent=messages.failed;
    }catch{if(!dead&&host.isConnected)status.textContent=messages.failed;}
    finally{busy=false;if(!dead&&!finished)btn.disabled=false;}
  };
  function destroy(){if(dead)return;dead=true;token='';ctrl.abort();host.replaceChildren();owners.delete(host);}
  owners.set(host,destroy);return {destroy};
}
