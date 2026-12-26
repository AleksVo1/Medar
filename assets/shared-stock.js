(() => {
  'use strict';
  const product=/^(?:nuts-mix|prom-[0-9]{1,24})$/;
  const units=n=>Number.isSafeInteger(n)&&n>=0&&n<=1000000;
  let records=new Map(),signature='',pending=null,queued=null,checkedAt=0;
  async function read(){
    try{
      const r=await fetch('/api/medar-cod?action=pickup-stock',{credentials:'omit',cache:'no-store',mode:'same-origin',
        redirect:'error',signal:AbortSignal.timeout(6500)});
      if(!r.ok)return false;
      const data=await r.json(), next=new Map();
      if(!Array.isArray(data?.adjustments))return false;
      for(const row of data.adjustments){
        if(typeof row?.productId!=='string'||!product.test(row.productId)||next.has(row.productId)||!units(row.availableUnits))return false;
        const legacy=!Object.hasOwn(row,'reservedUnits')&&!Object.hasOwn(row,'issuedUnits');
        if(!legacy&&(!units(row.reservedUnits)||!units(row.issuedUnits)))return false;
        next.set(row.productId,Object.freeze({...(data.complete===true?{complete:true}:{}),availableUnits:row.availableUnits,
          ...(legacy?{}:{reservedUnits:row.reservedUnits,issuedUnits:row.issuedUnits})}));
      }
      const diff=JSON.stringify([...next].sort(([a],[b])=>a.localeCompare(b)));
      if(diff===signature)return false;
      records=next;signature=diff;return true;
    }catch{return false;}
  }
  function load({force=false}={}){
    if(/(^|\.)github\.io$/i.test(location.hostname))return Promise.resolve(false);
    if(pending){
      if(!force)return pending;
      // A just-completed mutation may not have been observed by the in-flight GET.
      if(!queued)queued=pending.then(async changed=>{
        queued=null;
        const after=await load({force:true});
        return changed||after;
      });
      return queued;
    }
    if(!force&&Date.now()-checkedAt<10000)return Promise.resolve(false);
    checkedAt=Date.now();
    pending=read().finally(()=>{pending=null;});
    return pending;
  }
  window.MedarSharedStock=Object.freeze({load,get:id=>records.get(id),verified:()=>signature!==''});
})();
