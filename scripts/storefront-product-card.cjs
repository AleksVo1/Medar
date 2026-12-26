'use strict';
// Emitted into the existing storefront scope. Network projections already contain escaped display text.
module.exports = function productCardHtml(p) {
  if (!p?.variants?.length) return '';
  const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;'})[c]);
  const shared = published.has(p.id), text = value => shared ? String(value || '') : esc(value);
  const vi = Number.isInteger(ui.selVar[p.id]) && p.variants[ui.selVar[p.id]] ? ui.selVar[p.id] : 0;
  const v = p.variants[vi], publishedStock = shared ? published.meta(p) : null;
  const available = canRequest(p,vi,1);
  const count = shared ? publishedStock?.availableUnits : getStock(p,vi);
  const stock = shared ? published.availabilityLabel(p) : !available ? 'Немає в наявності' : Number.isFinite(count) ? `В наявності (${count} шт.)` : 'В наявності';
  const cartQty = store.cart.find(c => c.type==='prod' && c.prodId===p.id && c.vIdx===vi)?.qty || 0;
  const liked = window.MedarMiniCard?.likes(p.id) === true;
  const baseHref = '/product/'+encodeURIComponent(p.id).replace(/'/g,'%27');
  const href = typeof routeHref === 'function' ? routeHref(baseHref) : '#'+baseHref;
  const selectedHref = vi ? href+'?variant='+vi : href;
  const id = esc(p.id), name=text(p.name), money = n => Number(n).toLocaleString('uk-UA',{minimumFractionDigits:0,maximumFractionDigits:2})+' ₴';
  const rawImg = shared ? (p.gallery?.[0] || '') : (p.img||'');
  const img = (typeof assetUrl === 'function' && rawImg.startsWith('./')) ? assetUrl(rawImg) : rawImg;
  const image = img && !/(?:^|\/)logo_medar\.(?:png|webp)(?:[?#]|$)/i.test(img) && /^(?:https?:\/\/|\.?\.?\/|assets\/)/i.test(img);
  const media = `<span aria-hidden="true" class="mc-placeholder"><svg viewBox="0 0 100 86" fill="none" focusable="false"><g stroke="currentColor" stroke-width="2.2" stroke-linejoin="round"><path d="m35 12 15-9 15 9v18l-15 9-15-9zM19 39l15-9 15 9v18l-15 9-15-9zm32 0 15-9 15 9v18l-15 9-15-9z"/></g></svg>Фото оновлюється</span>`+
    (image ? `<img loading="lazy" decoding="async" referrerpolicy="no-referrer" src="${esc(img)}" alt="${name}" class="prod-photo" onerror="this.hidden=true" />` : '');
  const extPct = Number(window.medarDiscounts?.[p.id]);
  const pctRaw = Number.isFinite(extPct) && extPct > 0 ? extPct : Number(p.discountPercent);
  const pctField = Number.isFinite(pctRaw) ? Math.max(0, Math.min(99, Math.round(pctRaw))) : 0;
  const discount = pctField > 0 || (Number.isFinite(v.old) && Number.isFinite(v.price) && v.old > v.price && v.price>0);
  const promo = pctField > 0 ? pctField : (discount ? Math.floor(100*(v.old-v.price)/v.old) : 0);
  const displayOld = pctField > 0 ? (Number.isFinite(v.old) && v.old > v.price ? v.old : v.price) : v.old;
  const displayPrice = pctField > 0 && !(Number.isFinite(v.old) && v.old > v.price) ? Math.max(0, Math.round(v.price * (100 - pctField)) / 100) : v.price;
  const badge = promo > 0 ? `Акція ${promo}%` : (p.badge ? text(p.badge) : '');
  const rating = Number(p.rating), reviews=Number(p.reviewsCount);
  const hasRating=rating>0 && rating<=5 && Number.isSafeInteger(reviews) && reviews>0;
  const excerpt = shared ? esc((publishedStock?.description || '').replace(/\s+/g,' ').slice(0,180)) : esc((p.sub || '').slice(0,180));
  const hasVariants = p.variants.length>1, meaningfulUnit = !/^шт\.?$/iu.test(v.label || '') && v.label;
  const source = "this.closest('[data-mini-id]').dataset.miniId";
  const btn = (action,handler,body,classes,label,extra='') => `<button type="button" data-mini-action="${action}" onclick="${handler}" class="${classes}"${label?' aria-label="'+label+'"':''} ${extra}>${body}</button>`;
  const open = `if(MedarMiniCard.follow(event,${source},${vi},this))return false;ui.prodDetailImgIdx=0;ui.prodQty=1;`;
  const fav = btn('favorite',`MedarMiniCard.favorite(${source},this)`,'<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M20.9 4.8a5.4 5.4 0 0 0-7.6 0L12 6.1l-1.3-1.3a5.4 5.4 0 1 0-7.6 7.6L12 21.1l8.9-8.7a5.4 5.4 0 0 0 0-7.6Z"/></svg>','mc-favorite','Обране',`aria-pressed="${liked}"`);
  const quick = btn('quick',`MedarMiniCard.quick(${source},${vi},this)`,'Швидкий перегляд','mc-quick',null,'aria-haspopup="dialog"');
  const variants = hasVariants ? `<div class="medar-product-card__variants">${p.variants.map((vr,i)=>btn('variant',`MedarMiniCard.variant(${source},${i},this)`,text(vr.label),'mc-chip',null,`data-mini-variant="${i}" aria-pressed="${vi===i}" ${canRequest(p,i,1)?'':'data-out'}`)).join('')}</div>` : meaningfulUnit ? `<div class="medar-product-card__variants"><span class="mc-chip mc-unit">${text(v.label)}</span></div>` : '';
  const action = (type,delta,label,content,style,disabled) => btn(type,`MedarMiniCard.cart(${source},${vi},${delta},this)`,content,style,label,disabled?'disabled':'');
  const add=cartQty>0 ? `<div class="mc-stepper">${action('dec',-1,'Зменшити кількість','−','mc-step',false)}<span aria-live="polite">${cartQty} у кошику</span>${action('inc',1,'Збільшити кількість','+','mc-step',!canRequest(p,vi,cartQty+1))}</div>` : action('add',1,'Додати','<span aria-hidden="true">+</span> Додати','medar-mini-add mc-buy',!available);
  return `<article class="bento-product medar-product-card" data-mini-id="${id}" data-mini-variant="${vi}" ${shared?'data-prom-card':''}>
    <div class="mc-media"><a href="${selectedHref}" onclick="${open}" aria-haspopup="dialog" aria-label="${name}" class="medar-product-card__photo">${media}</a>${badge?`<span class="mc-badge">${badge}</span>`:''}${fav}${quick}</div>
    <div class="medar-product-card__body"><div class="mc-meta"><span class="medar-product-card__category">${text(p.catName)}</span>${hasRating?`<span class="mc-rating"><span aria-hidden="true">★</span> ${rating.toLocaleString('uk-UA')} (${reviews})</span>`:''}</div>
    <a href="${selectedHref}" onclick="${open}" aria-haspopup="dialog" class="medar-product-card__name">${name}</a>
    ${excerpt?`<p class="mc-excerpt">${excerpt}</p>`:''}${variants}
    <div class="medar-product-card__footer"><div class="mc-pricing"><div class="mc-prices"><strong>${money(displayPrice)}</strong>${discount?`<s>${money(displayOld)}</s>`:''}</div>${promo>0?`<span class="mc-discount">−${promo}%</span>`:''}</div>
    <span class="medar-product-card__stock" data-stock="${!available?'none':count!=null && count<5?'low':'yes'}">${esc(stock)}</span>${add}</div></div></article>`;
};
