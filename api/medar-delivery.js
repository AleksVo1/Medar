'use strict';
// Only read-only directory searches. The browser never supplies a provider URL, API
// key, model or method. No shipment, customer profile or waybill API is reachable.
const {originsFor} = require('../server/medar-access');
const readSmallJson = require('../server/medar-small-json');
const ref = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const id = /^\d{1,12}$/;
const locker = 'f9316480-5f2d-425d-bc2c-ac7cd29decf0';
const fields = {
  npCities: [], npPoints: ['cityRef','type'], upCities: [], upBranches: ['cityId','city']
};
const queryText = x => typeof x === 'string' && x.length <= 96 && /^[\p{L}\p{M}\p{N} .'’ʼ№/(),-]*$/u.test(x);
const clean = x => String(x ?? '').replace(/[<>\x00-\x1f]/g,'').trim().slice(0,320);
const terms = x => clean(x).toLowerCase().normalize('NFC').match(/[\p{L}\p{N}]+/gu) || [];
function valid(data) {
  if (!data || !Object.hasOwn(fields,data.action) || typeof data.action !== 'string' || !queryText(data.q)) return false;
  if (Object.keys(data).some(k => !['action','q',...fields[data.action]].includes(k))) return false;
  if (data.action === 'npPoints') return typeof data.cityRef === 'string' && ref.test(data.cityRef) &&
    ['courier','branch','postomat'].includes(data.type);
  if (data.action === 'upBranches') return typeof data.cityId === 'string' && id.test(data.cityId) &&
    queryText(data.city) && terms(data.city).length > 0;
  return true;
}
async function directory(data, env, request) {
  const {action, q, type, cityRef, city, cityId} = data;
  const headers = {Accept:'application/json'};
  const options = {headers, redirect:'error', signal:AbortSignal.timeout(3500)};
  const read = async url => {
    const response = await request(url, options);
    if (!response.ok) throw Error('directory');
    return response.json();
  };
  if (action === 'npCities' || action === 'npPoints') {
    const cities = action === 'npCities', street = type === 'courier';
    const calledMethod = cities ? 'getCities' : street ? 'getStreet' : 'getWarehouses';
    const methodProperties = cities ? {FindByString:q || 'Одеса', Limit:'18'} :
      {CityRef:cityRef, Limit:street ? '15' : '35'};
    if (!cities && (q || street)) methodProperties.FindByString = q || 'просп';
    if (type === 'postomat') methodProperties.TypeOfWarehouseRef = locker;
    options.method = 'POST';
    headers['Content-Type'] = 'application/json';
    options.body = JSON.stringify({apiKey:env.MEDAR_NP_API_KEY || '', modelName:'Address', calledMethod, methodProperties});
    const json = await read('https://api.novaposhta.ua/v2.0/json/');
    if (!json?.success || !Array.isArray(json.data)) throw Error('directory');
    if (cities) return json.data.filter(r => ref.test(r?.Ref) && clean(r.Description)).slice(0,18)
      .map(r => ({name:clean(r.Description), ref:clean(r.Ref), sub:clean(r.AreaDescription) || 'Україна'}));
    return json.data.filter(r => {
      if (!clean(r?.Description)) return false;
      const isLocker = r.TypeOfWarehouseRef === locker || r.CategoryOfWarehouse === 'Postomat';
      return street || (type === 'postomat' ? isLocker || (!r.CategoryOfWarehouse && !r.TypeOfWarehouseRef) : !isLocker);
    }).slice(0,25).map(r => ({label:street ? clean(clean(r.StreetsType)+' '+r.Description) : clean(r.Description),
      sub:clean(r.ShortAddress)}));
  }
  if (!env.MEDAR_UP_TOKEN) return null;
  headers.Authorization = 'Bearer ' + env.MEDAR_UP_TOKEN;
  const postcode = /^\d{5}$/.test(q);
  const cities = action === 'upCities';
  const path = cities ? 'get_city_by_region_id_and_district_id_and_city_ua' : 'get_postoffices_by_city_id';
  const params = new URLSearchParams(cities ? {city_ua:q || 'Одеса'} : postcode ? {postindex:q} : {city_id:cityId});
  const json = await read('https://www.ukrposhta.ua/address-classifier-ws/' + path + '?' + params);
  const entry = json?.Entries?.Entry;
  if (!entry || typeof entry !== 'object') throw Error('directory');
  const rows = Array.isArray(entry) ? entry : [entry];
  if (cities) return rows.filter(r => id.test(r?.CITY_ID) && clean(r.CITY_UA)).slice(0,18)
    .map(r => ({name:clean(r.CITY_UA), upCityId:clean(r.CITY_ID), sub:clean(r.REGION_UA) || 'Україна'}));
  const words = terms(q), cityKey = terms(city).join(' ');
  return rows.filter(r => r && (r.LOCK_CODE == null || String(r.LOCK_CODE) === '0') &&
    (r.ISVPZ == null || String(r.ISVPZ) === '1') && String(r.IS_SECURITY) !== '1' &&
    (r.CITY_UA ? terms(r.CITY_UA).join(' ') === cityKey : !postcode || String(r.CITY_ID) === cityId))
    .map(r => {
      const index = clean(r.POSTINDEX || r.POSTCODE);
      const address = clean(r.ADDRESS || r.STREET_UA_VPZ || [r.STREETTYPE_UA,r.STREET_UA,r.HOUSENUMBER].filter(Boolean).join(' '));
      const label = index + ' • ' + (clean(r.PO_SHORT) || 'Відділення Укрпошти') + (address ? ': ' + address : '');
      return {index, label};
    })
    .filter(row => /^\d{5}$/.test(row.index) && (postcode ? row.index === q :
      words.every(word => terms(row.label).some(t => t.includes(word)))))
    .slice(0,25);
}
function handlerFactory(env = process.env, request = fetch) {
  return async (req, res) => {
    res.setHeader('Cache-Control','no-store');
    res.setHeader('Content-Type','application/json; charset=utf-8');
    res.setHeader('X-Content-Type-Options','nosniff');
    const send = (code, body) => {res.statusCode = code; return res.end(JSON.stringify(body));};
    if (req.method !== 'POST') {res.setHeader('Allow','POST'); return send(405, {error:'method'});}
    if (!originsFor(env).has(req.headers.origin) ||
        !/^application\/json(?:;|$)/i.test(req.headers['content-type'] || '')) return send(403, {error:'origin'});
    if (Number(req.headers['content-length']) > 1024) return send(413, {error:'size'});
    try {
      let data;
      try {data = await readSmallJson(req);} catch {return send(400, {error:'input'});}
      if (!valid(data)) return send(400, {error:'input'});
      const items = await directory(data,env,request);
      return send(200, items ? {source:'live-api',items} : {source:'directory',items:[]});
    } catch { return send(503, {error:'unavailable'}); }
  };
}
module.exports = handlerFactory();
module.exports.handlerFactory = handlerFactory;
