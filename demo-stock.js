// Storefront demo only. No admin storage, personal fields or provider calls.
(() => {
  const STORE_KEY = 'medar_storefront_demo_v1';
  const REQUEST_ID = /^[A-Za-z0-9_-]{8,80}$/;
  const ORDER_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  const {products, boxSlots} = globalThis.MedarFixtures;
  const byId = Object.fromEntries(products.map(product => [product.id, product]));
  const getProduct = id => Object.hasOwn(byId, id) ? byId[id] : undefined;
  const productVariant = (id, index) => Number.isInteger(index) && index >= 0 ? getProduct(id)?.variants[index] : undefined;
  const clone = value => JSON.parse(JSON.stringify(value));
  const int = n => Number.isSafeInteger(n) && n > 0;
  const component = row => productVariant(row?.prodId, row?.vIdx) ? {prodId:row.prodId,vIdx:row.vIdx} : null;
  function cleanCart(cart) {
    if (!Array.isArray(cart)) return [];
    return cart.slice(0, 40).flatMap(row => {
      if (!int(row?.qty)) return [];
      if (row.type === 'prod') {
        const entry = component(row);
        return entry ? [{type:'prod',...entry,qty:row.qty}] : [];
      }
      if (row.type === 'box' && Array.isArray(row.comps) && row.comps.length === 3) {
        const comps = row.comps.map(component);
        if (!comps.every(Boolean)) return [];
        const price = Math.round(comps.reduce((total,c) => total + productVariant(c.prodId,c.vIdx).price, 0) * 0.9);
        return [{type:'box',title:'Авторський бокс (−10%)',sub:comps.map(c=>getProduct(c.prodId).name).join(' + '),price,comps,qty:row.qty}];
      }
      return [];
    });
  }
  function itemsFromCart(cart) {
    const items = new Map();
    for (const line of cart) {
      const parts = line.type === 'box' ? line.comps : [line];
      for (const part of parts) {
        const key = part.prodId + ':' + part.vIdx;
        const quantity = (items.get(key)?.quantity ?? 0) + line.qty;
        items.set(key, {productId:part.prodId,variantIndex:part.vIdx,quantity});
      }
    }
    return [...items.values()].sort((a,b) => a.productId < b.productId ? -1 : a.productId > b.productId ? 1 : a.variantIndex-b.variantIndex);
  }
  function validItems(items) {
    return Array.isArray(items) && items.length > 0 && items.length <= 50
      && items.every(row => productVariant(row?.productId,row?.variantIndex) && int(row?.quantity) && row.quantity <= 99)
      && items.reduce((count,row) => count+row.quantity,0) <= 250;
  }
  function readSession(storage) {
    try {
      const raw = JSON.parse(storage?.getItem(STORE_KEY) ?? 'null');
      if (!raw) throw new Error('No basket');
      const cart = cleanCart(raw.cart);
      const slots = Array.isArray(raw.boxSlots) && raw.boxSlots.length === 3 ? raw.boxSlots.map(component) : clone(boxSlots);
      const fingerprint = JSON.stringify(itemsFromCart(cart));
      const p = raw.pending;
      const pending = p && typeof p.requestId === 'string' && REQUEST_ID.test(p.requestId) && validItems(p.items) && JSON.stringify(p.items) === fingerprint
        ? {requestId:p.requestId,items:p.items} : null;
      return {cart,boxSlots:slots,pending};
    } catch {
      return {cart:[],boxSlots:clone(boxSlots),pending:null};
    }
  }
  function writeSession(storage, st) {
    try {
      storage?.setItem(STORE_KEY, JSON.stringify({
        cart:cleanCart(st.cart),
        boxSlots:st.boxSlots.map(component),
        pending:st.pending
      }));
      return !!storage;
    } catch { return false; }
  }
  function validateStock(value) {
    const entries = Object.create(null);
    if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
    for (const product of products) {
      const quantities = value[product.id];
      if (!Array.isArray(quantities) || quantities.length !== product.variants.length
        || !quantities.every(qty => Number.isSafeInteger(qty) && qty >= 0)) return null;
      entries[product.id] = quantities.slice();
    }
    return entries;
  }
  async function api(path, payload) {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 8000);
    try {
      const response = await fetch(path, {
        method:payload ? 'POST' : 'GET',
        headers:payload ? {'Accept':'application/json','Content-Type':'application/json'} : {'Accept':'application/json'},
        ...(payload ? {body:JSON.stringify(payload)} : {}),
        credentials:'omit',
        cache:'no-store',
        referrerPolicy:'no-referrer',
        signal:controller.signal
      });
      return {status:response.status,body:await response.json()};
    } finally { clearTimeout(timeout); }
  }
  globalThis.MedarDemoStock = Object.freeze({
    ORDER_ID,getProduct,itemsFromCart,validItems,readSession,writeSession,validateStock,api
  });
})();

