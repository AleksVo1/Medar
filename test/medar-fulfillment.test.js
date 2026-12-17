'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const f=require('../checkout/fulfillment');
const contact={name:"  Мар’яна  Квітка-Основ’яненко ",phone:"(050) 123-45-67"};
const up={city:'Одеса',cityRef:'22668',tariff:'standard',point:'65123 · Відділення',postcode:'65123'};
const np={city:'Одеса',cityRef:'city-01',type:'postomat',point:'Поштомат №10'};
const norm=(carrier,delivery,over={})=>f.normalize(carrier,{...contact,delivery,...over});
test('accepted contact is normalized consistently; pickup accepts no stale address',()=>{
  assert.deepEqual(norm('pickup',{}),{name:'Мар’яна Квітка-Основ’яненко',phone:'+380501234567',delivery:{}});
  assert.equal(norm('pickup',up),null); assert.equal(norm('mail',{}),null);
});
test('reject partial/invalid name and phone without rejecting Ukrainian characters',()=>{
  for(const name of [' ','123','Марія','Марія 7','Марія\nПетренко'])assert.equal(norm('pickup',{}, {name}),null);
  for(const phone of ['+380123','fax','+3801234567890123'])assert.equal(norm('pickup',{}, {phone}),null);
});
test('UP: city and selected address, five digit postcode, actual tariff required',()=>{
  assert.deepEqual(norm('ukrposhta',up)?.delivery,up);
  for(const key of Object.keys(up)) assert.equal(norm('ukrposhta',{...up,[key]:''}),null);
  assert.equal(norm('ukrposhta',{...up,postcode:'1234'}),null);
});
test('NP: chosen city and point required; courier must also supply building',()=>{
  assert.deepEqual(norm('novaposhta',np)?.delivery,np);
  assert.ok(norm('novaposhta',{...np,type:'branch'}));
  for(const key of Object.keys(np)) assert.equal(norm('novaposhta',{...np,[key]:''}),null);
  assert.equal(norm('novaposhta',{...np,type:'courier'}),null);
  assert.equal(norm('novaposhta',{...np,type:'courier',building:'12-Б'})?.delivery.building,'12-Б');
});
