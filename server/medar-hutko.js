'use strict';

const {createHash, timingSafeEqual} = require('node:crypto');

// Documented public UAH test merchant; no configurable merchant or credentials.
// https://docs.hutko.org/uk/docs/page/2/
const merchantId = 1700002;
const createUrl = 'https://pay.hutko.org/api/checkout/url/';
const statusUrl = 'https://pay.hutko.org/api/status/order_id';
const referencePattern = /^MD[0-9a-f]{32}$/;
const limitKop = 1000000;
const states = new Map([
  ['created','pending'], ['processing','pending'], ['declined','failed'],
  ['approved','paid'], ['expired','expired'], ['reversed','reversed']
]);

function validInvoiceUrl(value) {
  return typeof value === 'string' &&
    /^https:\/\/pay\.hutko\.org\/(?:checkout|merchants\/a02323cc7b79504f1fcae9e680bf5cb546c2f155\/default\/index\.html)\?token=[0-9a-fA-F]{40}$/.test(value);
}

function plain(value) {
  return !!value && typeof value === 'object' && !Array.isArray(value) &&
    (Object.getPrototypeOf(value) === Object.prototype || Object.getPrototypeOf(value) === null);
}

function fieldAmount(value) {
  if (typeof value === 'number') return Number.isSafeInteger(value) && value >= 0 ? value : null;
  if (typeof value !== 'string' || !/^(0|[1-9][0-9]{0,11})$/.test(value)) return null;
  return Number(value);
}

function validOrder(order) {
  return plain(order) && typeof order.reference === 'string' &&
    referencePattern.test(order.reference) && Number.isInteger(order.amountKop) &&
    order.amountKop > 0 && order.amountKop <= limitKop;
}

// The gateway requires SHA1, not HMAC: password + sorted NONEMPTY values,
// pipe-delimited. Numeric zero is nonempty. The diagnostic field is not signed.
// https://docs.hutko.org/uk/docs/page/3/
function sign(fields,secret) {
  if (typeof secret!=='string' || !/^[\x21-\x7e]{4,128}$/.test(secret)) return null;
  const values = [secret];
  for (const name of Object.keys(fields).sort()) {
    if (name === 'signature' || name === 'response_signature_string') continue;
    const value = fields[name];
    if (value == null || value === '') continue;
    if (!['string','number'].includes(typeof value) ||
        (typeof value === 'number' && !Number.isSafeInteger(value))) return null;
    values.push(String(value));
  }
  return createHash('sha1').update(values.join('|'),'utf8').digest('hex');
}

