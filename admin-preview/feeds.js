// Manual exports from the same local inventory as the admin product editor.
// No upload, automatic synchronization or external account access.
(function(root) {
  'use strict';
  const escape = value => String(value ?? '').replace(/[^\t\n\r\x20-\uD7FF\uE000-\uFFFD\u{10000}-\u{10FFFF}]/gu, '')
    .replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;').replace(/'/g,'&apos;');
  const tag = (key,value) => '<'+key+'>'+escape(value)+'</'+key+'>';
  const header = '<?xml version="1.0" encoding="UTF-8"?>\n';
  function picture(value, origin) {
    if (!value) return '';
    try {
      const url = new URL(value,origin);
      return url.protocol === 'https:' && !url.username && !url.password &&
        url.href.length <= 2000 ? url.href : '';
    } catch { return ''; }
  }
  function timestamp(date) {
    const fmt = new Intl.DateTimeFormat('sv-SE',{timeZone:'Europe/Kyiv',year:'numeric',month:'2-digit',
      day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'});
    return fmt.format(date);
  }
  function create({channel, products, stock, origin, categories, now = new Date()}) {
    const google = channel === 'google';
    const ids = new Set(), used = new Map(), entries = [];
    let skipped = 0;
    for (const product of products) {
      if (!product.ch?.[channel] || (google && (product.cat === 'apitherapy' || !product.ch.site))) continue;
      const sku = String(product.sku || '').trim();
      const image = picture(product.img,origin);
      const category = categories.findIndex(c => c.id === product.cat) + 1;
      const description = String(product.desc || product.sub || '').trim();
      product.variants.forEach((v,i) => {
        const quantity = stock(product,i);
        if (google && quantity === 0) return;
        const id = sku + '-' + String(v.volKey || v.label || i).trim();
        if (!sku || !product.id || !product.name || !description || !image || !category ||
            ids.has(id) || id.length > 50 || !Number.isInteger(quantity) || quantity < 0 ||
            !Number.isFinite(v.price) || v.price <= 0) {skipped++; return;}
        ids.add(id);
        used.set(category,categories[category-1].label);
        const link = origin + '#/product/' + encodeURIComponent(product.id) + '?variant=' + i;
        const title = [product.name,v.label].filter(Boolean).join(', ');
        const price = v.price.toFixed(2);
        if (google) {
          entries.push('    <item>\n      ' + [
            tag('g:id',id), tag('title',title), tag('description',description), tag('link',link),
            tag('g:image_link',image), tag('g:availability','in_stock'), tag('g:price',price+' UAH'),
            tag('g:condition','new'), tag('g:size',v.label), tag('g:item_group_id',sku)
          ].join('\n      ') + '\n    </item>');
        } else {
          entries.push('    <offer id="'+escape(id)+'" available="'+(quantity > 0)+'" selling_type="r">\n      ' + [
            tag('url',link), tag('price',price), tag('currencyId','UAH'), tag('categoryId',category),
            tag('picture',image), tag('name',title), tag('name_ua',title), tag('vendorCode',sku),
            tag('description',description), tag('description_ua',description), tag('quantity_in_stock',quantity)
          ].join('\n      ') + '\n    </offer>');
        }
      });
    }
    const xml = google ? [
      '<rss version="2.0" xmlns:g="http://base.google.com/ns/1.0">','  <channel>',
      '    '+tag('title','Медар'), '    '+tag('link',origin), '    '+tag('description','Медар'),
      ...entries,'  </channel>','</rss>'
    ] : [
      '<yml_catalog date="'+timestamp(now)+'">','  <shop>','    '+tag('name','Медар'),'    '+tag('url',origin),
      '    <currencies><currency id="UAH" rate="1"/></currencies>','    <categories>',
      ...Array.from(used,([id,name]) => '      <category id="'+id+'">'+escape(name)+'</category>'),
      '    </categories>','    <offers>',...entries,'    </offers>','  </shop>','</yml_catalog>'
    ];
    return {text:header + xml.join('\n'), count:entries.length, skipped};
  }
  if (typeof module === 'object') module.exports = {create};
  else root.MedarFeeds = {create};
})(globalThis);
