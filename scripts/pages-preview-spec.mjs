// Reviewed Pages copy and binary allowlist. No imports from storefront fixture data.
export const BASE = '/Medar/';
export const images = Object.freeze({
  'hero_tabletop.webp':'d41fb2aea3a818f99ca1e86b5fbf993df2e80c70f1dae77dd0606c4e8c0ba0f5',
  'prod_acacia.webp':'dbf021cbc7eea7e9fade8976d5fc44359749a31c4d03a462bced2b63cfc6e794',
  'prod_buckwheat.webp':'18793a02bd499358bcf4a95d5e5cb4ad90970495ac66be0ee2d8712e410db2c6',
  'prod_seabuck.webp':'c626ef981b08ec0f1eb0b63b65830922c4101ecb91967befb2697fb3c765586e',
  'prod_berry.webp':'3dcaae42855e3a3f121180e170d3b37d2b97a5664aa8e5286ab4cb64221e67b6',
  'prod_choco.webp':'3ff3b638e0044114559d504b04fb88c3acc1c392d91f600f047e9ae451c8c540',
  'prod_nuts.webp':'66f2997a349809969b63a2daa5ab87cf0d3e07d405be79ffd01009676f5ef646',
  'prod_giftbox.webp':'1156efa37fddd08f6192a5b31a8c2c6a98e33b17bf2a8d8ae2caf5023b831301',
  'prod_candle.webp':'438da45836accf8c1db6854ed9e10b17c7e6955e585e94ceebc38845c9e60772'
});
export const groups = [
  {id:'honey', title:'Сортовий мед'},
  {id:'cream', title:'Крем-мед'},
  {id:'nuts', title:'Мед з горіхами'},
  {id:'gifts', title:'Подарункові ідеї'},
  {id:'apitherapy', title:'Продукти бджільництва'},
  {id:'extras', title:'Декор'}
];
export const products = [
  {slug:'honey-acacia', group:'honey', title:'Мед білої акації', image:'prod_acacia.webp', flavor:'Легкий квітковий профіль', detail:'Світлий сорт із м’яким смаком. Для порівняння погляньте на насиченіший гречаний мед.'},
  {slug:'honey-buckwheat', group:'honey', title:'Гречаний мед', image:'prod_buckwheat.webp', flavor:'Насичений профіль', detail:'Темно-бурштиновий мед із виразним ароматом. Відрізняється за смаком і кольором від світлої акації.'},
  {slug:'cream-seabuck', group:'cream', title:'Крем-мед з обліпихою', image:'prod_seabuck.webp', flavor:'Ягідна кислинка', detail:'М’яка кремова текстура та виразна кислинка обліпихи.'},
  {slug:'cream-berry', group:'cream', title:'Крем-мед «Лісова ягода»', image:'prod_berry.webp', flavor:'Ягідний смак', detail:'Кремова текстура й ягідний акцент.'},
  {slug:'cream-choco', group:'cream', title:'Шоколадний крем-мед із фундуком', image:'prod_choco.webp', flavor:'Шоколад і фундук', detail:'Шоколадний смак із горіховими нотами фундука.'},
  {slug:'nuts-mix', group:'nuts', title:'Горіхи в меді', image:'prod_nuts.webp', flavor:'Горіховий десерт', detail:'Поєднання хрумких горіхів і меду.'},
  {slug:'set-family', group:'gifts', title:'Подарунковий бокс', image:'prod_giftbox.webp', flavor:'Ідея для подарунка', detail:'Медова добірка для подарунка. Точне наповнення поки не вказане.'},
  {slug:'wax-candle', group:'extras', title:'Свічка з вощини', image:'prod_candle.webp', flavor:'Деталь для подарунка', detail:'Свічка, якою можна доповнити подарункову добірку.'},
  {slug:'api-course-joints', group:'apitherapy', title:'Добірка продуктів бджільництва', image:null, flavor:null, detail:'Опис і характеристики ще не додано.'},
  {slug:'api-extract', group:'apitherapy', title:'Продукт бджільництва', image:null, flavor:null, detail:'Опис і характеристики ще не додано.'}
];

export const address = 'просп. Князя Володимира Великого, 137г';
export const customerPaths = ['','catalog/','contacts/','cart/','checkout/','order-success/'];
export const htmlPaths = [
  ...customerPaths.map(path=>path+'index.html'),'404.html','admin.html',
  ...products.map(p=>'product/'+p.slug+'/index.html')
];
export const files = [...htmlPaths,'pages.css','legacy.js','robots.txt',...Object.keys(images).map(name=>'assets/'+name)].sort();

