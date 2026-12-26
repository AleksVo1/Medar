'use strict';
// The build inlines this ahead of any third-party script. No raw token goes
// into window properties, analytics, history.state, the DOM, or a GET.
module.exports=function bootMedarRestock(messages){
  const keys=['notify','email','consent','invalid','accepted','failed','confirm','cancel','confirmed','cancelled','invalidLink'];
  const available=keys.every(k=>typeof messages[k]==='string'&&messages[k].trim());
  const prefix=/^#\/restock(?:\/|$)/u;
  const routePath=p=>typeof p==='string'&&(p==='/restock'||p.startsWith('/restock/'));
  let receipt=null, receiptRoute='', receiptEpoch=0, link=null, linkHost=null, currentPdp=null, synthetic=false;
  let loadPromise=null, surfaces=null;
  function releaseLink(){
    receiptEpoch++;
    link?.destroy();link=null;linkHost=null;receipt=null;receiptRoute='';
  }
  function capture(){
    const hash=location.hash;
    if(!prefix.test(hash))return false;
    const parsed=/^#\/restock\/(confirm|cancel)\/([A-Za-z0-9_-]{43})$/u.exec(hash);
    receiptRoute='#/restock'+(parsed?'/'+parsed[1]:(/^#\/restock\/(confirm|cancel)$/u.test(hash)?hash.slice(9):''));
    receipt={kind:parsed?.[1]||null,token:parsed?.[2]||null};
    if(hash===receiptRoute)return false;
    try{history.replaceState(history.state,'',location.pathname+location.search+receiptRoute);}
    catch{
      receipt=null;
      location.replace(location.pathname+location.search+receiptRoute);
    }
    return true;
  }
  capture();
  window.addEventListener('hashchange',event=>{
    if(synthetic)return;
    releaseLink();
    if(!capture())return;
    // The platform event can contain the unsanitized URL; do not forward
    // that event object to the remaining storefront listeners.
    event.stopImmediatePropagation();
    synthetic=true;try{window.dispatchEvent(new HashChangeEvent('hashchange'));}finally{synthetic=false;}
  },true);
  function load(){
    if(!available)return Promise.resolve(null);
    if(!loadPromise){
      const base=/(^|\.)github\.io$/i.test(location.hostname)?'./assets/':'/assets/';
      loadPromise=Promise.all([import(base+'restock-surfaces.mjs'),import(base+'restock-email.mjs')])
       .then(([s,r])=>{surfaces=s.createRestockSurfaces({messages});return r;})
       .catch(()=>{loadPromise=null;return null;});
    }
    return loadPromise;
  }
  let quickEpoch=0,pdpEpoch=0;
  function clearQuick(){++quickEpoch;surfaces?.closeQuickView();}
  function leavePdp(){++pdpEpoch;surfaces?.leaveProductPage();currentPdp=null;}
  window.MedarRestockUi=Object.freeze({
    isPath:routePath,
    quick(host,sku){
      if(!sku||!host?.isConnected){clearQuick();return;}
      const id=++quickEpoch;
      void load().then(m=>{if(m&&id===quickEpoch&&host.isConnected)surfaces.quickView(host,sku,'out_of_stock');});
    },
    closeQuick:clearQuick,
    leavePdp,
    pdp(host,sku,prior,focus){
      if(!sku||!host?.isConnected){leavePdp();return;}
      if(currentPdp?.sku===sku&&currentPdp.host===prior&&prior!==host){
        host.replaceWith(prior);host=prior;
        if(focus?.isConnected)focus.focus({preventScroll:true});
      }
      currentPdp={host,sku};const id=++pdpEpoch;
      void load().then(m=>{if(m&&id===pdpEpoch&&host.isConnected)surfaces.productPage(host,sku,'out_of_stock');});
    },
    link(host){
      if(!host?.isConnected||linkHost===host)return;
      link?.destroy();link=null;
      const id=++receiptEpoch;linkHost=host;const next=receipt&&location.hash===receiptRoute?receipt:null;
      // Once mounted, only the local controller holds a capability.
      receipt=null;
      void load().then(m=>{
        if(!m||id!==receiptEpoch||!host.isConnected)return;
        link=m.mountPreparedRestockLink(host,{messages,receipt:next});
      });
    }
  });
  window.addEventListener('pagehide',()=>{releaseLink();clearQuick();leavePdp();});
};
