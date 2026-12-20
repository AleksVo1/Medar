'use strict';
const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const source=fs.readFileSync(require.resolve('../checkout/card-checkout.js'),'utf8');
function client(response) {
  const window={};
  vm.runInNewContext(source,{window,document:{readyState:'loading',addEventListener(){}},URL,URLSearchParams,AbortSignal,Date,fetch:async()=>Response.json(response)});
  return window.MedarCardCheckout;
}
const valid='https://pay.rozetkapay.com/checkout/sample?session=123';
const id='rz_'+'a'.repeat(43);
test('only an exact HTTPS hosted payment origin with a nonempty path can receive the shopper',()=>{
  const svc=client({});
  assert.equal(svc.hosted(valid),valid);
  for(const value of [null,'https://secure.wayforpay.com/invoice/test1234','http://pay.rozetkapay.com/checkout',
    'https://pay.rozetkapay.com.example/checkout','https://pay.rozetkapay.com@evil.invalid/checkout','https://example@pay.rozetkapay.com/checkout',
    'https://pay.rozetkapay.com:8123/checkout','https://pay.rozetkapay.com/',valid+'#fragment',
    'https://pay.rozetkapay.com//external','https://pay.rozetkapay.com/'+String.fromCharCode(10)+'next'])
    assert.equal(svc.hosted(value),'');
});
test('cart starts only a pending sandbox invoice; status never comes from the return URL',async()=>{
  const row={url:valid,id,mode:'sandbox',status:'pending'};
  assert.equal((await client(row).startCatalogCard('request',[])).url,valid);
  for(const alt of [{mode:'live'},{status:'paid'},{url:'https://wrong.invalid/invoice'}, {id:'short'}]){
    await assert.rejects(client({...row,...alt}).startCatalogCard('request',[]));
  }
  assert.equal(await client({mode:'sandbox',status:'pending'}).status(id),'pending');
  assert.equal(await client({mode:'sandbox',status:'paid'}).status(id),'paid');
  await assert.rejects(client({mode:'live',status:'paid'}).status(id));
});
