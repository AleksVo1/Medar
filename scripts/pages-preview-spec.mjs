// Curated public copy and image allowlist. Never import fixtures or storefront HTML.
export const BASE = '/Medar/';
export const images = Object.freeze({
  'hero_tabletop.webp':'d41fb2aea3a818f99ca1e86b5fbf993df2e80c70f1dae77dd0606c4e8c0ba0f5',
  'prod_acacia.webp':'dbf021cbc7eea7e9fade8976d5fc44359749a31c4d03a462bced2b63cfc6e794',
  'prod_buckwheat.webp':'18793a02bd499358bcf4a95d5e5cb4ad90970495ac66be0ee2d8712e410db2c6',
  'prod_seabuck.webp':'c626ef981b08ec0f1eb0b63b65830922c4101ecb91967befb2697fb3c765586e',
  'prod_nuts.webp':'66f2997a349809969b63a2daa5ab87cf0d3e07d405be79ffd01009676f5ef646',
  'prod_giftbox.webp':'1156efa37fddd08f6192a5b31a8c2c6a98e33b17bf2a8d8ae2caf5023b831301',
  'prod_candle.webp':'438da45836accf8c1db6854ed9e10b17c7e6955e585e94ceebc38845c9e60772'
});
export const groups = [
  {id:'honey', title:'Сортовий мед'},
  {id:'cream', title:'Крем-мед'},
  {id:'nuts', title:'Мед з горіхами'},
  {id:'gifts', title:'Подарункові ідеї'}
];
export const products = [
  {slug:'honey-acacia', group:'honey', title:'Мед білої акації', image:'prod_acacia.webp', flavor:'Легкий квітковий', detail:'Світла палітра й ніжний квітковий профіль. У макеті це приклад того, як можна відрізняти сорти за смаком.'},
  {slug:'honey-buckwheat', group:'honey', title:'Гречаний мед', image:'prod_buckwheat.webp', flavor:'Виразний карамельний', detail:'Темно-бурштиновий відтінок і насичений профіль. Його зручно порівняти зі світлішою акацією.'},
  {slug:'cream-seabuck', group:'cream', title:'Крем-мед з обліпихою', image:'prod_seabuck.webp', flavor:'Ягідна кислинка', detail:'Зразок картки для кремової текстури та ягідного смакового акценту.'},
  {slug:'nuts-mix', group:'nuts', title:'Горіхи в меді', image:'prod_nuts.webp', flavor:'Горіховий десерт', detail:'Ілюстрація поєднання хрумких горіхів і меду. Це не склад конкретного товару.'},
  {slug:'set-family', group:'gifts', title:'Подарунковий бокс', image:'prod_giftbox.webp', flavor:'Ідея для подарунка', detail:'Приклад оформлення подарункової добірки. Наповнення і паковання на ілюстрації умовні.'},
  {slug:'wax-candle', group:'gifts', title:'Свічка з вощини', image:'prod_candle.webp', flavor:'Деталь для подарунка', detail:'Приклад того, як виріб із вощини може доповнити подарункову добірку.'}
];
export const htmlPaths = ['index.html','catalog/index.html','404.html',...products.map(p=>'product/'+p.slug+'/index.html')];
export const files = [...htmlPaths,'pages.css','legacy.js','robots.txt',...Object.keys(images).map(name=>'assets/'+name)].sort();

