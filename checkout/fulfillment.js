/* One validation contract for the checkout steps and both order endpoints. */
(function (root, build) {
  const api = build();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.MedarFulfillment = api;
})(globalThis, () => {
  'use strict';
  const plain = v => v !== null && typeof v === 'object' && !Array.isArray(v);
  const fields = (obj, keys) => plain(obj) && Object.keys(obj).every(k => keys.includes(k));
  const clean = (s, max) => typeof s === 'string' && s.length <= max && !/[\u0000-\u001f\u007f<>]/.test(s) ? s.normalize('NFC').trim().replace(/\s+/gu,' ') : '';
  const name = value => {
    const n = clean(value, 120);
    return /^[\p{L}\p{M}]+(?:[’ʼ'‐-][\p{L}\p{M}]+)*(?: [\p{L}\p{M}]+(?:[’ʼ'‐-][\p{L}\p{M}]+)*)+$/u.test(n) ? n : '';
  };
  const phone = value => {
    const s = clean(value, 24);
    if (!/^\+?[0-9 ()-]+$/.test(s)) return '';
    const n = s.replace(/\D/g,'');
    return /^380\d{9}$/.test(n) ? '+'+n : /^0\d{9}$/.test(n) ? '+38'+n : '';
  };
  function validate(carrier, value) {
    const errors = [];
    const f = plain(value) ? value : {};
    const d = plain(f.delivery) ? f.delivery : {};
    const data = {name:name(f.name), phone:phone(f.phone), delivery:{}};
    const out = data.delivery;
    const need = (key,val) => { if (!val) errors.push(key); else out[key] = val; };
    if (!fields(f,['name','phone','delivery','receiver']) || !plain(f.delivery)) errors.push('delivery');
    if (carrier==='pickup') {
      if (!fields(d, ['pickupSlot'])) errors.push('delivery');
      if ('pickupSlot' in d) need('pickupSlot',clean(d.pickupSlot,80));
    } else if (carrier==='novaposhta' || carrier==='ukrposhta') {
      const np = carrier==='novaposhta';
      const allowed = np ? ['city','cityRef','type','point',...(d.type==='courier'?['building']:[])] : ['city','cityRef','tariff','point','postcode'];
      if (!fields(d,allowed)) errors.push('delivery');
      need('city',clean(d.city,160));
      need('cityRef',/^[\w.:-]{1,128}$/u.test(clean(d.cityRef,128)) && clean(d.cityRef,128));
      if (np) need('type',['branch','postomat','courier'].includes(d.type) && d.type);
      else need('tariff',['express','standard'].includes(d.tariff) && d.tariff);
      need('point',clean(d.point,300));
      if (np && d.type==='courier') need('building',/^(?=.*\d)[\p{L}\d\s/‐-]{1,20}$/u.test(clean(d.building,20)) && clean(d.building,20));
      if (!np) need('postcode',/^\d{5}$/.test(clean(d.postcode,5)) && clean(d.postcode,5));
    } else errors.push('carrier');
    if ('receiver' in f) {
      const receiver=f.receiver;
      if (!fields(receiver,['name','phone']) || !name(receiver.name) || !phone(receiver.phone)) errors.push('receiver');
      else data.receiver={name:name(receiver.name),phone:phone(receiver.phone)};
    }
    if (!data.name) errors.push('name');
    if (!data.phone) errors.push('phone');
    return {errors,data};
  }
  return Object.freeze({validate, normalize:(carrier,value)=>{const r=validate(carrier,value);return r.errors.length?null:r.data;}});
});
