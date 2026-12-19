'use strict';
(function expose(factory){
  const model=factory();
  if(typeof module==='object'&&module.exports)module.exports=model;
  else globalThis.MedarGiftDraftModel=model;
})(function giftDraftModel(){
  const exact=/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
  const attempt=/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
  const skuPattern=/^(nuts-mix|prom-[0-9]{1,24})$/;
  const uuid=x=>typeof x==='string'&&exact.test(x);
  const sku=x=>typeof x==='string'&&skuPattern.test(x);
  const scope=x=>typeof x==='string'&&/^[-A-Za-z0-9_]{43}$/.test(x);
  const safe=(x,a=0,b=999999999999999)=>Number.isSafeInteger(x)&&x>=a&&x<=b;
  const text=(x,min,max,trim=false)=>typeof x==='string'&&(trim||x===x.trim())&&![...x].some(c=>/[\p{Cc}\p{Cs}]/u.test(c))&&[...x.trim()].length>=min&&[...x.trim()].length<=max;
  const unit=x=>typeof x==='string'&&['piece','kilogram','100g'].includes(x);
  const count=x=>x===null||safe(x,0,1000000);
  const position=x=>x&&sku(x.productId)&&text(x.name,1,200)&&unit(x.salesUnit)&&count(x.availableUnits);
  const summary=x=>x&&uuid(x.id)&&text(x.name,2,120)&&safe(x.revision,1,2147483647)&&safe(x.sequence,1)&&typeof x.updatedAt==='string'&&x.updatedAt.length<=40&&Number.isFinite(Date.parse(x.updatedAt))&&count(x.capacity);
  const validComponent=x=>x&&sku(x.productId)&&unit(x.salesUnit)&&safe(x.quantity,1,99);
  const compare=(a,b)=>a===b?0:a<b?-1:1;
  const unique=keys=>new Set(keys).size===keys.length;
  const projectedSku=x=>({productId:x.productId,name:x.name,salesUnit:x.salesUnit,availableUnits:x.availableUnits});
  const projectedSummary=x=>({id:x.id,name:x.name,revision:x.revision,sequence:x.sequence,updatedAt:x.updatedAt,capacity:x.capacity});
  function parseStatus(raw,role){
    if(raw?.enabled!==true||raw.available!==true||!scope(raw.scope)||typeof raw.canWrite!=='boolean'||!['owner','seller'].includes(role))return null;
    return {scope:raw.scope,canWrite:role==='owner'&&raw.canWrite};
  }
  function parseSkus(raw,before=null){
    const xs=raw?.items,next=raw?.nextBefore;
    if(before!==null&&!sku(before)||!Array.isArray(xs)||xs.length>50||!xs.every(position)||
        xs.some((x,i)=>i>0?compare(x.productId,xs[i-1].productId)<=0:before!==null&&compare(x.productId,before)<=0)||
        next!==null&&(xs.length!==50||next!==xs.at(-1).productId))return null;
    return {items:xs.map(projectedSku),nextBefore:next};
  }
  function parseRecipes(raw,before=null){
    const xs=raw?.recipes,next=raw?.nextBefore;
    if(before!==null&&!safe(before,1)||!Array.isArray(xs)||xs.length>25||!xs.every(summary)||!unique(xs.map(x=>x.id))||
        xs.some((x,i)=>i>0?x.sequence>=xs[i-1].sequence:before!==null&&x.sequence>=before)||
        next!==null&&(xs.length!==25||next!==xs.at(-1).sequence))return null;
    return {recipes:xs.map(projectedSummary),nextBefore:next};
  }
  function parseRecipe(raw,id){
    const r=raw?.recipe,c=r?.components;
    if(!summary(r)||r.id!==id||!Array.isArray(c)||c.length<1||c.length>20||
        !c.every(x=>position(x)&&validComponent(x))||c.some((x,i)=>i>0&&compare(x.productId,c[i-1].productId)<=0))return null;
    const possible=c.filter(x=>x.availableUnits!==null).map(x=>Math.floor(x.availableUnits/x.quantity));
    const exactCapacity=possible.includes(0)?0:possible.length!==c.length?null:Math.min(...possible);
    if(r.capacity!==exactCapacity)return null;
    return {...projectedSummary(r),components:c.map(x=>({...projectedSku(x),quantity:x.quantity}))};
  }
  function draftBody({requestId,name,components,id,revision}={}){
    if(typeof requestId!=='string'||!attempt.test(requestId)||!text(name,2,120,true)||!Array.isArray(components)||components.length<1||components.length>20||
      !components.every(validComponent)||!unique(components.map(x=>x.productId))||((id==null)!==(revision==null))||
      id!=null&&(!uuid(id)||!safe(revision,1,2147483646)))return null;
    return Object.freeze({requestId,name:name.trim(),components:Object.freeze(components.map(({productId,salesUnit,quantity})=>Object.freeze({productId,salesUnit,quantity}))
      .sort((a,b)=>compare(a.productId,b.productId))),...(id!=null?{id,revision}:{})});
  }
  function decideSave(status,raw,body){
    if([401,403].includes(status))return {state:'access_denied'};
    if(status===409&&raw?.error==='staff_changed')return {state:'staff_changed'};
    if([404,409].includes(status))return {state:'conflict'};
    if([400,422].includes(status))return {state:'edit'};
    if(body&&(status===201&&raw?.created===true||status===200&&raw?.created===false)&&uuid(raw.id)&&(!body.id||raw.id===body.id)
       &&raw.revision===(body.revision==null?1:body.revision+1))return {state:'saved',id:raw.id,revision:raw.revision};
    return {state:'retry_same'};
  }
  return Object.freeze({parseStatus,parseSkus,parseRecipes,parseRecipe,draftBody,decideSave,sku,uuid,scope});
});
