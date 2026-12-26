'use strict';
// Emitted into the storefront scope. Use the existing cart, stock and router;
// the only new saved state is the selected IDs in local favorites.
module.exports = function installMedarMiniCard() {
  const key = 'medar_mini_favorites_v1', favoritesLimit = 512;
  const validId = id => typeof id === 'string' && id.length > 0 && id.length <= 160;
  function readFavorites(raw) {
    try {
      const list = JSON.parse(raw);
      return new Set(Array.isArray(list) ? list.filter(validId).slice(-favoritesLimit) : []);
    } catch { return new Set(); }
  }
  let favorites = new Set();
  try { favorites = readFavorites(localStorage.getItem(key)); } catch { /* memory only */ }
  const likes = id => favorites.has(id);
  const product = id => {
    if (!validId(id)) return null;
    const p = getP(id);
    return p?.ch?.site && Array.isArray(p.variants) && p.variants.length ? p : null;
  };
  const cards = id => [...document.querySelectorAll('[data-mini-id]')].filter(el => el.dataset.miniId === id);
  const originCard = (id,el) => {
    const card = el?.closest?.('[data-mini-id]');
    return card?.dataset.miniId === id ? card : null;
  };
  const href = (id,vi) => {
    const r = '/product/'+encodeURIComponent(id).replace(/'/g,'%27')+(vi ? '?variant='+vi : '');
    return typeof routeHref === 'function' ? routeHref(r) : '#'+r;
  };
  const button = (card,action) => card?.querySelector('[data-mini-action="'+action+'"]:not(:disabled)');
  function refreshStockCard(p,el) {
    const focused = document.activeElement, trigger = originCard(p.id,el), railOffsets = new Map();
    let focusNext = null;
    const markup = productCardHtml(p);
    for (const prior of cards(p.id)) {
      const rail = prior.closest('#home-bestsellers-grid,#related-products-grid');
      if (rail && !railOffsets.has(rail)) railOffsets.set(rail, rail.scrollLeft);
      const tpl = document.createElement('template');
      tpl.innerHTML = markup.trim();
      const next = tpl.content.firstElementChild;
      if (!next) continue;
      if (prior.dataset.productId) {
        next.dataset.productId = prior.dataset.productId;
        next._medarCard = markup;
      }
      if (prior.contains(focused) || prior === trigger && focused === el) {
        const action = focused?.dataset?.miniAction ?? el?.dataset?.miniAction;
        if (action === 'variant') {
          focusNext = [...next.querySelectorAll('[data-mini-action="variant"]')].find(b => b.dataset.miniVariant === focused.dataset.miniVariant);
        } else {
          focusNext = action ? button(next,action) : null;
        }
        focusNext ||= button(next, 'inc') || button(next, 'dec') || button(next, 'add') ||
          next.querySelector('.medar-product-card__name');
      }
      prior.replaceWith(next);
    }
    for (const [rail, left] of railOffsets) if (rail.scrollLeft !== left) rail.scrollLeft = left;
    focusNext?.focus({preventScroll:true});
  }
  function cart(id,vi,delta,el) {
    const p = product(id);
    if (!p || !Number.isInteger(vi) || !p.variants[vi] || (delta !== 1 && delta !== -1)) return false;
    const index = store.cart.findIndex(it => it.type==='prod' && it.prodId===id && it.vIdx===vi);
    const line = store.cart[index];
    if (delta === -1) {
      if (!line || !Number.isInteger(line.qty) || line.qty < 1) return false;
      if (line.qty === 1) store.cart.splice(index,1);
      else line.qty -= 1;
      persist();
    } else if (!addProductToCart(id,vi,1)) {
      refreshStockCard(p,el);
      return false;
    }
    refreshStockCard(p,el);
    return true;
  }
  function variant(id,vi,el) {
    const p = product(id);
    if (!p || !Number.isInteger(vi) || !p.variants[vi]) return false;
    ui.selVar[p.id] = vi;
    refreshStockCard(p,el);
    return true;
  }
  function refreshFavoriteControls(id) {
    const list = id ? cards(id) : document.querySelectorAll('[data-mini-id]');
    for (const card of list) {
      const active = String(likes(card.dataset.miniId));
      for (const b of card.querySelectorAll('[data-mini-action="favorite"]')) b.setAttribute('aria-pressed',active);
      // Prevent a later home refresh from reloading this image solely because
      // the favorite button changed in place.
      if (card.dataset.productId) {
        const p = product(card.dataset.miniId);
        if (p) card._medarCard = productCardHtml(p);
      }
    }
  }
  function favorite(id) {
    if (!product(id)) return false;
    if (likes(id)) favorites.delete(id);
    else {
      favorites.add(id);
      if (favorites.size > favoritesLimit) {
        const removed = favorites.values().next().value;
        favorites.delete(removed);
        refreshFavoriteControls(removed);
      }
    }
    try { localStorage.setItem(key,JSON.stringify([...favorites])); } catch { /* keep in this tab */ }
    refreshFavoriteControls(id);
    return likes(id);
  }
  window.addEventListener('storage', e => {
    if (e.key !== key && e.key !== null) return;
    favorites = readFavorites(e.newValue);
    refreshFavoriteControls();
  });

  let dialog, opener, sourceParent, sourceIndex, currentId, currentVariant, restore = true, observer;
  let kicker, meta, desc, variantsLabel, variantsBox, photo, price, oldPrice, unit, stock, detail, close, quickAdd, quickStepper, quickDec, quickQty, quickInc, lastProduct, lastStock, restockHost;
  const knownEntities = {'&amp;':'&','&lt;':'<','&gt;':'>','&quot;':'"','&#39;':"'"};
  const decode = value => String(value ?? '').replace(/&amp;|&lt;|&gt;|&quot;|&#39;/g, match => knownEntities[match]);
  const currency = value => Number(value).toLocaleString('uk-UA',{maximumFractionDigits:2})+' ₴';
  function quickViewLink(id,vi) {
    const r = '/product/'+encodeURIComponent(id).replace(/'/g,'%27')+(vi ? '?variant='+vi : '');
    if (typeof navigateToRoute === 'function') { navigateToRoute(r); return; }
    const next = href(id,vi);
    if (location.hash !== next) location.hash = next;
    else renderRoute();
  }
  function restoreQuickFocus() {
    if (!restore) return;
    if (opener?.isConnected) { opener.focus({preventScroll:true}); return; }
    const peers = [...(sourceParent?.querySelectorAll?.('[data-mini-id]') ?? [])].filter(el => el.dataset.miniId === currentId);
    const replacement = peers[sourceIndex] || peers[0] || cards(currentId)[0];
    const alternate = opener?.classList.contains('medar-product-card__name') ? '.medar-product-card__name' :
      opener?.classList.contains('medar-product-card__photo') ? '.medar-product-card__photo' : null;
    const fallback = (alternate && replacement?.querySelector(alternate)) || button(replacement,'quick') || (sourceParent?.isConnected && sourceParent.hasAttribute('tabindex') ? sourceParent : null);
    fallback?.focus({preventScroll:true});
  }
  function makeDialog() {
    dialog = document.createElement('dialog');
    dialog.className = 'medar-mini-dialog';
    dialog.setAttribute('aria-labelledby','medar-mini-dialog-title');
    const make = (tag,parent,cls) => {
      const part = document.createElement(tag);
      if (cls) part.className = cls;
      parent.appendChild(part);
      return part;
    };
    const surface = make('div',dialog,'medar-mini-dialog__surface');
    const body = make('div',surface,'medar-mini-dialog__body');
    photo = make('img',body,'medar-mini-dialog__photo');
    photo.referrerPolicy = 'no-referrer';
    photo.decoding = 'async';
    photo.addEventListener('error',()=>{ photo.hidden = true; });
    const content = make('div',body,'medar-mini-dialog__content');
    const head = make('div',content,'medar-mini-dialog__head');
    kicker = make('span',head,'medar-mini-dialog__kicker');
    close = make('button',head,'medar-mini-dialog__close');
    close.type = 'button';
    close.textContent = '×';
    close.setAttribute('aria-label','Закрити');
    close.setAttribute('autofocus','');
    close.addEventListener('click',()=>dialog.close());
    const title = make('h2',content,'medar-mini-dialog__title');
    title.id = 'medar-mini-dialog-title';
    detail = make('a',title,'medar-mini-dialog__link');
    meta = make('p',content,'medar-mini-dialog__meta');
    desc = make('p',content,'medar-mini-dialog__desc');
    variantsLabel = make('span',content,'medar-mini-dialog__label');
    variantsLabel.textContent = 'Оберіть фасування';
    variantsBox = make('div',content,'medar-mini-dialog__variants');
    const tiles = make('div',content,'medar-mini-dialog__tiles');
    tiles.innerHTML = '<div><b>Нова Пошта · Укрпошта</b><span>Відправка щодня</span></div><div><b>Самовивіз · Одеса</b><span>Крамничка на просп. Великого</span></div>';
    const foot = make('div',content,'medar-mini-dialog__foot');
    const priceBox = make('div',foot,'medar-mini-dialog__pricebox');
    const priceRow = make('p',priceBox,'medar-mini-dialog__price-row');
    price = make('strong',priceRow,'medar-mini-dialog__price');
    oldPrice = make('s',priceRow,'medar-mini-dialog__old');
    unit = make('p',priceBox,'medar-mini-dialog__unit');
    stock = make('p',priceBox,'medar-mini-dialog__stock');
    const actions = make('div',foot,'medar-mini-dialog__actions');
    quickAdd = make('button',actions,'medar-mini-dialog__buy');
    quickStepper = make('div',actions,'medar-mini-dialog__stepper');
    quickDec = make('button',quickStepper,'medar-mini-dialog__step');
    quickDec.type = 'button';quickDec.textContent = '−';quickDec.setAttribute('aria-label','Зменшити кількість');
    quickQty = make('span',quickStepper,'medar-mini-dialog__qty');
    quickQty.setAttribute('aria-live','polite');
    quickInc = make('button',quickStepper,'medar-mini-dialog__step');
    quickInc.type = 'button';quickInc.textContent = '+';quickInc.setAttribute('aria-label','Збільшити кількість');
    restockHost = make('div',content,'medar-mini-dialog__restock medar-restock-slot');
    restockHost.hidden = true;
    variantsBox.addEventListener('click',e => {
      const b = e.target.closest('[data-qv]');
      if (!b || !currentId) return;
      currentVariant = Number(b.dataset.qv);
      lastProduct = null;
      const latest = product(currentId);
      if (latest) updateQuick(latest,currentVariant);
    });
    function adjust(delta, trigger) {
      if (!currentId || !cart(currentId, currentVariant, delta, opener)) return;
      const latest = product(currentId);
      if (!latest) return;
      lastProduct = null;updateQuick(latest,currentVariant);
      const next = !quickAdd.hidden && !quickAdd.disabled ? quickAdd :
        trigger === quickDec || quickInc.disabled ? quickDec : quickInc;
      if (!next.hidden && !next.disabled) next.focus({preventScroll:true});
    }
    quickAdd.type = 'button';
    quickAdd.addEventListener('click',()=>adjust(1,quickAdd));
    quickInc.addEventListener('click',()=>adjust(1,quickInc));
    quickDec.addEventListener('click',()=>adjust(-1,quickDec));
    detail.addEventListener('click',e => {
      if (e.button !== 0 || e.metaKey || e.ctrlKey || e.altKey || e.shiftKey) return;
      e.preventDefault();
      restore = false;
      const p = product(currentId), v = currentVariant;
      const id = currentId;
      dialog.close();
      if (p?.variants[v]) {
        ui.prodDetailImgIdx = 0;
        ui.prodQty = 1;
        quickViewLink(id,v);
      }
    });
    dialog.addEventListener('keydown', e => {
      if (e.key !== 'Tab') return;
      const active = document.activeElement;
      const tabbable = [...dialog.querySelectorAll('button:not(:disabled), a[href], input:not(:disabled), select:not(:disabled), textarea:not(:disabled)')]
        .filter(node=>node.tabIndex>=0&&node.getClientRects().length>0&&!node.closest('[hidden]'));
      const first=tabbable[0];
      const last=tabbable.at(-1);
      if (e.shiftKey && active === first && last) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && active === last && first) { e.preventDefault(); first.focus(); }
    });
    let backdrop = false;
    dialog.addEventListener('pointerdown',e => { backdrop = e.target === dialog; });
    dialog.addEventListener('click',e => {
      if (backdrop && e.target === dialog) dialog.close();
      backdrop = false;
    });
    dialog.addEventListener('close',()=> {
      if (dialog.open) return; // An older queued close must not invalidate a reopened view.
      window.MedarRestockUi?.closeQuick();
      observer?.disconnect();
      restoreQuickFocus();
      opener = sourceParent = currentId = lastProduct = null;
      lastStock = undefined;
      photo.removeAttribute('src');
    });
    document.body.appendChild(dialog);
  }
  function updateQuick(p,vi) {
    const variant = p.variants[vi], shared = published.has(p.id);
    const label = shared ? published.availabilityLabel(p) : !canRequest(p,vi,1) ? 'Немає в наявності' : 'В наявності';
    if (dialog?.open) window.MedarRestockUi?.quick(restockHost,restockSkuFor(p,vi));
    if (p === lastProduct && label === lastStock) return;
    lastProduct = p;
    lastStock = label;
    const metadata = shared ? published.meta(p) : null;
    const name = shared ? (metadata?.name || decode(p.name)) : p.name;
    detail.textContent = name;
    kicker.textContent = decode(String(p.catName || 'Медар'));
    const rt = Number(p.rating), rv = Number(p.reviewsCount);
    meta.innerHTML = '';
    if (rt > 0 && rv > 0) { const r = document.createElement('b'); r.textContent = '★ ' + rt.toLocaleString('uk-UA') + ' '; meta.appendChild(r); meta.append(rv + ' відгуків · '); }
    const dsc = shared ? (metadata?.description || '') : (p.sub || '');
    desc.textContent = String(dsc).replace(/\s+/g,' ').slice(0,260);
    desc.hidden = !desc.textContent;
    variantsLabel.hidden = variantsBox.hidden = p.variants.length < 2;
    const focusVariant = variantsBox.contains(document.activeElement)?document.activeElement.dataset.qv:null;
    variantsBox.innerHTML = '';
    const extPct = Number(window.medarDiscounts?.[p.id]);
    const pctRaw = Number.isFinite(extPct) && extPct > 0 ? extPct : Number(p.discountPercent);
    const pctField = Number.isFinite(pctRaw) ? Math.max(0, Math.min(99, Math.round(pctRaw))) : 0;
    const calcPrice = vr => (pctField > 0 && !(Number.isFinite(vr.old) && vr.old > vr.price))
      ? Math.max(0, Math.round(vr.price * (100 - pctField)) / 100)
      : vr.price;
    const calcOld = vr => pctField > 0
      ? (Number.isFinite(vr.old) && vr.old > vr.price ? vr.old : vr.price)
      : (Number.isFinite(vr.old) && vr.old > vr.price ? vr.old : 0);
    p.variants.forEach((vr,i) => { const b = document.createElement('button'); b.type = 'button'; b.dataset.qv = i; b.setAttribute('aria-pressed', String(i === vi)); b.textContent = decode(String(vr.label || '')) + ' · ' + currency(calcPrice(vr)); variantsBox.appendChild(b); });
    if (focusVariant != null && !variantsBox.hidden) {
      [...variantsBox.children].find(b=>b.dataset.qv===focusVariant)?.focus({preventScroll:true});
    }
    const effPrice = calcPrice(variant), effOld = calcOld(variant);
    oldPrice.hidden = !(effOld > effPrice);
    oldPrice.textContent = oldPrice.hidden ? '' : currency(effOld);
    price.textContent = currency(effPrice);
    unit.textContent = /^шт\.?$/iu.test(variant.label || '') ? '' : decode(variant.label || '');
    unit.hidden = !unit.textContent;
    stock.textContent = label;
    detail.href = href(p.id,vi);
    const available = canRequest(p, vi, 1);
    const inCart = store.cart.find(it => it.type === 'prod' && it.prodId === p.id && it.vIdx === vi)?.qty || 0;
    quickAdd.hidden = inCart > 0;
    quickAdd.disabled = !available;
    quickAdd.textContent = !available ? 'Немає в наявності' : 'Додати';
    quickStepper.hidden = !inCart;
    quickQty.textContent = inCart ? `${inCart} у кошику` : '';
    quickInc.disabled = !canRequest(p,vi,inCart + 1);
    const src = shared ? p.gallery?.[0] : p.img;
    if (src && (/^(?:https?:\/\/|\.\.?\/|assets\/)/i.test(src) || (shared && window.MedarPublished?.isOwnedPhoto?.(src,p.id))) && !/(?:^|\/)logo_medar\.(?:png|webp)(?:[?#]|$)/i.test(src)) {
      photo.alt = name;
      photo.hidden = false;
      photo.src = src;
    } else {
      photo.hidden = true;
      photo.removeAttribute('src');
    }
  }
  function quick(id,vi,el) {
    const p = product(id);
    if (!p || !Number.isInteger(vi) || !p.variants[vi]) return false;
    if (!dialog) makeDialog();
    if (typeof dialog.showModal !== 'function') { quickViewLink(id,vi); return true; }
    if (dialog.open) return false;
    observer?.disconnect();
    window.MedarRestockUi?.closeQuick();
    lastProduct = null;
    opener = el;
    const from = originCard(id,el);
    sourceParent = from?.parentElement;
    sourceIndex = from ? [...sourceParent.children].filter(c => c.dataset.miniId === id).indexOf(from) : 0;
    currentId = id;
    currentVariant = vi;
    restore = true;
    updateQuick(p,vi);
    try { dialog.showModal(); } catch { quickViewLink(id,vi); return true; }
    window.MedarRestockUi?.quick(restockHost,restockSkuFor(p,vi));
    close.focus({preventScroll:true});
    const main = document.getElementById('app-main');
    if (main && typeof MutationObserver === 'function') {
      observer = new MutationObserver(()=> {
        if (!dialog.open) return;
        const latest = product(currentId);
        if (!latest?.variants[currentVariant]) { dialog.close(); return; }
        updateQuick(latest,currentVariant);
      });
      observer.observe(main,{childList:true,subtree:true});
    }
    return true;
  }
  const closeOnRouteChange = () => {
    if (!dialog?.open) return;
    restore = false;
    dialog.close();
  };
  window.addEventListener('hashchange', closeOnRouteChange);
  window.addEventListener('popstate', closeOnRouteChange);
  window.addEventListener('medar:routechange', closeOnRouteChange);
  function follow(e,id,vi,el) {
    // Let product card photo/name links navigate directly to the product page.
    // Quick View remains available via the dedicated button.
    return false;
  }
  window.MedarMiniCard = Object.freeze({cart,favorite,likes,quick,variant,follow});
};
