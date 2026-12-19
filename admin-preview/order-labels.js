/* Readable staff labels only. Never use these as a database key, payment
   reference, authorization token, or proof of a purchase. */
(function (scope, make) {
  const labels = make();
  if (typeof module !== 'undefined' && module.exports) module.exports = labels;
  else scope.MedarOrderLabels = labels;
})(globalThis, function () {
  'use strict';
  const unavailable = '—';
  const decimal = /^[1-9]\d{0,17}$/;
  const numbered = /^(?:M|POS|ORD|ORDER|LOCAL|MDR)-\d{1,18}$/;
  const hex = /^[a-f0-9]{32}$/i;
  const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
  function established(value) {
    if (typeof value === 'number' && Number.isSafeInteger(value) && value > 0) value = String(value);
    if (typeof value !== 'string') return '';
    const clean = value.trim().replace(/^[№#]\s*/, '').toUpperCase();
    return numbered.test(clean) || decimal.test(clean) ? '#' + clean : '';
  }
  function readableCode(kind, identity) {
    // Use the entire opaque staff key, not the leading (formerly visible) hex
    // prefix. The 15-digit code is stable across sort/filter/reload. Actions and
    // deduplication still use the full source-bound key even if display codes collide.
    return '#MDR-' + kind + '-' + (BigInt('0x' + identity) % 1000000000000000n).toString().padStart(15, '0');
  }
  function legacyLabel(order) {
    const key = order?.id;
    const known = established(order?.number) || established(key);
    if (known) return known;
    if (typeof key === 'string' && (hex.test(key) || uuid.test(key))) return readableCode('L', key.replaceAll('-', ''));
    return unavailable;
  }
  function display(order, source) {
    if (source === 'local') return legacyLabel(order);
    if (source === 'card') {
      return established(order?.number) || (typeof order?.id === 'string' && hex.test(order.id) ? readableCode('C', order.id) : unavailable);
    }
    return established(order?.number) || unavailable;
  }
  function stockDescription(value) {
    if (typeof value !== 'string') return '';
    if (!value.startsWith('Refund ')) return value;
    const key = value.slice(7);
    const label = /^#MDR-L-\d{15}$/.test(key) ? key : legacyLabel({id: key});
    return 'Refund ' + label;
  }
  return Object.freeze({display, stockDescription, unavailable});
});
