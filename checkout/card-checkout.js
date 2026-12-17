(() => {
  'use strict';
  const paymentUrl = '/api/medar-checkout';
  const supported = 'secure.wayforpay.com';
  const states = new Set(['pending','paid','failed','expired','reversed']);
  const tokenPattern = /^[A-Za-z0-9_-]{20,128}$/;
  function hosted(value) {
    try {
      const url=new URL(value);
      return url.protocol==='https:' && url.hostname===supported && (url.pathname==='/pay/invoice' || /^\/invoice\/[a-zA-Z0-9_-]+\/?$/.test(url.pathname)) &&
        !url.username && !url.password && !url.port?url.href:'';
    }catch{return '';}
  }
  async function request(query, body) {
    const response=await fetch(paymentUrl+'?'+new URLSearchParams(query),{
      cache:'no-store',mode:'same-origin',credentials:'same-origin',redirect:'error',
      signal:AbortSignal.timeout(12000),
      ...(body?{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)}:{})
    });
    if(!response.ok)throw Error('payment unavailable');
    return response.json();
  }
  async function availability() {
    const data=await request({action:'availability'});
    return data?.available===true && data.mode==='sandbox';
  }
  async function start(requestId,items) {
    const data=await request({action:'start'},{requestId,items});
    const url=hosted(data?.url);
    if(!url || !tokenPattern.test(data?.id||'') || data.mode!=='sandbox' || data.status!=='pending')throw Error('payment link unavailable');
    return {url,id:data.id};
  }
  async function status(id) {
    if(!tokenPattern.test(id||''))throw Error('invalid payment reference');
    const data=await request({action:'status',id});
    if(data?.mode!=='sandbox'||!states.has(data.status))throw Error('invalid payment status');
    return data.status;
  }
  window.MedarCardCheckout=Object.freeze({availability,start,status,hosted});
})();
