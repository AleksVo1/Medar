'use strict';
const {createHmac, timingSafeEqual} = require('node:crypto');

// No live merchant option: this account is the vendor's shared integration fixture.
// https://wiki.wayforpay.com/uk/view/852472
const merchantAccount = 'test_merch_n1';
const endpoint = 'https://api.wayforpay.com/api';
const referencePattern = /^MD[0-9a-f]{32}$/;
const states = new Map([
  ['Approved','paid'], ['Declined','failed'], ['Expired','expired'],
  ['Refunded','reversed'], ['Voided','reversed'],
  ['Pending','pending'], ['InProcessing','pending'], ['WaitingAuthComplete','pending'],
  ['RefundInProcessing','pending'], ['Waiting','pending'], ['Created','pending']
]);

// Only these fixed tags may cross the API boundary. Never forward provider
// response bodies, reasons, payment details, links, references or exceptions.
const gatewayFailures = new Set([
  'gateway_unreachable','gateway_access_denied','gateway_credentials_rejected',
  'gateway_operation_disallowed','gateway_duplicate_order','gateway_request_rejected','gateway_response_invalid',
  'gateway_link_rejected','invoice_data_invalid'
]);
class GatewayError extends Error {
  constructor(code) { super('payment gateway failed'); this.code=code; }
}
function diagnostic(error) {
  return error instanceof GatewayError && gatewayFailures.has(error.code) ? error.code : null;
}
function reasonNumber(value) {
  return (typeof value==='string' || typeof value==='number') && /^\d{4}$/.test(String(value))
    ? String(value) : null;
}
function invoiceReason(result) {
  // The vendor's example interchanges reason & reasonCode on success.
  return reasonNumber(result.reasonCode) || (result.reasonCode==='Ok' && reasonNumber(result.reason));
}

function validInvoiceUrl(value) {
  if (typeof value !== 'string' || value.length > 1024) return false;
  if (/^https:\/\/secure\.wayforpay\.com\/invoice\/[A-Za-z0-9_-]{8,128}$/.test(value)) return true;
  if (!/^https:\/\/secure\.wayforpay\.com\/pay\/invoice\?[A-Za-z0-9_=&-]+$/.test(value)) return false;
  const params = new URL(value).searchParams;
  return params.size === 3 && params.get('acc') === merchantAccount &&
    /^[A-Za-z0-9_-]{8,128}$/.test(params.get('id') || '') &&
    /^[a-fA-F0-9]{32}$/.test(params.get('sign') || '');
}

// Preserve the provider's exact signed amount string. Compare money as integer
// kopiykas, never via floating-point multiplication or an approximate epsilon.
function kopiykas(value) {
  if (typeof value !== 'string' && typeof value !== 'number') return null;
  const m = /^(0|[1-9]\d{0,4})(?:\.(\d{1,2}))?$/.exec(String(value));
  if (!m) return null;
  return Number(m[1])*100 + Number((m[2] || '').padEnd(2,'0'));
}

