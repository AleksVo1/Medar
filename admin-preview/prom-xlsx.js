(() => {
  'use strict';
  const PRODUCTS = 'Export Products Sheet', GROUPS = 'Export Groups Sheet';
  const fields = {
    products: {
      id:'Унікальний_ідентифікатор', group:'Номер_групи', sku:'Код_товару',
      variant:'ID_групи_різновидів', url:'Продукт_на_сайті', name:'Назва_позиції_укр',
      body:'Опис_укр', price:'Ціна', currency:'Валюта', unit:'Одиниця_виміру',
      images:'Посилання_зображення', title:'HTML_заголовок_укр',
      uk:'HTML_опис_укр', ru:'HTML_опис'
    },
    groups: {
      id:'Номер_групи', parent:'Номер_батьківської_групи', name:'Назва_групи_укр',
      intro:'Опис_групи_до_списку_товарних_позицій_укр',
      outro:'Опис_групи_після_списку_товарних_позицій_укр',
      images:'Посилання_зображення_групи', title:'HTML_заголовок_групи_укр',
      uk:'HTML_опис_групи_укр'
    }
  };
  const traits = ['Назва_Характеристики','Одиниця_виміру_Характеристики','Значення_Характеристики'];
  const units = new Map([['шт.','piece'],['кг','kilogram'],['100 г','100g']]);
  const entity = /&(?:#[0-9]{1,8}|#x[0-9a-f]{1,8}|[a-z][a-z0-9]{1,30});/i;
  const fail = reason => { throw Error(reason); };
  const invalid = row => fail('INVALID_ROW:' + row);

  // Never mount spreadsheet HTML or follow embedded links. The template's
  // separate, inert document decodes HTML entities and handles Word markup.
  function plain(value) {
    if (!value.includes('<') && !value.includes('&') && !value.includes('>')) return normalize(value);
    const template = document.createElement('template');
    template.innerHTML = value;
    const ignore = /^(script|style|svg|math|template|iframe|object|embed|noscript|head|title)$/;
    const block = /^(article|aside|blockquote|br|dd|div|dl|dt|footer|h[1-6]|header|hr|li|main|ol|p|pre|section|table|tbody|thead|tr|ul)$/;
    const parts = [];
    function visit(node) {
      if (node.nodeType===3) { parts.push(node.data); return; }
      if (node.nodeType!==1 || ignore.test(node.localName)) return;
      const isBlock = block.test(node.localName);
      if (isBlock) parts.push('\n');
      else if (node.localName==='td'||node.localName==='th') parts.push(' ');
      node.childNodes.forEach(visit);
      if (isBlock) parts.push('\n');
    }
    template.content.childNodes.forEach(visit);
    return normalize(parts.join(''));
  }
  function normalize(text) {
    return text.replace(/\u00a0/g,' ').split(/\r?\n/).map(s=>s.trim().replace(/[ \t]+/g,' ')).filter(Boolean).join('\n').normalize('NFC');
  }
  function cell(c,n) {
    const v=c.value;
    if (v==null) return '';
    if (typeof v==='object' && ('formula' in v || 'sharedFormula' in v)) fail('FORMULA:'+n);
    if (typeof v==='number' && Number.isFinite(v) && Math.abs(v)<=Number.MAX_SAFE_INTEGER) return String(v);
    if (typeof v!=='string' || v.length>32767) invalid(n);
    return v.normalize('NFC').replace(/\r\n?/g,'\n').trim();
  }
  function checked(s,limit,n) {
    if ([...s].length > limit || /[<>\u0000-\u0008\u000b-\u001f\u007f-\u009f]/u.test(s) || entity.test(s)) invalid(n);
    return s;
  }
  function id(v,n) {
    if (!/^[1-9]\d{0,23}$/.test(v)) invalid(n);
    return v;
  }
  function images(raw,n) {
    const list=[...new Set(raw.split(/[\s,]+/).filter(Boolean))];
    if (list.length>50 || list.some(u=>u.length>1000 || u.includes('..') ||
      !/^https:\/\/images\.prom\.ua\/[A-Za-z0-9_./%~-]+\.(?:jpg|jpeg|png|webp|gif|avif)$/.test(u))) invalid(n);
    return list;
  }
  function price(s,n) {
    if (!/^\d{1,7}([.,]\d{1,2})?$/.test(s)) invalid(n);
    const [whole,fraction='']=s.split(/[.,]/);
    const amount=Number(whole)*100 + Number(fraction.padEnd(2,'0'));
    if (amount<=0 || amount>999999999) invalid(n);
    return amount;
  }
  function read(sheet,kind,limit,convert) {
    if (!sheet || sheet.rowCount<2 || sheet.rowCount>limit+1 || sheet.columnCount>512) fail('TEMPLATE_REQUIRED');
    const header=sheet.getRow(1), columns={}, characteristicColumns=[];
    for (let i=1;i<=sheet.columnCount;i++) {
      const label=cell(header.getCell(i),1);
      const field=Object.keys(fields[kind]).find(k=>fields[kind][k]===label);
      if (field) {
        if (columns[field]) fail('TEMPLATE_REQUIRED');
        columns[field]=i;
      } else if (kind==='products'&&traits.includes(label)) {
        if (label!==traits[characteristicColumns.length%3] || characteristicColumns.length>=300) fail('TEMPLATE_REQUIRED');
        characteristicColumns.push(i);
      }
    }
    if (Object.keys(columns).length!==Object.keys(fields[kind]).length || characteristicColumns.length%3) fail('TEMPLATE_REQUIRED');
    const result=new Map();
    for (let n=2;n<=sheet.rowCount;n++) {
      const row=sheet.getRow(n);
      if (!row.hasValues) continue;
      // Explicit projection: no stock, availability, notes or other unapproved fields.
      const item=Object.fromEntries(Object.entries(columns).map(([k,i])=>[k, cell(row.getCell(i),n)]));
      if (!item.name || result.has(item.id)) invalid(n);
      const sourceSeo={
        sourceTitleUk:checked(plain(item.title),500,n)||null,
        sourceDescriptionUk:checked(plain(item.uk),4000,n)||null
      };
      if (kind==='products' && item.ru) sourceSeo.sourceDescriptionRu=checked(plain(item.ru),4000,n)||null;
      const reviewFlags=[];
      if (!sourceSeo.sourceTitleUk || !sourceSeo.sourceDescriptionUk) reviewFlags.push('seo_incomplete');
      const common={promId:id(item.id,n),sourceRow:n,nameUk:checked(item.name,500,n),sourceSeo,reviewFlags};
      const record=convert(item,n,common);
      if (kind==='products') {
        record.characteristics=[];
        for(let k=0;k<characteristicColumns.length;k+=3) {
          const [name,unit,value]=characteristicColumns.slice(k,k+3).map(i=>cell(row.getCell(i),n));
          if (!name&&!unit&&!value) continue;
          if (!name||!value) invalid(n);
          record.characteristics.push({name:checked(name,255,n),unit:checked(unit,100,n)||null,value:checked(value,2000,n)});
        }
      }
      result.set(common.promId,record);
    }
    if (!result.size) fail('TEMPLATE_REQUIRED');
    return result;
  }
  // Keep the same review markers as the offline Prom preview. None of them
  // constitutes approval or merges two rows into one product.
  function markContent(flags,text,raw='') {
    const words=text.toLowerCase().match(/[\p{L}\p{N}_]+/gu)||[];
    if (words.some(w=>/^(?:ліку|лікарськ|цілющ|профілакти|цілител|діабет|протизапальн|бактерицид|захворюван|онколог|антибіотик|показання$|дозуван|антисепти|суглоб|афродизіак|імунітет|дієт)/.test(w))) flags.push('health_claim_terms');
    if (/[ыэъё]/i.test(text) || words.some(w=>/^(?:смесь|мёд|применение|натуральный|вкус|состав|жидкий|содержит)$/.test(w))) flags.push('possible_non_uk_text');
    if (words.some(w=>/^(?:алкогольн|горілк|спирт|настоянк|медовух|вино$)/.test(w))) flags.push('alcohol_terms');
    if (/prom\.ua|пишіть\s+(?:в|у)\s+(?:viber|telegram)|(?:tel|mailto):|\d\s*(?:грн|uah)(?![\p{L}\p{N}_])/iu.test(text+'\n'+raw)) flags.push('visible_price_link_or_contact');
  }
  function group(r,n,common) {
    const photos=images(r.images,n);
    if (photos.length>1) invalid(n);
    if (/<[a-z]/i.test(r.intro+r.outro)) common.reviewFlags.push('html_converted_to_plain_text');
    const introUk=checked(plain(r.intro),20000,n)||null, outroUk=checked(plain(r.outro),20000,n)||null;
    markContent(common.reviewFlags,[common.nameUk,introUk,outroUk].join('\n'));
    common.reviewFlags.sort();
    return {...common,parentPromId:r.parent?id(r.parent,n):null,introUk,outroUk,imageUrl:photos[0]||null};
  }
  function product(r,n,common) {
    const match=/^https:\/\/medar\.prom\.ua\/(?:ua\/)?p(\d{1,24})(?:-[A-Za-z0-9_-]+)?\.html$/.exec(r.url);
    if (r.url.length>1000 || match?.[1]!==common.promId || r.currency!=='UAH' || !units.has(r.unit)) invalid(n);
    const descriptionUk=checked(plain(r.body),20000,n);
    const imageUrls=images(r.images,n);
    const flags=common.reviewFlags;
    markContent(flags,common.nameUk+'\n'+descriptionUk,r.body);
    if (/<[a-z]/i.test(r.body)) flags.push('html_converted_to_plain_text');
    if (!descriptionUk) flags.push('empty_description');
    else if (descriptionUk.replace(/\s+/g,' ').length<80) flags.push('description_under_80_chars');
    if (!imageUrls.length) flags.push('no_image_in_source');
    if (!r.sku) flags.push('missing_source_sku');
    if (r.unit!=='шт.') flags.push('weight_unit_checkout_review');
    return {...common,categoryPromId:id(r.group,n),sourceSku:checked(r.sku,255,n)||null,
      sourceVariantGroupId:r.variant?id(r.variant,n):null,sourceUrl:r.url,descriptionUk,
      priceMinor:price(r.price,n),currency:r.currency,salesUnit:units.get(r.unit),declaredSalesUnit:r.unit,imageUrls};
  }
  async function parse(workbook,bytes) {
    if (workbook?.worksheets?.length!==2) fail('TEMPLATE_REQUIRED');
    if (!(bytes instanceof ArrayBuffer || ArrayBuffer.isView(bytes)) || !bytes.byteLength) fail('INVALID_FILE');
    if (bytes.byteLength>8000000) fail('FILE_TOO_LARGE');
    const groups=read(workbook.getWorksheet(GROUPS),'groups',200,group);
    for (const g of groups.values()) {
      const seen=new Set([g.promId]);
      let parent=g.parentPromId;
      while(parent) {
        if (!groups.has(parent)||seen.has(parent)) invalid(g.sourceRow);
        seen.add(parent);
        parent=groups.get(parent).parentPromId;
      }
    }
    const products=read(workbook.getWorksheet(PRODUCTS),'products',500,product);
    const skuCounts=new Map(),nameCounts=new Map();
    const nameKey=p=>p.nameUk.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu,'');
    for(const p of products.values()) {
      if (!groups.has(p.categoryPromId)) invalid(p.sourceRow);
      const sku=p.sourceSku?.toLowerCase();
      if (sku) skuCounts.set(sku,(skuCounts.get(sku)||0)+1);
      const name=nameKey(p);
      nameCounts.set(name,(nameCounts.get(name)||0)+1);
    }
    for(const p of products.values()) {
      if (skuCounts.get(p.sourceSku?.toLowerCase())>1) p.reviewFlags.push('duplicate_source_sku');
      if (nameCounts.get(nameKey(p))>1) p.reviewFlags.push('similar_source_title_distinct_id');
      p.reviewFlags.sort();
    }
    const fingerprint=await crypto.subtle.digest('SHA-256',bytes);
    const sourceSha256=Array.from(new Uint8Array(fingerprint),b=>b.toString(16).padStart(2,'0')).join('');
    const payload={schemaVersion:1,sourceSha256,categories:[...groups.values()],products:[...products.values()]};
    if (new TextEncoder().encode(JSON.stringify(payload)).length>2*1024*1024-128) fail('FILE_TOO_LARGE');
    return payload;
  }
  window.MedarPromXlsx=Object.freeze({parse});
})();
