(()=>{
'use strict';
const pane=document.querySelector('#apanel-overview[data-overview-stage4]'),model=window.MedarOverviewModel;
if(!pane||!model||!['owner','seller'].includes(typeof serverRole==='string'&&serverRole))return;
const K=JSON.parse(pane.dataset.overviewStage4),p=id=>pane.querySelector('#overview-'+id);
const orders=p('order-count'),scope=p('metric-scope'),channels=p('channels-body'),attention=p('attention-body'),popular=p('popular-body');
const period=p('period');
const placeholders=new Map([channels,attention,popular].map(x=>[x,x.firstElementChild.cloneNode(true)]));
const initialScope=scope.textContent, initialCount=orders.textContent;
const E=(tag,value,cls)=>{const n=document.createElement(tag);if(value!==undefined)n.textContent=value;if(cls)n.className=cls;return n;};
const format=new Intl.NumberFormat('uk-UA');
let pending=null,epoch=0,days=1;
function clear(){
  orders.textContent=initialCount;scope.textContent=initialScope;
  for(const [target,original] of placeholders)target.replaceChildren(original.cloneNode(true));
}
function invalidate(){
  epoch++;pending?.abort();pending=null;
  pane.removeAttribute('aria-busy');clear();
}
function apply(o){
  orders.textContent=format.format(o.webOrderCount);
  const date=day=>day.split('-').reverse().join('.');
  scope.textContent='Тестовий режим · '+(o.range.days===1?date(o.range.endDay):date(o.range.startDay)+' – '+date(o.range.endDay));
  const mode=scope.textContent,bars=E('div',undefined,'moverview-bars'),total=o.issuedPickupCount+o.recordedPosCount;
  channels.replaceChildren(bars);
  bars.setAttribute('role','group');bars.setAttribute('aria-label',mode);
  for(const [label,count,cls] of [[K.issued,o.issuedPickupCount,'moverview-fill--green'],[K.recorded,o.recordedPosCount,'moverview-fill--dark']]){
    const row=E('div',undefined,'moverview-bar-row'),meta=E('div',undefined,'moverview-bar-meta'),track=E('div',undefined,'moverview-track');
    const percent=total?Math.round(count/total*100):0;
    meta.append(E('span',label),E('strong',format.format(count)+(total?' ('+percent+'%)':'')));
    const fill=E('div',undefined,'moverview-fill '+cls);fill.style.width=percent+'%';track.append(fill);track.setAttribute('aria-hidden','true');
    row.append(meta,track);bars.append(row);
  }
  function list(target,entries){
    if(!entries.length)return;
    const ul=E('ul',undefined,'moverview-list');
    for(const [label,value] of entries){
      const li=E('li');li.append(E('span',label,'font-semibold'),E('span',value,'tabular font-bold'));ul.append(li);
    }
    target.replaceChildren(ul);
  }
  const queue=[[K.fresh,format.format(o.newPickupCount)],[K.ready,format.format(o.readyPickupCount)]];
  if(o.pendingReviewCount!==null)queue.push([K.reviews,format.format(o.pendingReviewCount)]);
  list(attention,queue);
  list(popular,o.popular.map(x=>[x.name,K.receipts+': '+format.format(x.receiptCount)]));
  if(o.popular.length)popular.firstElementChild.setAttribute('aria-label',mode);
}
const visible=()=>!pane.hidden&&!document.hidden;
async function refresh(){
  invalidate();if(!visible())return;
  const own=epoch,selected=days,ctl=new AbortController();pending=ctl;pane.setAttribute('aria-busy','true');
  const timer=setTimeout(()=>ctl.abort(),6500);
  try{
    const response=await fetch('/api/medar-cod?action=overview&days='+selected,{method:'GET',mode:'same-origin',
      credentials:'same-origin',redirect:'error',cache:'no-store',referrerPolicy:'no-referrer',headers:{Accept:'application/json'},signal:ctl.signal});
    if(own!==epoch||!visible())return;
    if(response.status===401||response.status===403){window.dispatchEvent(new Event('medar:staff-access-denied'));return;}
    if(response.status!==200||!/^application\/json(?:;|$)/i.test(response.headers.get('content-type')||''))return;
    const o=model.parse(await response.json(),serverRole,selected);
    if(o&&own===epoch&&visible())apply(o);
  }catch{}finally{clearTimeout(timer);if(own===epoch){pending=null;pane.removeAttribute('aria-busy');}}
}
period?.addEventListener('click',event=>{
  const button=event.target.closest('button[data-days]');
  if(!button||!period.contains(button))return;
  const n=Number(button.dataset.days);if(![1,7,30].includes(n)||n===days)return;
  days=n;
  for(const item of period.querySelectorAll('button[data-days]'))item.setAttribute('aria-pressed',String(item===button));
  void refresh();
});
new MutationObserver(()=>{if(visible())void refresh();else invalidate();}).observe(pane,{attributes:true,attributeFilter:['hidden']});
for(const evt of ['pagehide','medar:staff-access-denied','medar:staff-logout'])window.addEventListener(evt,invalidate);
window.addEventListener('pageshow',e=>{if(e.persisted&&visible())void refresh();});
document.addEventListener('visibilitychange',()=>{if(visible())void refresh();else invalidate();});
if(visible())void refresh();
})();
