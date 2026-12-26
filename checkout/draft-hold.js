(() => {
  'use strict';
  const key='medar-checkout-draft-v1', token=/^[A-Za-z0-9_-]{43}$/;
  let config=null,configAt=0,configPending=null,busy=null,submitted=null,discarded=Promise.resolve(),listener=null;
  const clientKey='medar-cart-client-v2';
  let clientId=null;
  function cartClient(){
    if(clientId)return clientId;
    try{clientId=sessionStorage.getItem(clientKey);}catch{}
    if(!/^[a-f0-9-]{36}$/i.test(clientId||'')){
      clientId=crypto.randomUUID();
      try{sessionStorage.setItem(clientKey,clientId);}catch{}
    }
    return clientId;
  }
  let row;
  try {row=JSON.parse(sessionStorage.getItem(key));}catch{}
  function save(value){
    row=value;
    try{if(row)sessionStorage.setItem(key,JSON.stringify(row));else sessionStorage.removeItem(key);}catch{}
  }
  function normalize(cart){
    if(!Array.isArray(cart) || !cart.length || cart.length>20)return null;
    const result=[];
    for(const entry of cart){
      if(entry?.type!=='prod' || !window.MedarPublished?.isCanonicalId(entry.prodId) || entry.vIdx!==0 ||
         !Number.isInteger(entry.qty) || entry.qty<1 || entry.qty>99)return null;
      result.push({productId:entry.prodId,variantIndex:entry.vIdx,quantity:entry.qty});
    }
    result.sort((a,b)=>a.productId<b.productId?-1:a.productId>b.productId?1:0);
    if(new Set(result.map(item=>item.productId)).size!==result.length)return null;
    return result;
  }
  const signature=items=>items?JSON.stringify(items):'';
  async function api(action,body,id){
    const response=await fetch('/api/medar-cod?'+new URLSearchParams({action,...(id?{id}:{})}),{
      cache:'no-store',mode:'same-origin',credentials:'same-origin',redirect:'error',signal:AbortSignal.timeout(11000),
      ...(body?{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)}:{})
    });
    const data=await response.json();
    if(!response.ok)throw Error(data?.error||'unavailable');
    return data;
  }
  function configure(){
    if(configPending)return configPending;
    if(config && Date.now()-configAt<30000)return Promise.resolve(config);
    configPending=api('catalog-availability').then(data=>{
      config={enabled:data?.draftEnabled===true,available:data?.draftAvailable===true};
      configAt=Date.now();return config;
    }).finally(()=>{configPending=null;});
    return configPending;
  }
  function discard(value){
    if(!token.test(value?.id||'') || value.state==='converted')return;
    discarded=discarded.then(()=>api('draft-release',{id:value.id}).catch(()=>{}));
  }
  function cartChanged(cart){
    const nextSnap=signature(normalize(cart));
    if(row && row.snapshot!==nextSnap){
      if(row.id!==submitted && row.state!=='converted')discard(row);
      save(null);listener?.(true);
    }
  }
  function deadline(data,previous){
    if(typeof data?.expiresAt!=='string' || typeof data.serverNow!=='string')return null;
    const end=Date.parse(data.expiresAt), now=Date.parse(data.serverNow);
    if(!Number.isFinite(end) || !Number.isFinite(now) || end-now>900000 || (previous?.deadline && end!==previous.deadline))return null;
    const localEnd=Math.min(previous?.localEnd??Infinity,Date.now()+Math.max(0,end-now));
    return {deadline:end,localEnd};
  }
  function canUse(cart){
    const snapshot=signature(normalize(cart));
    return row?.snapshot===snapshot && token.test(row.id||'') && (row.state==='held' && row.localEnd>Date.now() || row.id===submitted || row.state==='converted' && row.checkout===true)
      ? row.id:null;
  }
  const checkoutReady=cart=>config?.enabled!==true || Boolean(canUse(cart));
  function begin(id){
    if(id && row?.id===id){submitted=id;save({...row,checkout:true});}
  }
  function end(ok,id){
    if(id && row?.id===id){
      if(ok)save({...row,state:'converted',checkout:false});
      else submitted=null;
    }
    if(ok)submitted=null;
    listener?.();
  }
  function restrict(cart){
    const items=normalize(cart);
    return config?.enabled===true && Boolean(items);
  }
  function mount(container,getCart,clock,stopClock,update,onExpire){
    if(!container)return;
    const badge=container.querySelector('[role=timer]'),renew=container.querySelector('[data-draft-renew]');
    let stopped=false,checking=false,expiring=false;
    const expireNow=()=>{
      if(expiring||!row||row.id===submitted||row.state==='converted')return false;
      if(row.snapshot!==signature(normalize(getCart())))return false;
      expiring=true;
      if(typeof onExpire==='function'){
        save(null);
        stopClock();container.hidden=true;
        onExpire();
        return true;
      }
      save({...row,state:'expired'});
      expiring=false;
      return false;
    };
    const paint=()=>{
      if(stopped||!container.isConnected)return;
      const same=row && row.snapshot===signature(normalize(getCart()));
      const elapsed=same && (row.state==='expired'||row.state==='released');
      const usable=config?.enabled===true && same && (row.state==='held'||elapsed) && Number.isFinite(row.deadline) && Number.isFinite(row.localEnd);
      if(renew){renew.hidden=!usable || !elapsed || !config?.available;renew.disabled=checking;}
      if(usable){
        container.hidden=false;
        clock(elapsed?{...row,localEnd:Date.now()}:row,null,badge,()=>{
          if(row?.state==='held' && !expireNow())paint();
        });
      }else{
        stopClock();container.hidden=true;
      }
      update();
    };
    const sync=async()=>{
      if(stopped || checking || document.hidden)return;
      const items=normalize(getCart()),snapshot=signature(items);
      if(!items)return;
      checking=true;
      try{
        const settings=await configure();
        if(stopped)return;
        paint();
        if(!settings.enabled)return;
        if(!settings.available)return;
        cartChanged(getCart());
        if(row?.state==='converted')return;
        if(row?.state==='expired'||row?.state==='released'){if(expireNow())return;return;}
        if(row?.id && row.localEnd<=Date.now()){if(!expireNow())paint();return;}
        if(!row && signature(normalize(getCart()))===snapshot)save({snapshot,requestId:crypto.randomUUID(),state:'new'});
        const before=row;
        if(!before || before.snapshot!==snapshot || before.id===submitted)return;
        if(busy)await busy.catch(()=>{});
        if(stopped || row!==before)return;
        await discarded;
        if(stopped || row!==before)return;
        const pending=(async()=>{
          try{
            if(token.test(before.id||'')){
              const data=await api('draft-status',undefined,before.id);
              if(row!==before)return;
              const timing=deadline(data,before);
              if(!timing || !['held','released','converted','expired'].includes(data.state))return;
              save({...row,...timing,state:data.state});
              if(data.state==='expired'||data.state==='released'){expireNow();return;}
            }else{
              const data=await api('draft-reserve',{requestId:before.requestId,clientId:cartClient(),items});
              const timing=deadline(data);
              if(!token.test(data?.id||'') || !timing)return;
              const next={...before,...timing,id:data.id,state:timing.localEnd>Date.now()?'held':'expired'};
              if(row?.requestId===before.requestId){save(next);if(next.state==='expired')expireNow();}
              else discard(next);
            }
          }catch(error){
            if(row===before && error.message==='conflict' && before.id){
              save({...row,state:'expired'});expireNow();
            }
          }
        })();
        busy=pending;
        try{await pending;}finally{if(busy===pending)busy=null;}
        if(!stopped)paint();else listener?.();
      }catch{}finally{checking=false;if(renew)renew.disabled=false;}
    };
    const restart=()=>{
      if(stopped || checking || !config?.available || !['expired','released'].includes(row?.state) ||
         row.snapshot!==signature(normalize(getCart())))return;
      save({snapshot:row.snapshot,requestId:crypto.randomUUID(),state:'new'});
      paint();void sync();
    };
    renew?.addEventListener('click',restart);
    // Route redraws cannot restart the lease. The persisted requestId resolves an
    // ambiguous response, and stored server metadata survives reload and sleep.
    const onChange=restartNeeded=>{paint();if(restartNeeded&&!stopped&&normalize(getCart()))void sync();};
    listener=onChange;
    paint();void sync();
    window.addEventListener('focus',sync);
    const poll=setInterval(()=>{if(row?.state==='held')void sync();},30000);
    return ()=>{
      stopped=true;clearInterval(poll);window.removeEventListener('focus',sync);
      renew?.removeEventListener('click',restart);
      if(listener===onChange)listener=null;
    };
  }
  async function recover(cart){
    const items=normalize(cart), snapshot=signature(items);
    submitted=null;
    if(!items){save(null);listener?.(false);return null;}
    const reqId=crypto.randomUUID();
    save({snapshot,requestId:reqId,state:'new'});
    try{
      const settings=await configure();
      if(!settings?.enabled || !settings?.available){listener?.(false);return null;}
      if(row?.requestId!==reqId)return null;
      const data=await api('draft-reserve',{requestId:reqId,clientId:cartClient(),items});
      const timing=deadline(data);
      if(row?.requestId!==reqId){discard(data);return null;}
      if(!token.test(data?.id||'') || !timing){listener?.(false);return null;}
      const next={snapshot,requestId:reqId,...timing,id:data.id,state:timing.localEnd>Date.now()?'held':'expired'};
      save(next);
      listener?.(false);
      return next.state==='held'?next.id:null;
    }catch{
      if(row?.requestId!==reqId)return null;
      save(null);
      listener?.(false);
      return null;
    }
  }
  function watchExpiry(getCart,onExpire){
    const check=()=>{
      if(!row || row.state!=='held' || row.id===submitted || !Number.isFinite(row.localEnd) || row.localEnd>Date.now())return;
      if(row.snapshot!==signature(normalize(getCart())))return;
      save(null);onExpire();
    };
    window.addEventListener('pageshow',check);
    document.addEventListener('visibilitychange',check);
    setInterval(check,1000);
    setTimeout(check,0);
  }
  window.MedarDraftHold=Object.freeze({mount,cartChanged,canUse,checkoutReady,restrict,begin,end,recover,watchExpiry});
})();