function gateway(config, request) {
  // The provider mandates HMAC-MD5 over semicolon-separated UTF-8 fields.
  // Medar's own capabilities use a different, private HMAC-SHA256 key.
  const sign = values => createHmac('md5',config.testSecret).update(values.join(';'),'utf8').digest('hex');
  async function post(fields) {
    let response;
    try {
      response = await request(endpoint, {
        method:'POST', headers:{'Content-Type':'application/json',Accept:'application/json'},
        body:JSON.stringify({merchantAccount,apiVersion:1,...fields}),
        redirect:'error',signal:AbortSignal.timeout(6000)
      });
    } catch { throw new GatewayError('gateway_unreachable'); }
    if (!response.ok) throw new GatewayError(
      response.status===401 || response.status===403 ? 'gateway_access_denied' :
        response.status>=400 && response.status<500 ? 'gateway_request_rejected' : 'gateway_unreachable');
    let data;
    try { data = await response.json(); } catch { throw new GatewayError('gateway_response_invalid'); }
    if (!data || typeof data!=='object' || Array.isArray(data)) throw new GatewayError('gateway_response_invalid');
    return data;
  }

  // https://wiki.wayforpay.com/uk/view/608996852
  async function create(order, serviceUrl, time) {
    const {reference,amountKop,lines} = order;
    if (!referencePattern.test(reference) || !Number.isInteger(amountKop) ||
        amountKop < 1 || amountKop > 1000000 || !Array.isArray(lines) || lines.length < 1 || lines.length > 21 ||
        lines.some(line =>
          typeof line.name !== 'string' || !line.name.trim() || /[;\u0000-\u001f\u007f]/.test(line.name) ||
          !Number.isInteger(line.quantity) || line.quantity < 1 || line.quantity > 99 ||
          !Number.isInteger(line.priceKop) || line.priceKop < 1 || line.priceKop > amountKop) ||
        lines.reduce((sum,line) => sum + line.priceKop*line.quantity,0) !== amountKop) {
      throw new GatewayError('invoice_data_invalid');
    }
    const merchantDomainName = new URL(config.site).hostname;
    const amount = amountKop/100;
    const productName = lines.map(line => line.name);
    const productCount = lines.map(line => line.quantity);
    const productPrice = lines.map(line => line.priceKop/100);
    const merchantSignature = sign([merchantAccount,merchantDomainName,reference,time,amount,'UAH',
                                    ...productName,...productCount,...productPrice]);
    const result = await post({
      transactionType:'CREATE_INVOICE',merchantAuthType:'SimpleSignature',merchantDomainName,
      merchantSignature,language:'UA',serviceUrl,orderReference:reference,orderDate:time,
      amount,currency:'UAH',orderTimeout:order.ttlSeconds??3600,productName,productCount,productPrice,paymentSystems:'card'
    });
    const reason = invoiceReason(result);
    if (reason!=='1100') {
      if (reason==='1113' || reason==='1121') throw new GatewayError('gateway_credentials_rejected');
      if (reason==='1112') throw new GatewayError('gateway_duplicate_order');
      if (reason==='1117' || reason==='1118') throw new GatewayError('gateway_operation_disallowed');
      throw new GatewayError(reason ? 'gateway_request_rejected' : 'gateway_response_invalid');
    }
    if ((result.orderReference != null && result.orderReference !== reference) ||
        (result.merchantAccount != null && result.merchantAccount !== merchantAccount))
      throw new GatewayError('gateway_response_invalid');
    if (!validInvoiceUrl(result.invoiceUrl)) throw new GatewayError('gateway_link_rejected');
    return result.invoiceUrl;
  }

  function verify(data) {
    if (!data || data.merchantAccount !== merchantAccount || data.currency !== 'UAH' ||
        typeof data.orderReference !== 'string' || !referencePattern.test(data.orderReference) ||
        typeof data.merchantSignature !== 'string' || !/^[a-fA-F0-9]{32}$/.test(data.merchantSignature) ||
        (data.paymentSystem != null && data.paymentSystem !== 'card')) return null;
    const {orderReference,amount,currency,transactionStatus,reasonCode} = data;
    const amountKop = kopiykas(amount), status = states.get(transactionStatus);
    if (!amountKop || amountKop > 1000000 || !status ||
        !['string','number'].includes(typeof reasonCode) || !/^\d{4}$/.test(String(reasonCode))) return null;
    const auth = data.authCode ?? '', mask = data.cardPan ?? '';
    if (!['string','number'].includes(typeof auth) || !/^[A-Za-z0-9_-]{0,32}$/.test(String(auth)) ||
        typeof mask !== 'string' || (mask && !/^\d{0,8}\*{1,16}\d{0,4}$/.test(mask))) return null;
    const expected = sign([merchantAccount,orderReference,amount,currency,auth,mask,transactionStatus,reasonCode]);
    if (!timingSafeEqual(Buffer.from(data.merchantSignature,'hex'),Buffer.from(expected,'hex'))) return null;
    if (status === 'paid' && (String(reasonCode) !== '1100' ||
        (data.refundAmount != null && kopiykas(data.refundAmount) !== 0))) return null;
    return {reference:orderReference,amountKop,status};
  }

  // A shared test credential alone cannot authenticate a callback. Always
  // ask the fixed provider endpoint via TLS before recording ANY result.
  // https://wiki.wayforpay.com/uk/view/852117
  async function check(order) {
    const data = await post({transactionType:'CHECK_STATUS',orderReference:order.reference,
                            merchantSignature:sign([merchantAccount,order.reference])});
    const checked = verify(data);
    if (!checked || checked.reference !== order.reference || checked.amountKop !== order.amountKop)
      throw new Error('unconfirmed payment');
    return checked.status;
  }

  function accept(orderReference,time) {
    return {orderReference,status:'accept',time,signature:sign([orderReference,'accept',time])};
  }
  return {create,verify,check,accept};
}
module.exports = {gateway,validInvoiceUrl,diagnostic};
