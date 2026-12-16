import {readFileSync, writeFileSync, mkdirSync} from 'node:fs';
import {dirname, join} from 'node:path';
import {fileURLToPath} from 'node:url';
import vm from 'node:vm';

const root = fileURLToPath(new URL('..', import.meta.url));
const read = path => readFileSync(join(root, path), 'utf8');
const output = vm.createContext({
  URL, URLSearchParams,
  localStorage: Object.freeze({getItem: () => null})
});
output.window = output;
vm.runInContext(read('shared-data.js'), output, {filename:'shared-data.js', timeout: 3000});
const seed = output.MedarStore.load();
// Copy only buyer-side fields. No supplier, cost, stock logs, inquiries or orders.
const fixtures = {
  freeShipping: output.MedarStore.FREE_SHIPPING,
  boxSlots: seed.boxSlots,
  products: seed.products.filter(p => p.ch.site).map(p => ({
    ...p, ch: {site:true}, variants: p.variants.map(({label,volKey,price,old,stock}) => ({label,volKey,price,old,stock}))
  }))
};
const fixtureSource = '// Generated public demo fixtures. Not a live stock snapshot.\n' +
  'globalThis.MedarFixtures = ' + JSON.stringify(fixtures, null, 2) + ';\n';
writeFileSync(join(root,'storefront-fixtures.js'), fixtureSource);
for (const filename of ['storefront-fixtures.js','routing.js','demo-stock.js','storefront.js']) {
  vm.runInContext(read(filename), output, {filename, timeout: 3000});
}
const render = expression => vm.runInContext(expression, output, {timeout: 2000});
const shell = read('scripts/storefront-shell.html');
const scripts = ['storefront-fixtures.js', 'routing.js', 'demo-stock.js', 'storefront.js']
  .map(file => '<script src="/' + file + '" defer></script>').join('\n  ');
const escape = value => String(value).replace(/[&<>"']/g, ch => ({
  '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;'
}[ch]));

function staticControls(html) {
  // Links remain functional. Defer all demo forms and controls to the runtime.
  return html.replace(/<(button|input|select|textarea)\b([^>]*?)>/gi,
    (match, tag, attrs) => /(?:^|\s)disabled(?:[\s=]|$)/.test(attrs)
      ? match : '<' + tag + ' disabled' + attrs + '>');
}
function build(path, title, contents, interactive = true) {
  const filename = join(root, path);
  mkdirSync(dirname(filename), {recursive:true});
  const html = shell
    .replace('{{TITLE}}', () => escape(title) + ' | Медар')
    .replace('{{SCRIPTS}}', () => interactive ? scripts : '')
    .replace('{{BODY}}', () => staticControls(contents));
  writeFileSync(filename, html);
}
build('index.html', 'Медова крамничка в Одесі', render('viewHome()'));
build('catalog/index.html', 'Каталог продукції', render('viewCatalog()'));
build('contacts/index.html', 'Бутік в Одесі та контакти', render('viewContacts()'));
render('store.cart = []'); // Real local/demo basket state only exists in the browser.
build('cart/index.html', 'Кошик', render('viewCart()'));
build('checkout/index.html', 'Оформлення замовлення', `
  <section class="max-w-[720px] mx-auto px-4 sm:px-6 py-10 space-y-4">
    <h1 class="section-title text-3xl sm:text-4xl font-extrabold">Оформлення замовлення</h1>
    <p class="text-sm text-[#52525B]">Щоб переглянути тестове оформлення, додайте товар у кошик і увімкніть JavaScript. Не вводьте реальні дані.</p>
    <a href="/cart/" class="btn-ink inline-block px-5 py-3 rounded-full text-sm font-bold">До кошика</a>
  </section>`);
build('order-success/index.html', 'Тестове замовлення', render('emptyOrderView()'));
const products = render('store.products.filter(p => p.ch.site).map(({id, name}) => ({id, name}))');
for (const {id,name} of products) {
  const path = output.MedarRoutes.product(id).slice(1) + 'index.html';
  build(path, name, render('viewProduct(getP(' + JSON.stringify(id) + '))'));
}
build('404.html', 'Сторінку не знайдено', render('missingView()'), false);
console.log('Згенеровано ' + (products.length + 7) + ' HTML-сторінок з fixtures (без SSR).');

