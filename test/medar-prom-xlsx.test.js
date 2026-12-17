'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');
const {webcrypto}=require('node:crypto');
const context={window:{},crypto:webcrypto,ArrayBuffer,TextEncoder};
vm.runInNewContext(fs.readFileSync(path.join(__dirname,'../admin-preview/prom-xlsx.js'),'utf8'),context);
const {parse}=context.window.MedarPromXlsx;
const bytes=new Uint8Array([1,2,3]);

// Minimal ExcelJS worksheet interface. No private workbooks are included.
function sheet(name,headers,rows) {
  const data=[headers,...rows];
  return {
    name,data,rowCount:data.length,columnCount:headers.length,
    getRow(i) {
      const values=data[i-1];
      return {hasValues:values.some(x=>x!=null),getCell(j){return {value:values[j-1]}}};
    }
  };
}
function fixture() {
  const groups=sheet('Export Groups Sheet',[
    'Номер_групи','Номер_батьківської_групи','Назва_групи_укр','Опис_групи_до_списку_товарних_позицій_укр',
    'Опис_групи_після_списку_товарних_позицій_укр','Посилання_зображення_групи','HTML_заголовок_групи_укр','HTML_опис_групи_укр'
  ],[[5,null,'Категорія']]);
  const headers=[
    'Унікальний_ідентифікатор','Номер_групи','Код_товару','ID_групи_різновидів','Продукт_на_сайті',
    'Назва_позиції_укр','Опис_укр','Ціна','Валюта','Одиниця_виміру','Посилання_зображення','HTML_заголовок_укр',
    'HTML_опис','HTML_опис_укр','Кількість','Наявність','Особисті_нотатки',
    'Назва_Характеристики','Одиниця_виміру_Характеристики','Значення_Характеристики'
  ];
  const products=sheet('Export Products Sheet',headers,[1,2,3].map(i=>[
    i,'5',i===1?null:'SAME',null,'https://medar.prom.ua/ua/p'+i+'-test.html',
    'Назва','Опис','12,05','UAH','шт.','https://images.prom.ua/123.jpg',null,
    'Описание '+i,'Опис '+i,99999,'STOCK-STATUS','NOT-FOR-IMPORT','Колір',null,'Золотий'
  ]));
  return {groups,products,worksheets:[groups,products],getWorksheet(name){return this.worksheets.find(x=>x.name===name)}};
}

test('Prom: preserve separate IDs and SEO; do not transfer private columns or publish',async()=>{
  const wb=fixture();
  const dto=await parse(wb,bytes);
  assert.equal(dto.sourceSha256,require('node:crypto').createHash('sha256').update(bytes).digest('hex'));
  assert.equal(dto.products.length,3);
  assert.equal(dto.categories.length,1);
  assert.equal(dto.products[0].priceMinor,1205);
  assert.equal(dto.products[0].sourceSku,null);
  assert.equal(dto.products[1].promId,'2');
  assert.equal(dto.products[2].promId,'3');
  assert.ok(dto.products[2].reviewFlags.includes('duplicate_source_sku'));
  assert.equal(dto.products[0].sourceSeo.sourceDescriptionRu,'Описание 1');
  assert.equal(dto.products[0].sourceSeo.sourceDescriptionUk,'Опис 1');
  assert.equal(dto.products[0].characteristics[0].value,'Золотий');
  assert.doesNotMatch(JSON.stringify(dto),/99999|STOCK-STATUS|NOT-FOR-IMPORT|"stock"|"published"|"availability"/);
  assert.equal(JSON.stringify(await parse(wb,bytes)), JSON.stringify(dto));
});

test('Prom: require the two sheets, exact field headers and complete trait sets',async()=>{
  for (const edit of [
    wb=>wb.groups.name='Other',wb=>wb.worksheets.pop(),
    wb=>wb.products.data[0][12]='HTML_опис_укр',wb=>wb.products.data[0][19]='Other',
    wb=>wb.products.rowCount=502,wb=>wb.groups.rowCount=202
  ]) {
    const wb=fixture();edit(wb);
    await assert.rejects(parse(wb,bytes),/TEMPLATE_REQUIRED/);
  }
});

test('Prom: reject formulas and spreadsheet errors, never consume cached results',async()=>{
  for(const col of [0,4,7,12,13,19]) {
    const wb=fixture();
    wb.products.data[1][col]={formula:'1+1',result:2};
    await assert.rejects(parse(wb,bytes),/FORMULA:2/);
  }
  const wb=fixture();wb.groups.data[1][2]={error:'#N/A'};
  await assert.rejects(parse(wb,bytes),/INVALID_ROW:2/);
});

test('Prom: stop on ambiguous product identities, missing or cyclic groups, invalid pricing or image hosts',async()=>{
  for(const edit of [
    wb=>wb.groups.data[1][1]='5',wb=>wb.products.data[1][1]=900,
    wb=>wb.products.data[2][0]='1',wb=>wb.products.data[1][7]='1.234',
    wb=>wb.products.data[1][8]='USD',wb=>wb.products.data[1][10]='https://example.org/123.jpg',
    wb=>wb.products.data[1][4]='https://medar.prom.ua/ua/p2-test.html',
    wb=>wb.products.data[1][13]='а'.repeat(4001)
  ]) {
    const wb=fixture();edit(wb);
    await assert.rejects(parse(wb,bytes),/INVALID_ROW:/);
  }
});
