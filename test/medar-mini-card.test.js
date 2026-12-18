'use strict';
const test=require('node:test'), assert=require('node:assert/strict'), vm=require('node:vm');
const card=require('../scripts/storefront-product-card.cjs');
const common = () => ({id:'sample',name:'Мед',catName:'Мед',variants:[{label:'шт.',price:125}],sub:'',img:'',ch:{site:true}});
function render(p,options={}) {
  const {shared=false,selected=0,amount=0,liked=false,stock=4,description='',label='В наявності'}=options;
  const s=Array.isArray(stock)?stock:[stock];
  const ctx={p,ui:{selVar:{[p.id]:selected}},getStock:(_,i)=>s[i],canRequest:(_,i,q)=>s[i]==null||q<=s[i],
    published:{has:()=>shared,meta:()=>({availableUnits:s[0],description}),availabilityLabel:()=>label},window:{MedarMiniCard:{likes:()=>liked}},
    store:{cart:amount?[{type:'prod',prodId:p.id,vIdx:selected,qty:amount}]:[]}};
  return vm.runInNewContext('('+card.toString()+')(p)',ctx);
}
test('missing images and unknown public stock do not create a brand photo, rating, or numeric stock',()=>{
  const html=render({...common(),img:'./assets/logo_medar.webp',gallery:[]},{shared:true,stock:null,label:'В наявності'});
  assert.match(html,/Фото оновлюється/);assert.doesNotMatch(html,/<img|logo_medar|class="mc-rating"|\(0 шт\.\)|mc-discount/);
  assert.match(html,/data-stock="yes">В наявності</);
});
test('stock and cart are per selected SKU; unavailable variant is marked, reachable, and cannot be ordered',()=>{
  const p=common();p.variants=[{label:'250 г',price:100},{label:'500 г',price:170,old:200}];
  const html=render(p,{selected:1,stock:[3,0]});
  assert.match(html,/data-mini-variant="1" aria-pressed="true" data-out/);assert.match(html,/170 ₴/);assert.match(html,/200 ₴/);assert.match(html,/−15%/);
  assert.match(html,/data-mini-action="add"[^>]+ disabled/);assert.match(html,/\?variant=1/);assert.match(html,/Немає в наявності/);
});
test('quantity controls honor the cart, available stock and favorite state',()=>{
  const html=render(common(),{amount:4,stock:4,liked:true});
  assert.match(html,/aria-label="Обране" aria-pressed="true"/);assert.match(html,/4 у кошику/);assert.match(html,/data-mini-action="inc"[^>]+ disabled/);assert.match(html,/data-mini-action="dec"/);assert.doesNotMatch(html,/data-mini-action="add"/);
});
test('only supplied ratings and real previous prices render; local product copy remains text',()=>{
  const p={...common(),name:'<Title>',img:'./assets/prod_acacia.webp',sub:'<summary>',rating:4.7,reviewsCount:3};
  const html=render(p);assert.match(html,/4,7 \(3\)/);assert.match(html,/&lt;Title&gt;/);assert.match(html,/&lt;summary&gt;/);assert.match(html,/<img/);assert.doesNotMatch(html,/<s>|<Title>|<summary>/);
});
