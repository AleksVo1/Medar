'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const labels = require('../admin-preview/order-labels');

test('existing order and fiscal-independent POS receipt references are preserved', () => {
  assert.equal(labels.display({id:'internal',number:'M-123'}, 'pickup'), '#M-123');
  assert.equal(labels.display({id:'internal',number:'POS-18'}, 'shared-pos'), '#POS-18');
  assert.equal(labels.display({id:'LOCAL-11',number:'№ 250'}, 'local'), '#250');
  assert.equal(labels.display({id:'ORD-11'}, 'local'), '#ORD-11');
});
test('readable codes use the whole identifier and distinguish payment and old local sources', () => {
  const a = '0123456789ab00000000000000000001';
  const b = '0123456789ab00000000000000000002';
  const code = labels.display({id:a}, 'card');
  assert.match(code, /^#MDR-C-\d{15}$/);
  assert.notEqual(code,labels.display({id:b}, 'card'));
  assert.equal(code,labels.display({id:a.toUpperCase(),state:'paid'}, 'card'));
  assert.equal(labels.display({id:a,number:'MDR-501'}, 'card'), '#MDR-501');
  const legacy = labels.display({id:a}, 'local');
  assert.match(legacy, /^#MDR-L-\d{15}$/);
  assert.equal(legacy,labels.display({id:'01234567-89ab-0000-0000-000000000001'}, 'local'));
  assert.equal(labels.stockDescription('Refund '+a), 'Refund '+legacy);
  assert.equal(labels.stockDescription('Коригування'), 'Коригування');
  assert.equal(labels.stockDescription('Refund POS-79'), 'Refund #POS-79');
});
test('missing or unrecognized IDs are not presented as operational order numbers', () => {
  for (const id of [undefined,null,0,false,{},'bad-id','abc123','abcdefgh-xxxx-xxxx-yxyx-badbadbadbad','ORD<1>','0'.repeat(33)]) {
    assert.equal(labels.display({id},'local'), '—');
    assert.equal(labels.display({id},'card'), '—');
  }
  assert.equal(labels.stockDescription('Refund bad-id'), 'Refund —');
});
