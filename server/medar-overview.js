'use strict';
const {authenticateStaff}=require('./medar-pickup-crm');
const {overviewStage4Enabled}=require('./medar-overview-rollout');
const actions=new Map([['overview','GET']]);
const units=new Set(['piece','kilogram','100g']);
const dayRegex=/^\d{4}-\d{2}-\d{2}$/;
const idRegex=/^[A-Za-z0-9][A-Za-z0-9_-]{0,95}$/;
const msDay=86_400_000;
const num=x=>Number.isSafeInteger(x)&&x>=0;
const id=s=>typeof s==='string'&&idRegex.test(s);
const str=(s,max)=>typeof s==='string'&&s.length<=max*2&&!!s.trim()&&[...s].length<=max&&!/[\p{Cc}\p{Cs}]/u.test(s);
const date=s=>typeof s==='string'&&dayRegex.test(s)&&Number.isFinite(Date.parse(s))&&new Date(s).toISOString().slice(0,10)===s;
const instant=s=>typeof s==='string'&&s.length<=40&&/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,6})?(?:Z|[+-]\d\d:\d\d)$/.test(s)&&Number.isFinite(Date.parse(s));
const kyiv=new Intl.DateTimeFormat('en-CA',{timeZone:'Europe/Kyiv',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',second:'2-digit',hourCycle:'h23'});
const asKyivParts=s=>Object.fromEntries(kyiv.formatToParts(new Date(s)).map(x=>[x.type,x.value]));
function isKyivMidnight(stamp,localDay){
 const p=asKyivParts(stamp);
 return p.year+'-'+p.month+'-'+p.day===localDay&&p.hour==='00'&&p.minute==='00'&&p.second==='00'&&new Date(stamp).getUTCMilliseconds()===0;
}
function dto(o,days,owner){
 if(o?.mode!=='sandbox'||o.realRevenueMinor!==null||o.realProfitMinor!==null||
    !Array.isArray(o.popular)||o.popular.length>8)throw Error('invalid overview');
 const {range,webCreated,channels,attention}=o;
 if(range?.days!==days||range.timeZone!=='Europe/Kyiv'||!date(range.startDay)||!date(range.endDay)||
  Date.parse(range.endDay)-Date.parse(range.startDay)!==(days-1)*msDay||!instant(range.startsAt)||!instant(range.endsBefore)||
  !isKyivMidnight(range.startsAt,range.startDay)||
  !isKyivMidnight(range.endsBefore,new Date(Date.parse(range.endDay)+msDay).toISOString().slice(0,10)))throw Error('invalid range');
 if(!webCreated||!channels||!attention)throw Error('invalid sections');
 const {pickupCount,cardCount,deliveryCount,orderCount}=webCreated,{issuedPickupCount,recordedPosCount}=channels,
  {newPickupCount,readyPickupCount,pendingReviewCount}=attention;
 if(![pickupCount,cardCount,deliveryCount,orderCount,issuedPickupCount,recordedPosCount,newPickupCount,readyPickupCount].every(num)||
   orderCount!==pickupCount+cardCount+deliveryCount||(owner?!num(pendingReviewCount):pendingReviewCount!==null))throw Error('invalid counts');
 let previous=null;const seen=new Set();
 const popular=o.popular.map(p=>{
  const {productId,name,salesUnit,receiptCount,quantity}=p||{};
  const key=productId+'\0'+salesUnit;
  if(!id(productId)||!str(name,200)||!units.has(salesUnit)||!num(receiptCount)||receiptCount<1||
   !num(quantity)||quantity<receiptCount||receiptCount>issuedPickupCount+recordedPosCount||seen.has(key)||
   (previous!==null&&(receiptCount>previous.count||(receiptCount===previous.count&&key<=previous.key))))throw Error('invalid popular row');
  seen.add(key);previous={key,count:receiptCount};
  return {productId,name,salesUnit,receiptCount,quantity};
 });
 const {startDay,endDay,startsAt,endsBefore}=range;
 return {mode:'sandbox',range:{days,startDay,endDay,startsAt,endsBefore,timeZone:'Europe/Kyiv'},
  webCreated:{pickupCount,cardCount,deliveryCount,orderCount},channels:{issuedPickupCount,recordedPosCount},
  attention:{newPickupCount,readyPickupCount,pendingReviewCount},popular,realRevenueMinor:null,realProfitMinor:null};
}
async function route({req,res,env,request,config,query,rpc,send,fail}){
 res.setHeader('Vary','Cookie, Origin');
 if(req.headers['sec-fetch-site']==='cross-site'||(req.headers.origin!==undefined&&req.headers.origin!==config.site))return fail(403,'origin');
 const d=query.get('days')??'1';
 if(!['1','7','30'].includes(d)||query.size!==1+Number(query.has('days'))||query.getAll('days').length>1)return fail(400,'invalid');
 const auth=await authenticateStaff(req,res,env,request,config);
 if(auth.error)return fail(auth.status,auth.error);
 if(!overviewStage4Enabled(env))return fail(503,'unavailable');
 const owner=(env.MEDAR_OWNER_IDS||'').split(',').map(x=>x.trim()).includes(auth.id);
 return send(200,dto(await rpc('overview_v1',{p_days:Number(d),p_owner:owner}),Number(d),owner));
}
module.exports={actions,route};
