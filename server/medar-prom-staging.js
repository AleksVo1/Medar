'use strict';
const maxBody = 2 * 1024 * 1024;
const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const sha256 = /^[0-9a-f]{64}$/;
const categoryFields = ['promId','parentPromId','sourceRow','nameUk','introUk','outroUk','imageUrl','reviewFlags'];
const productFields = ['promId','categoryPromId','sourceRow','sourceUrl','sourceSku','sourceVariantGroupId','nameUk',
  'descriptionUk','priceMinor','currency','salesUnit','declaredSalesUnit','imageUrls','reviewFlags'];
const plainObject = obj => Boolean(obj) && typeof obj === 'object' && !Array.isArray(obj);
const exact = (obj, keys) => plainObject(obj) && Object.keys(obj).length === keys.length &&
  keys.every(key=>Object.hasOwn(obj,key));
const pick = (obj,keys) => {
  if (!plainObject(obj) || keys.some(k=>!Object.hasOwn(obj,k))) throw new Error('incomplete preview');
  return Object.fromEntries(keys.map(k=>[k,obj[k]]));
};
const bounded = (v,max) => Array.isArray(v) && v.length > 0 && v.length <= max;
function matches(pattern,value) {
  return typeof value === 'string' && pattern.test(value);
}
function validPayload(data) {
  return exact(data,['schemaVersion','sourceSha256','categories','products']) && data.schemaVersion === 1 &&
    matches(sha256,data.sourceSha256) && bounded(data.categories,200) && bounded(data.products,500);
}

// Project ONLY the explicitly redacted source preview, not the original XLSX.
// Do not persist generated suggestions, private source metadata, RU overlays
// or approval metadata. SQL independently validates every submitted field.
function fromPreview(data) {
  if (!plainObject(data) || data.schemaVersion !== 1 || data.mode !== 'preview_only' ||
      data.publicationStatus !== 'not_authorized' || !matches(sha256,data.source?.sha256) ||
      !bounded(data.products,500) || !bounded(data.categories,200) ||
      data.stats?.productCount !== data.products.length || data.stats?.categoryCount !== data.categories.length)
    throw new Error('invalid preview');
  const seo = obj => pick(obj,['sourceTitleUk','sourceDescriptionUk']);
  const categories = data.categories.map(row=>({...pick(row,categoryFields),sourceSeo:seo(row.sourceSeo)}));
  const products = data.products.map(row=>{
    if (!Array.isArray(row.characteristics)) throw new Error('invalid characteristics');
    return {...pick(row,productFields),sourceSeo:seo(row.sourceSeo),
      characteristics:row.characteristics.map(x=>pick(x,['name','unit','value']))};
  });
  const payload = {schemaVersion:1,sourceSha256:data.source.sha256,categories,products};
  if (Buffer.byteLength(JSON.stringify(payload)) > maxBody - 128) throw new Error('preview exceeds limit');
  return payload;
}
async function readStageJson(req) {
  const length = req.headers['content-length'];
  const sizeError = () => Object.assign(new Error('size'),{statusCode:413});
  if (Number(length) > maxBody) throw sizeError();
  let value = req.body;
  if (value == null) {
    const chunks = [];
    let size = 0;
    for await (const chunk of req) {
      const bytes = Buffer.from(chunk);
      size += bytes.length;
      if (size > maxBody) throw sizeError();
      chunks.push(bytes);
    }
    value = Buffer.concat(chunks);
  }
  if (Buffer.isBuffer(value)) {
    if (value.length > maxBody) throw sizeError();
    value = value.toString('utf8');
  }
  if (typeof value === 'string') {
    if (Buffer.byteLength(value) > maxBody) throw sizeError();
    value = JSON.parse(value);
  }
  if (!plainObject(value)) throw new Error('shape');
  if (Buffer.byteLength(JSON.stringify(value)) > maxBody) throw sizeError();
  return value;
}
module.exports = {uuid,sha256,exact,matches,validPayload,fromPreview,readStageJson};
