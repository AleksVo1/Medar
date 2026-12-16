// Site-root route contract for the static Medar prototype.
(() => {
  const titles = Object.freeze({
    '/': 'Медова крамничка в Одесі',
    '/catalog': 'Каталог продукції',
    '/contacts': 'Бутік в Одесі та контакти',
    '/cart': 'Кошик',
    '/checkout': 'Оформлення замовлення',
    '/order-success': 'Тестове замовлення'
  });
  const productId = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
  const parse = value => {
    if (!value.startsWith('/') || value.startsWith('//') || value.includes('\\')) return null;
    const absolute = new URL(value, 'https://local.invalid');
    const path = absolute.pathname.replace(/\/index\.html$/, '/').replace(/\/$/, '') || '/';
    const id = path.startsWith('/product/') ? path.slice('/product/'.length) : null;
    if (!Object.hasOwn(titles, path) && !(id && productId.test(id))) return null;
    const pathname = path === '/' ? '/' : path + '/';
    return {
      path,
      id,
      params: absolute.searchParams,
      title: titles[path],
      href: pathname + absolute.search + absolute.hash
    };
  };
  const legacy = location => {
    const from = parse(location.pathname);
    if (from?.path !== '/' || !location.hash.startsWith('#/')) return undefined;
    const into = parse(location.hash.slice(1));
    if (!into || (into.id && !productId.test(into.id))) return null;
    const outer = new URLSearchParams(location.search);
    for (const k of new Set(into.params.keys())) {
      outer.delete(k);
      for (const v of into.params.getAll(k)) outer.append(k, v);
    }
    const url = new URL(into.href, 'https://local.invalid');
    url.search = outer.toString();
    return parse(url.pathname + url.search + url.hash);
  };
  const product = id => {
    if (!productId.test(id)) throw new TypeError('Invalid product id');
    return '/product/' + id + '/';
  };
  const catalog = cat => '/catalog/' + (cat ? '?' + new URLSearchParams({cat}) : '');
  const asset = value => {
    const name = String(value).replace(/^(?:\.\/|\/)/, '');
    return /^assets\/[a-z0-9_-]+\.webp$/.test(name) ? '/' + name : '/assets/prod_giftbox.webp';
  };
  globalThis.MedarRoutes = Object.freeze({parse, legacy, product, catalog, asset, titles});
})();

