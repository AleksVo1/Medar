'use strict';
(function install(factory){
  const parser=factory();
  if(typeof module==='object'&&module.exports)module.exports=parser;
  else globalThis.MedarOverviewModel=parser;
})(function overviewModel(){
  const DAY=86400000, zone='Europe/Kyiv';
  const local=new Intl.DateTimeFormat('en-GB',{timeZone:zone,year:'numeric',month:'2-digit',day:'2-digit',
    hour:'2-digit',minute:'2-digit',second:'2-digit',hourCycle:'h23'});
  const n=x=>Number.isSafeInteger(x)&&x>=0;
  function ymd(x){
    if(typeof x!=='string'||!/^\d{4}-\d\d-\d\d$/.test(x))return NaN;
    const out=Date.parse(x+'T00:00:00.000Z');
    return Number.isFinite(out)&&new Date(out).toISOString().slice(0,10)===x?out:NaN;
  }
  function midnight(x,key){
    if(typeof x!=='string'||x.length>40||!/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,6})?(?:Z|[+-]\d\d:\d\d)$/.test(x))return false;
    const stamp=Date.parse(x);if(!Number.isFinite(stamp)||stamp%1000!==0)return false;
    const p=Object.fromEntries(local.formatToParts(stamp).map(x=>[x.type,x.value]));
    return p.year+'-'+p.month+'-'+p.day===key&&p.hour+p.minute+p.second==='000000';
  }
  function parse(d,role,days=1){
    const q=d?.range,w=d?.webCreated,c=d?.channels,a=d?.attention,p=d?.popular;
    if(!['owner','seller'].includes(role)||![1,7,30].includes(days)||d?.mode!=='sandbox'||d.realRevenueMinor!==null||d.realProfitMinor!==null||
      q?.days!==days||q.timeZone!==zone)return null;
    const start=ymd(q.startDay),end=ymd(q.endDay);
    if(!Number.isFinite(start)||!Number.isFinite(end)||end-start!==(days-1)*DAY||!midnight(q.startsAt,q.startDay)||
      !midnight(q.endsBefore,new Date(end+DAY).toISOString().slice(0,10)))return null;
    if(!w||![w.pickupCount,w.cardCount,w.deliveryCount,w.orderCount].every(n)||w.orderCount!==w.pickupCount+w.cardCount+w.deliveryCount||
      !c||![c.issuedPickupCount,c.recordedPosCount].every(n)||!n(c.issuedPickupCount+c.recordedPosCount)||
      !a||![a.newPickupCount,a.readyPickupCount].every(n)||(role==='owner'?!n(a.pendingReviewCount):a.pendingReviewCount!==null))return null;
    const channelCount=c.issuedPickupCount+c.recordedPosCount;
    if(!Array.isArray(p)||p.length>8||!p.every(x=>x&&typeof x.productId==='string'&&/^[A-Za-z0-9][A-Za-z0-9_-]{0,95}$/.test(x.productId)&&
      typeof x.name==='string'&&x.name.length<=400&&!!x.name.trim()&&[...x.name].length<=200&&!/[\p{Cc}\p{Cs}]/u.test(x.name)&&['piece','100g','kilogram'].includes(x.salesUnit)&&
      n(x.receiptCount)&&x.receiptCount>0&&x.receiptCount<=channelCount&&n(x.quantity)&&x.quantity>=x.receiptCount))return null;
    const key=x=>x.productId+':'+x.salesUnit;
    if(new Set(p.map(key)).size!==p.length||p.some((x,i)=>i>0&&(x.receiptCount>p[i-1].receiptCount||
      x.receiptCount===p[i-1].receiptCount&&(x.productId<p[i-1].productId||x.productId===p[i-1].productId&&x.salesUnit<=p[i-1].salesUnit))))return null;
    return {
      range:{days:q.days,startDay:q.startDay,endDay:q.endDay,endsBefore:q.endsBefore},webOrderCount:w.orderCount,
      issuedPickupCount:c.issuedPickupCount,recordedPosCount:c.recordedPosCount,
      newPickupCount:a.newPickupCount,readyPickupCount:a.readyPickupCount,pendingReviewCount:a.pendingReviewCount,
      popular:p.map(({productId,name,salesUnit,receiptCount,quantity})=>({productId,name,salesUnit,receiptCount,quantity}))
    };
  }
  return Object.freeze({parse});
});
