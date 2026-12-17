'use strict';
// This function is emitted into the built storefront, where its original scope supplies product and cart state.
module.exports = function productCardHtml(p) {
  const selected = ui.selVar[p.id];
  const vi = p.variants[selected] ? selected : 0;
  const v = p.variants[vi];
  const unit = p.variants.length === 1 && !/^шт\.?$/iu.test(v.label) ? v.label : '';
  const qty = getStock(p, vi);
  const publicStock=published.meta(p)?.inStock;
  const pill = published.has(p.id) ? (publicStock ? published.availabilityLabel(p) : 'Немає') : qty === 0 ? 'Немає' : qty < 5 ? `Лише ${qty} шт.` : p.badge;

  return `
  <article class="bento-product medar-product-card rounded-[28px]" ${published.has(p.id) ? 'data-prom-card' : ''}>
      <div class="medar-product-card__meta">
        <span class="medar-product-card__category text-[11px] font-semibold">${p.catName}</span>
        ${pill ? `<span class="medar-product-card__stock text-[11px] font-bold px-2.5 py-0.5 rounded-full ${publicStock ? 'bg-[#ECFDF5] text-[#047857]' : qty < 5 ? 'bg-[#FEE2E2] text-[#B91C1C]' : 'bg-white text-[#111113] shadow-sm'}">${pill}</span>` : ''}
      </div>

      <a href="#/product/${p.id}" onclick="ui.prodDetailImgIdx=0;ui.prodQty=1;" class="medar-product-card__photo">
        <img loading="lazy" decoding="async" referrerpolicy="no-referrer" src="${p.img}" alt="${p.name}" class="prod-photo ${p.blend ? 'blend-multiply' : ''}" />
      </a>

      <div class="medar-product-card__body">
        <a href="#/product/${p.id}" onclick="ui.prodDetailImgIdx=0;ui.prodQty=1;" class="medar-product-card__name block text-[15px] font-bold text-[#111113] tracking-tight hover:text-[#B45309] transition">${p.name}</a>
        ${p.sub ? `<p class="text-xs text-[#6E6E73]">${p.sub}</p>` : ''}
      </div>

      ${p.variants.length > 1 ? `<div class="medar-product-card__variants p-1 rounded-full bg-black/[0.045]">
        ${p.variants.map((vr, i) => `
          <button type="button" aria-pressed="${i === vi}" onclick="selectCardVariant('${p.id}', ${i})" class="px-2.5 py-1 rounded-full text-[11px] font-semibold transition cursor-pointer ${i === vi ? 'seg-active' : 'text-[#6E6E73]'}">${vr.label}</button>
        `).join('')}
      </div>` : ''}

    <div class="medar-product-card__footer border-t border-black/[0.06]">
      <div>
        ${v.old ? `<span class="text-xs line-through text-[#8E8E93] mr-1.5 tabular">${v.old} ₴</span>` : ''}
        <span class="text-lg font-extrabold text-[#111113] tabular">${v.price} ₴</span>${unit ? `<span class="text-[11px] text-[#6E6E73]"> / ${unit}</span>` : ''}
      </div>
      <button ${!canRequest(p,vi,1) ? 'disabled' : ''} onclick="addProductToCart('${p.id}', ${vi})"
        class="btn-ink w-10 h-10 rounded-full flex items-center justify-center text-lg font-medium cursor-pointer" title="Додати у кошик">+</button>
    </div>
  </article>`;
};
