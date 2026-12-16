import assert from 'node:assert/strict';
import {test} from 'node:test';
import '../routing.js';

const r = globalThis.MedarRoutes;
test('real routes normalize slash, keep query and document anchors', () => {
  assert.equal(r.parse('/catalog?cat=gifts#filters').href, '/catalog/?cat=gifts#filters');
  assert.equal(r.parse('/index.html').href, '/');
  assert.equal(r.parse('/contacts/index.html').href, '/contacts/');
  assert.equal(r.parse('/product/honey-acacia/').id, 'honey-acacia');
});
test('root legacy address becomes a local real address; query preserved', () => {
  const legacy = new URL('https://example.test/?ref=store#/catalog?cat=gifts&cat=honey');
  const result = r.legacy(legacy);
  assert.equal(result.path, '/catalog');
  assert.deepEqual(result.params.getAll('cat'), ['gifts', 'honey']);
  assert.equal(result.params.get('ref'), 'store');
  assert.equal(r.legacy(new URL('https://example.test/#/order-success')).href, '/order-success/');
});
test('unrelated anchors keep their normal behavior', () => {
  assert.equal(r.legacy(new URL('https://example.test/#details')), undefined);
  assert.equal(r.legacy(new URL('https://example.test/cart/#/catalog')), undefined);
});
test('non-store routes not caught by the client router', () => {
  for (const path of ['/admin.html','/product/','/product/honey/acacia/','/about/','//example.test/','/storefront.js']) {
    assert.equal(r.parse(path), null, path);
  }
});
test('images from old fixture paths resolve from nested pages', () => {
  assert.equal(r.asset('./assets/prod_acacia.webp'), '/assets/prod_acacia.webp');
  assert.equal(r.asset('/assets/prod_acacia.webp'), '/assets/prod_acacia.webp');
});
