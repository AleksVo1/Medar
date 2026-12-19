'use strict';
const test=require('node:test');
const a=require('node:assert/strict');
const {parse}=require('../admin-preview/overview-model');
const base={
 mode:'sandbox',range:{days:1,startDay:'2026-12-19',endDay:'2026-12-19',startsAt:'2026-12-18T22:00:00Z',endsBefore:'2026-12-19T22:00:00Z',timeZone:'Europe/Kyiv'},
 webCreated:{pickupCount:0,cardCount:0,deliveryCount:0,orderCount:0},
 channels:{issuedPickupCount:0,recordedPosCount:0},attention:{newPickupCount:0,readyPickupCount:0,pendingReviewCount:0},
 popular:[],realRevenueMinor:null,realProfitMinor:null};
const fixture=(id,r=2,q=3,u='piece')=>({productId:id,name:'Alpha',salesUnit:u,receiptCount:r,quantity:q,privateCost:999});
test('known zero survives and unverified financial data does not',()=>{
 const r=parse(base,'owner');
 a.equal(r.webOrderCount,0);a.equal(r.pendingReviewCount,0);a.equal(r.issuedPickupCount,0);
 for(const x of [{mode:'production'},{realRevenueMinor:0},{realProfitMinor:500},{channels:{}},{webCreated:{...base.webCreated,orderCount:4}}])a.equal(parse({...base,...x},'owner'),null);
});
test('roles protect pending reviews and unknown is never converted to a zero',()=>{
 const a1={...base,attention:{...base.attention,pendingReviewCount:null}};
 a.equal(parse(base,'seller'),null);a.equal(parse(a1,'owner'),null);a.equal(parse(a1,'seller').pendingReviewCount,null);a.equal(parse(a1,'guest'),null);
});
test('Kyiv change to summer time is a 23-hour day, and invalid calendar days fail closed',()=>{
 const range={...base.range,startDay:'2026-03-29',endDay:'2026-03-29',startsAt:'2026-03-28T22:00:00Z',endsBefore:'2026-03-29T21:00:00Z'};
 a.ok(parse({...base,range},'owner'));
 for(const alter of [{endsBefore:'2026-03-29T22:00:00Z'},{startsAt:'2026-03-29'},{startDay:'2026-02-30'},{timeZone:'UTC'},{days:7}])a.equal(parse({...base,range:{...range,...alter}},'owner'),null);
});
test('ranked exact product and units validate independently from web creation and omit private fields',()=>{
 const b={...base,webCreated:{pickupCount:2,cardCount:3,deliveryCount:4,orderCount:9},channels:{issuedPickupCount:1,recordedPosCount:4}};
 const p=[fixture('prom-1',2,4,'100g'),fixture('prom-1',2,2),fixture('prom-11',2,3),fixture('prom-9',1,10)];
 const shown=parse({...b,popular:p},'owner');a.ok(shown);a.equal(shown.webOrderCount,9);a.equal(shown.recordedPosCount,4);a.equal(shown.popular[0].privateCost,undefined);
 for(const items of [[...p].reverse(),[p[1],p[0]], [p[0],p[0]], [fixture('prom-1',6,6)], [fixture('prom-1',2,1)], [fixture('/local-1')]])a.equal(parse({...b,popular:items},'owner'),null);
});

test('historical product IDs and names follow the same bounds as the Overview API',()=>{
 const b={...base,channels:{issuedPickupCount:2,recordedPosCount:2}};
 const p=[fixture('Legacy_2026'),fixture('medar-honey-2026')];
 a.deepEqual(parse({...b,popular:p},'owner').popular.map(x=>x.productId),['Legacy_2026','medar-honey-2026']);
 for(const id of ['_not-canonical','../path','bad+id','z'.repeat(97)])a.equal(parse({...b,popular:[fixture(id)]},'owner'),null);
 for(const name of ['a'.repeat(201),'bad\nname','bad\x7fname','bad\ud800'])a.equal(parse({...b,popular:[{...p[0],name}]},'owner'),null);
 assertAcceptedBoundary();
 function assertAcceptedBoundary(){a.ok(parse({...b,popular:[{...p[0],name:'🍯'.repeat(200)}]},'owner'));}
});