function gateway(config, request) {
  async function post(url, fields) {
    const signature = sign(fields,config.testSecret);
    if (!signature) throw new Error('invalid payment request');
    const result = await request(url, {
      method:'POST',
      headers:{'Content-Type':'application/json',Accept:'application/json'},
      body:JSON.stringify({request:{...fields,signature}}),
      redirect:'error',signal:AbortSignal.timeout(12000)
    });
    if (!result.ok) throw new Error('payment gateway unavailable');
    const data = await result.json();
    if (!plain(data) || !plain(data.response)) throw new Error('invalid payment response');
    return data.response;
  }

  function verify(input) {
    // A callback is a notification only: the shared test password is PUBLIC.
    // The caller must re-check via the fixed TLS status endpoint independently.
    const data = plain(input) && Object.keys(input).length === 1 && plain(input.response)
      ? input.response : input;
    if (!plain(data) ||
        ![merchantId,String(merchantId)].includes(data.merchant_id) ||
        data.currency !== 'UAH' || typeof data.order_id !== 'string' ||
        !referencePattern.test(data.order_id) || typeof data.signature !== 'string' ||
        !/^[0-9a-f]{40}$/i.test(data.signature) ||
        (data.response_status != null && !['','success'].includes(data.response_status)) ||
        (data.error_code != null && !['',0,'0'].includes(data.error_code))) return null;
    const amountKop = fieldAmount(data.amount);
    const status = states.get(data.order_status);
    if (!status || !amountKop || amountKop > limitKop) return null;

    const expected = sign(data,config.testSecret);
    if (!expected || !timingSafeEqual(Buffer.from(data.signature,'hex'),Buffer.from(expected,'hex'))) return null;

    // The status documentation shows both current and older card spellings.
    if (data.payment_system != null && data.payment_system !== '' &&
        !['card','visa/mc'].includes(String(data.payment_system).toLowerCase())) return null;
    if (status === 'paid') {
      if (typeof data.payment_system !== 'string' ||
          !['card','visa/mc'].includes(data.payment_system.toLowerCase()) ||
          (data.tran_type != null && !['','purchase'].includes(data.tran_type)) ||
          (data.actual_currency && data.actual_currency !== 'UAH') ||
          (data.actual_amount != null && data.actual_amount !== '' && fieldAmount(data.actual_amount) !== amountKop) ||
          (data.reversal_amount != null && data.reversal_amount !== '' && fieldAmount(data.reversal_amount) !== 0)) return null;
    }
    if (status === 'reversed' && data.reversal_amount != null && data.reversal_amount !== '' &&
        fieldAmount(data.reversal_amount) !== amountKop) return null;
    return {reference:data.order_id,amountKop,status};
  }

  // Hosted card entry only: never send card details, prospects' contact details
  // or request saved-card tokens. Browser stays on issuer result page by default.
  async function create(order, serviceUrl) {
    if (!validOrder(order) || !Array.isArray(order.lines) || order.lines.length < 1 || order.lines.length > 21 ||
        typeof serviceUrl !== 'string' || !/^https:\/\/[a-z0-9.-]+$/.test(config.site || '') ||
        !serviceUrl.startsWith(config.site+'/')) throw new Error('unpriced invoice');
    const callback = new URL(serviceUrl);
    if (callback.origin !== config.site || callback.pathname !== '/api/medar-checkout' ||
        callback.hash || callback.searchParams.size !== 2 ||
        callback.searchParams.get('action') !== 'hutko_hook' ||
        !/^[A-Za-z0-9_-]{43}$/.test(callback.searchParams.get('k') || ''))
      throw new Error('invalid payment callback');
    let total = 0;
    const labels = [];
    for (const line of order.lines) {
      if (!plain(line) || typeof line.name !== 'string' || !line.name.trim() ||
          line.name.length > 512 || /[\u0000-\u001f\u007f]/.test(line.name) ||
          !Number.isInteger(line.quantity) || line.quantity < 1 || line.quantity > 99 ||
          !Number.isInteger(line.priceKop) || line.priceKop < 0 || line.priceKop > limitKop)
        throw new Error('unpriced invoice');
      total += line.priceKop * line.quantity;
      labels.push(line.name.trim().replace(/\|/g,' '));
    }
    if (total !== order.amountKop) throw new Error('unpriced invoice');
    const description = [...labels.join(', ')].slice(0,256).join('');
    const result = await post(createUrl,{
      merchant_id:merchantId,order_id:order.reference,order_desc:description,
      amount:order.amountKop,currency:'UAH',version:'1.0.1',lang:'uk',
      payment_systems:'card',preauth:'N',delayed:'N',lifetime:order.ttlSeconds??3600,
      server_callback_url:serviceUrl,required_rectoken:'N',subscription:'N'
    });
    if (result.response_status !== 'success' ||
        (result.merchant_id != null && ![merchantId,String(merchantId)].includes(result.merchant_id)) ||
        (result.order_id != null && result.order_id !== order.reference) ||
        !validInvoiceUrl(result.checkout_url)) throw new Error('invalid invoice');
    return result.checkout_url;
  }

  // https://docs.hutko.org/uk/docs/page/5/
  async function check(order) {
    if (!validOrder(order)) throw new Error('invalid payment order');
    const result = await post(statusUrl,{merchant_id:merchantId,order_id:order.reference});
    const verified = verify(result);
    if (!verified || verified.reference !== order.reference || verified.amountKop !== order.amountKop)
      throw new Error('unconfirmed payment');
    return verified.status;
  }

  // Hutko's callback ACK is HTTP 200 alone, after the state write.
  // https://docs.hutko.org/uk/docs/page/28/
  return {create,verify,check,accept:()=>({})};
}
module.exports = {gateway,validInvoiceUrl};
