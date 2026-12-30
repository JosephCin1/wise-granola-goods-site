// =====================================================================
// app.js — the shop, the bag (cart drawer), Wise Members helper and
// the checkout (market + calendar + payment).
// =====================================================================

import * as S from './schedule.js';
import { analyzeCart, tierContentsText } from './club.js';
import { createPaymentForm } from './payments.js';
import { shippingFee, toFreeShipping, shipDay, SHIP_ID, US_STATES, addressText, weeksFor, arrivalText, arrivalRange } from './shipping.js';
import { prepayBoxes, renewalStartDate, consentParts, consentPlain, textFingerprint } from './terms.js';
import { initNewsletterPrompt, joinNewsletter, alreadyJoined } from './newsletter.js';

// ---------- tiny helpers ----------
const $ = (sel, root = document) => root.querySelector(sel);
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const money = (cents) => '$' + (cents % 100 === 0 ? (cents / 100).toFixed(0) : (cents / 100).toFixed(2));
const DAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

const store = {
  get(key, fallback) { try { const v = localStorage.getItem(key); return v ? JSON.parse(v) : fallback; } catch { return fallback; } },
  set(key, value) { try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* private mode */ } }
};

// ---------- state ----------
let CFG = null;
const state = {
  cart: [],                 // [{ itemId, sizeId, qty }]
  subscribe: false,         // bag checked out as a Wise Member box?
  frequency: 'biweekly',
  clubView: 'biweekly',
  marketId: null,
  date: null,
  calMonth: null            // month shown in the checkout calendar (year * 12 + month index)
};
let paymentForm = null;
let paymentKey = '';
let submitting = false;
let nlPrompt = null;      // newsletter card (newsletter.js)

function save() {
  store.set('wgg.cart', state.cart);
  store.set('wgg.sub', { subscribe: state.subscribe, frequency: state.frequency });
}

// ---------- catalog helpers ----------
const item = (id) => CFG.items.find((i) => i.id === id);
const priceOf = (itemId, sizeId) => {
  const it = item(itemId);
  return (it.prices && it.prices[sizeId]) ?? CFG.sizes[sizeId].price;
};
const granolaFlavors = () => CFG.items.filter((i) => i.boxEligible !== false);
const market = (id) => CFG.markets.find((m) => m.id === id);
const shipOn = () => Boolean(CFG.features.shipping && CFG.shipping);
const isShip = () => state.marketId === SHIP_ID && shipOn();
// The calendar "place": a market, or shipping (ships on its weekday).
const place = () => (isShip() ? shipDay(CFG.shipping) : state.marketId && market(state.marketId)) || null;
const closures = () => CFG.closures || [];
const shortDate = (d) => S.formatDate(d, { weekday: 'short', month: 'short', day: 'numeric' });
// Upcoming closed days for one market, e.g. [{ date, reason }]
const closedDaysFor = (m) => closures().filter((c) => (c.market === 'all' || c.market === m.id) && S.weekdayOf(c.date) === m.weekday);
const marketWindow = (m) => `${S.formatHour(m.startHour)}–${S.formatHour(m.endHour)}`;
const addressHtml = (m) => m.address.startsWith('[')
  ? `<span class="placeholder">${esc(m.address)}</span>`
  : esc(m.address);

// Wise Members discount: each box has its own percent off (config/products.js).
const pctOff = (t) => `${t.percent}% off`;
// "Member discount (15% × $24.00)"
const clubDiscountLabel = (t) => `Member discount (${t.percent}% × ${money(t.regular)})`;
// Members-only flavors cost a little more per bag in a Wise Member box (clubExtra in config/products.js).
const extraOf = (it) => (it && it.clubExtra) || 0;
const flavorExtra = () => state.cart.reduce((sum, l) => sum + extraOf(item(l.itemId)) * l.qty, 0);
// "+$1 a bag" (from the Members-only flavors' extra), or '' if there's none.
function extraNote() {
  const each = [...new Set(CFG.items.map(extraOf).filter(Boolean))];
  return each.length === 1 ? `+${money(each[0])} a bag` : each.length ? 'a little extra a bag' : '';
}
// "Pumpkin Spice & Acai (+$1 a bag)"
function extraLabel() {
  const names = [...new Set(state.cart.filter((l) => extraOf(item(l.itemId))).map((l) => item(l.itemId).short))];
  const each = [...new Set(state.cart.map((l) => extraOf(item(l.itemId))).filter(Boolean))];
  return `${names.join(' & ')}${each.length === 1 ? ` (+${money(each[0])} a bag)` : ''}`;
}

// Stock photos (public/img) used until you add your own in Square (README, "Product photos").
const STOCK = {
  'original:bag6': '/img/spoon-almonds.jpg',
  'original:bag8': '/img/bowl-yogurt.jpg',
  'original:bag12': '/img/bowl-blueberry.jpg',
  'original:bag15': '/img/hero-jar.jpg',
  original: '/img/bowl-blueberry.jpg',
  pumpkin: '/img/about-bowl.jpg',
  acai: '/img/bowl-acai.jpg',
  golddust: '/img/granola-closeup.jpg'
};

function photo(itemId, sizeId) {
  const key = `${itemId}:${sizeId}`;
  const url = CFG.images[key] || CFG.images[itemId] || STOCK[key] || STOCK[itemId];
  if (url) return `<img src="${esc(url)}" alt="" loading="lazy">`;
  const container = CFG.sizes[sizeId]?.container;
  return container === 'bag' ? BAG_SVG : JAR_SVG;
}

const BAG_SVG = `<svg viewBox="0 0 56 64" aria-hidden="true"><path d="M10 10h36l4 50H6z" fill="#E7D3AE" stroke="#B9822A" stroke-width="2"/><path d="M10 10l4-6h28l4 6" fill="none" stroke="#B9822A" stroke-width="2"/><rect x="16" y="26" width="24" height="16" rx="2" fill="#F7F1E4" stroke="#6B5A45"/><circle cx="22" cy="52" r="2" fill="#7C8A5C"/><circle cx="34" cy="54" r="2" fill="#C9622B"/></svg>`;
const JAR_SVG = `<svg viewBox="0 0 56 64" aria-hidden="true"><path d="M12 18l1 38q0 4 4 4h22q4 0 4-4l1-38z" fill="#F3EAD9" stroke="#D9A441" stroke-width="2"/><path d="M13 34q15 6 30 0l-1 22q0 4-4 4H18q-4 0-4-4z" fill="#B9822A" opacity="0.85"/><rect x="10" y="12" width="36" height="8" rx="3" fill="#2B1B0F"/></svg>`;

// ---------- toast ----------
let toastTimer;
function toast(msg) {
  const t = $('#toast');
  t.textContent = msg;
  t.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove('show'), 2200);
}

// =====================================================================
// DEADLINE BANNER + HOW-IT-WORKS NOTE
// =====================================================================
function renderDeadline() {
  const { monday, at } = S.nextCutoff(new Date());
  const days = CFG.markets.map((m) => (m.weekday - 1 + 7) % 7);
  const first = S.addDays(monday, Math.min(...days));
  const last = S.addDays(monday, Math.max(...days));
  const until = S.formatCutoff(at.toISOString());
  const range = `${S.formatDate(first, { weekday: 'short', month: 'short', day: 'numeric' })} – ${S.formatDate(last, { weekday: 'short', month: 'short', day: 'numeric' })}`;
  const shipDate = shipOn() ? S.addDays(monday, (CFG.shipping.weekday - 1 + 7) % 7) : null;
  $('#deadlineBar').innerHTML = `Order by <strong>${esc(until)}</strong> for pickup <strong>${esc(range)}</strong>` +
    (shipDate ? ` or shipping <strong>${esc(shortDate(shipDate))}</strong>` : '');
  const closedThisWeek = CFG.markets
    .map((m) => ({ m, c: S.closureFor(m, S.addDays(monday, (m.weekday - 1 + 7) % 7), closures()) }))
    .filter((x) => x.c)
    .map((x) => `${x.m.name} is closed ${shortDate(S.addDays(monday, (x.m.weekday - 1 + 7) % 7))} (${x.c.reason}).`);
  $('#howNote').innerHTML = `<strong>This week:</strong> orders placed before ${esc(until)} are baked Wednesday${shipDate ? `, shipped ${esc(shortDate(shipDate))} morning` : ''} and ready for pickup ${esc(range)}. Orders placed after that go into the following week's bake. You can change your order until the deadline.` +
    (closedThisWeek.length ? ` <strong>Heads up:</strong> ${esc(closedThisWeek.join(' '))}` : '');
}

// =====================================================================
// MARKETS
// =====================================================================
// "We're away" notice: closed days in the next 12 weeks, grouped into ranges
// (same market + reason, no more than a week apart) — set on the Orders page.
function renderAwayNotice() {
  const until = S.addDays(S.todayInLA(), 7 * 12);
  const groups = [];
  for (const c of closures().filter((x) => x.date <= until).sort((a, b) => a.date.localeCompare(b.date))) {
    const g = groups.find((x) => x.market === c.market && x.reason === c.reason && S.addDays(x.last, 7) >= c.date);
    if (g) g.last = c.date; else groups.push({ market: c.market, reason: c.reason, first: c.date, last: c.date });
  }
  const el = $('#awayNotice');
  el.hidden = !groups.length;
  if (!groups.length) return;
  const where = (m) => (m === 'all' ? 'Closed (no pickup or shipping)' : m === SHIP_ID ? 'No shipping' : `${market(m) ? market(m).name : 'Market'} closed`);
  const dates = (g) => (g.first === g.last ? shortDate(g.first) : `${shortDate(g.first)} to ${shortDate(g.last)}`);
  el.innerHTML = `<strong>Upcoming closures</strong><ul>${groups.map((g) => `<li><b>${esc(dates(g))}</b>: ${esc(where(g.market))}. ${esc(g.reason)}</li>`).join('')}</ul>`;
}

function renderMarkets() {
  renderAwayNotice();
  $('#marketGrid').innerHTML = CFG.markets.map((m) => `
    <div class="market-card">
      <div class="market-day">${DAY_NAMES[m.weekday]}</div>
      <div class="market-name">${esc(m.name)}</div>
      <div class="market-time">${marketWindow(m)}</div>
      <div class="market-place">${addressHtml(m)}</div>
      ${closedDaysFor(m).slice(0, 3).map((c) => `<div class="market-closed">Closed ${esc(shortDate(c.date))} · ${esc(c.reason)}</div>`).join('')}
    </div>`).join('');
}

// =====================================================================
// PICKUP CLUB SECTION
// =====================================================================
function renderClub() {
  $('#club').hidden = !CFG.features.subscriptions;
  $('#clubFreq').innerHTML = CFG.frequencies.map((f) => `
    <button type="button" role="radio" aria-checked="${f.id === state.clubView}" data-freq="${f.id}">${esc(f.label)}</button>`).join('');

  const bestSave = Math.max(...CFG.tiers.map((t) => t.discount));
  const freqLabel = CFG.frequencies.find((f) => f.id === state.clubView).label.toLowerCase();
  const pcts = CFG.tiers.map((t) => t.percent);
  const lo = Math.min(...pcts);
  const hi = Math.max(...pcts);
  $('#limitedText').textContent = `Our limited-time flavors are for Wise Members. Choose them for any bag in your Wise Member box${extraNote() ? ` (${extraNote()})` : ''}.`;
  $('#clubLead').textContent =`Get the same box every 2 weeks or every month for ${lo === hi ? `${lo}%` : `${lo}–${hi}%`} off (bigger boxes save more) and unlock our limited flavors, Pumpkin Spice and Acai.`;

  $('#tierGrid').innerHTML = CFG.tiers.map((t) => {
    const best = t.discount === bestSave;
    return `
      <div class="tier-card${best ? ' best' : ''}">
        ${best ? '<span class="tier-flag">Biggest savings</span>' : ''}
        <div class="tier-name">${esc(t.name)}</div>
        <div class="tier-contents">${esc(tierContentsText(t, CFG.sizes))}</div>
        <div class="tier-price"><s class="tier-was">${money(t.regular)}</s>${money(t.price)}</div>
        <div><span class="save-pill">${pctOff(t)}</span></div>
        <div class="tier-contents">${esc(freqLabel)} · pick any flavors</div>
        <button type="button" class="btn btn-primary" data-build="${t.id}">Build this box</button>
      </div>`;
  }).join('');
}

function buildBox(tierId) {
  const t = CFG.tiers.find((x) => x.id === tierId);
  // A new box replaces whatever was in the bag (no pop-up).
  state.cart =Object.entries(t.contents).map(([sizeId, qty]) => ({ itemId: 'original', sizeId, qty }));
  state.subscribe = true;
  state.frequency = state.clubView;
  save();
  renderAllCart();
  openDrawer();
  toast(`${t.name} box ready. Pick your flavors`);
}

// =====================================================================
// SHOP
// =====================================================================
function renderShop() {
  const onlineSizes = Object.entries(CFG.sizes).filter(([id, s]) => s.online && s.container === 'bag' && item('original').sizes.includes(id));
  const flavorOptions = (sizeId) => CFG.items
    .filter((i) => i.boxEligible !== false && i.sizes.includes(sizeId))
    .map((i) => i.subscriberOnly
      ? `<option value="${i.id}" disabled>🔒 ${esc(i.short)} (Members only${extraOf(i) ? `, +${money(extraOf(i))}` : ''})</option>`
      : `<option value="${i.id}">${esc(i.short)}</option>`).join('');

  const cards = onlineSizes.map(([sizeId, s]) => {
    const price = priceOf('original', sizeId);
    return productCard({
      key: `granola:${sizeId}`,
      title: `${s.label.replace(/ bag$/, '')} Granola`,
      subtitle: 'Oats, raw honey, nuts and seeds. Pick your flavor.',
      sizeId,
      itemId: 'original',
      price,
      select: `<label class="visually-hidden" for="flv-${sizeId}">Flavor</label><select class="select" id="flv-${sizeId}" data-flavor>${flavorOptions(sizeId)}</select>`
    });
  });

  const gd = CFG.items.find((i) => i.id === 'golddust');
  if (gd) {
    cards.push(productCard({
      key: 'golddust:bag8',
      title: `${CFG.sizes.bag8.label.replace(/ bag$/, '')} ${gd.short}`,
      subtitle: 'Crunchy granola crumbs. Great on yogurt or ice cream.',
      sizeId: 'bag8',
      itemId: 'golddust',
      price: priceOf('golddust', 'bag8')
    }));
  }
  $('#productGrid').innerHTML = cards.join('');

  // Market-only (jars and refills)
  const marketOnly = Object.entries(CFG.sizes).filter(([, s]) => !s.online);
  $('#marketOnlyGrid').innerHTML = marketOnly.map(([sizeId, s]) => `
    <div class="mo-card">
      <span class="mo-tag">In person only</span>
      <div class="product-size">${esc(s.label)}</div>
      <div class="mo-price">${money(priceOf('original', sizeId))}</div>
    </div>`).join('');
}

function productCard(p) {
  return `
    <div class="product-card" data-card="${p.key}" data-size="${p.sizeId}" data-item="${p.itemId}">
      <div class="product-photo">${photo(p.itemId, p.sizeId)}</div>
      <div class="product-head">
        <div class="product-size">${esc(p.title)}</div>
        <div class="product-price">${money(p.price)}</div>
      </div>
      <div class="product-desc">${esc(p.subtitle)}</div>
      ${p.select || ''}
      <div class="product-actions">
        <div class="qty-stepper">
          <button type="button" class="qty-btn" data-step="-1" aria-label="Fewer">−</button>
          <span class="qty-value" aria-live="polite">1</span>
          <button type="button" class="qty-btn" data-step="1" aria-label="More">+</button>
        </div>
        <button type="button" class="add-btn">Add to bag</button>
      </div>
    </div>`;
}

function onShopClick(e) {
  const card = e.target.closest('.product-card');
  if (!card) return;
  const qtyEl = $('.qty-value', card);
  const step = e.target.closest('[data-step]');
  if (step) {
    const q = Math.min(20, Math.max(1, Number(qtyEl.textContent) + Number(step.dataset.step)));
    qtyEl.textContent = q;
    return;
  }
  const add = e.target.closest('.add-btn');
  if (add) {
    const flavorSel = $('[data-flavor]', card);
    const itemId = flavorSel ? flavorSel.value : card.dataset.item;
    addToCart(itemId, card.dataset.size, Number(qtyEl.textContent));
    qtyEl.textContent = 1;
    add.textContent = 'Added ✓';
    add.classList.add('just-added');
    setTimeout(() => { add.textContent = 'Add to bag'; add.classList.remove('just-added'); }, 900);
  }
}

// =====================================================================
// CART
// =====================================================================
function addToCart(itemId, sizeId, qty = 1, { open = true } = {}) {
  const line = state.cart.find((l) => l.itemId === itemId && l.sizeId === sizeId);
  if (line) line.qty = Math.min(20, line.qty + qty);
  else state.cart.push({ itemId, sizeId, qty });
  save();
  renderAllCart();
  if (open) openDrawer();
}

function mergeLines() {
  const merged = [];
  for (const l of state.cart) {
    const m = merged.find((x) => x.itemId === l.itemId && x.sizeId === l.sizeId);
    if (m) m.qty = Math.min(20, m.qty + l.qty); else merged.push({ ...l });
  }
  state.cart = merged;
}

const cartSubtotal = () => state.cart.reduce((s, l) => s + priceOf(l.itemId, l.sizeId) * l.qty, 0);
const cartCount = () => state.cart.reduce((s, l) => s + l.qty, 0);
const hasLockedFlavor = () => state.cart.some((l) => item(l.itemId).subscriberOnly);

function analysis() {
  return analyzeCart(state.cart, CFG.items, CFG.tiers);
}

// Is the bag currently checking out as a Wise Member box?
function clubTier() {
  if (!state.subscribe || !CFG.features.subscriptions) return null;
  const a = analysis();
  return a.exact && a.extras.length === 0 ? a.exact : null;
}

function renderAllCart() {
  // Turn subscribe off automatically if the bag no longer matches a box.
  if (state.subscribe && !clubTier()) state.subscribe = false;
  $('#navCartCount').textContent = cartCount();
  renderDrawer();
  if (!$('#checkout').hidden) renderCheckout();
}

// ---------- drawer ----------
function openDrawer() {
  $('#drawer').classList.add('open');
  $('#drawer').setAttribute('aria-hidden', 'false');
  $('#drawerBackdrop').hidden = false;
  document.body.classList.add('no-scroll');
  $('#drawer').focus();
}
function closeDrawer() {
  $('#drawer').classList.remove('open');
  $('#drawer').setAttribute('aria-hidden', 'true');
  $('#drawerBackdrop').hidden = true;
  document.body.classList.remove('no-scroll');
}

function renderDrawer() {
  renderHelper();
  renderLines();
  renderAddons();
  renderDrawerFoot();
}

function renderHelper() {
  const el = $('#clubHelper');
  if (!CFG.features.subscriptions) { el.innerHTML = ''; return; }
  const a = analysis();

  if (state.cart.length === 0) {
    el.innerHTML = `
      <div class="helper">
        <div class="helper-title">Start a Wise Member box</div>
        <div class="helper-text">Same box every 2 weeks or monthly, for less. Includes our Members-only flavors.</div>
        ${CFG.tiers.map((t) => `
          <div class="suggest">
            <span><b>${esc(t.name)}</b> · ${esc(tierContentsText(t, CFG.sizes))}</span>
            <button type="button" class="btn btn-sage btn-sm" data-build="${t.id}">${money(t.price)}</button>
          </div>`).join('')}
      </div>`;
    return;
  }

  // Bag exactly matches a Wise Member box: offer one-time vs subscribe (like a product page).
  if (a.exact && a.extras.length === 0) {
    const t = a.exact;
    const regular = t.regular;
    el.innerHTML = `
      <div class="helper match">
        <div class="helper-title">🎉 Your bag is a ${esc(t.name)} box</div>
        <div class="buy-type" role="radiogroup" aria-label="Purchase type">
          <label class="buy-opt${state.subscribe ? '' : ' selected'}">
            <input type="radio" name="buyType" value="once" ${state.subscribe ? '' : 'checked'}>
            <span class="grow"><span class="buy-name">One time</span></span>
            <span class="price">${money(regular)}</span>
          </label>
          <label class="buy-opt${state.subscribe ? ' selected' : ''}">
            <input type="radio" name="buyType" value="club" ${state.subscribe ? 'checked' : ''}>
            <span class="grow"><span class="buy-name">Wise Member</span>
              <small>Unlocks Pumpkin Spice &amp; Acai${extraNote() ? ` (${extraNote()})` : ''} · cancel anytime</small></span>
            <span class="price"><span class="was">${money(regular)}</span>${money(t.price + (state.subscribe ? flavorExtra() : 0))}</span>
          </label>
        </div>
        ${state.subscribe ? `
          <div class="freq-select">
            <label for="freqSel" class="helper-text">Pick up</label>
            <select class="select" id="freqSel">
              ${CFG.frequencies.map((f) => `<option value="${f.id}" ${f.id === state.frequency ? 'selected' : ''}>${esc(f.label)}</option>`).join('')}
            </select>
          </div>` : ''}
      </div>`;
    return;
  }

  // Bag matches a box except for add-ons
  if (a.exact && a.extras.length) {
    const names = a.extras.map((l) => `${CFG.sizes[l.sizeId].label} ${item(l.itemId).short}`).join(', ');
    el.innerHTML = `
      <div class="helper">
        <div class="helper-title">Almost a ${esc(a.exact.name)} box</div>
        <div class="helper-text">Wise Member boxes are bags of granola only. Remove ${esc(names)} to subscribe and get ${pctOff(a.exact)} (save ${money(a.exact.discount)}), or check out one time.</div>
      </div>`;
    return;
  }

  // Show what to add to reach a box.
  if (a.suggestions.length) {
    const top = a.suggestions[0];
    const tierBags = Object.values(top.tier.contents).reduce((x, y) => x + y, 0);
    const pct = Math.round((a.totalBags / tierBags) * 100);
    el.innerHTML = `
      <div class="helper">
        <div class="helper-title">You're ${top.missingCount} bag${top.missingCount > 1 ? 's' : ''} away from a Wise Member box</div>
        <div class="progress" aria-hidden="true"><span style="width:${pct}%"></span></div>
        ${a.suggestions.slice(0, 3).map((s) => {
          const need = Object.entries(s.missing).map(([sz, n]) => `${n} × ${CFG.sizes[sz].label}`).join(' + ');
          return `
            <div class="suggest">
              <span>Add <b>${esc(need)}</b> → <b>${esc(s.tier.name)}</b> box, ${money(s.tier.price)} (${pctOff(s.tier)}, save ${money(s.tier.discount)})</span>
              <button type="button" class="btn btn-sage btn-sm" data-add-missing="${s.tier.id}">Add</button>
            </div>`;
        }).join('')}
        ${a.extras.length ? '<div class="helper-text">Gold Dust is a one-time add-on and isn\'t part of Wise Member boxes.</div>' : ''}
      </div>`;
    return;
  }

  el.innerHTML = a.totalBags ? `
    <div class="helper">
      <div class="helper-title">One-time order</div>
      <div class="helper-text">This bag doesn't match a Wise Member box. Our biggest box is the Pantry (4 × 12 oz). You can still check out one time.</div>
    </div>` : '';
}

function renderLines() {
  const el = $('#drawerLines');
  if (!state.cart.length) {
    el.innerHTML = '<p class="drawer-empty">Your bag is empty.</p>';
    return;
  }
  el.innerHTML = state.cart.map((l, i) => {
    const it = item(l.itemId);
    const sz = CFG.sizes[l.sizeId];
    const canChooseFlavor = it.boxEligible !== false;
    const flavorSel = canChooseFlavor ? `
      <select class="select" data-line-flavor="${i}" aria-label="Flavor">
        ${granolaFlavors().filter((f) => f.sizes.includes(l.sizeId)).map((f) => {
          const locked = f.subscriberOnly && !state.subscribe;
          return `<option value="${f.id}" ${f.id === l.itemId ? 'selected' : ''} ${locked && f.id !== l.itemId ? 'disabled' : ''}>${locked ? '🔒 ' : ''}${esc(f.short)}${locked ? ' (Members only)' : extraOf(f) ? ` (+${money(extraOf(f))})` : ''}</option>`;
        }).join('')}
      </select>` : '';
    const warn = it.subscriberOnly && !state.subscribe
      ? `<div class="line-warn">${esc(it.short)} is for Wise Member boxes. Switch to Wise Member above or pick another flavor.</div>` : '';
    return `
      <div class="line">
        <div class="line-thumb">${photo(l.itemId, l.sizeId)}</div>
        <div>
          <div class="line-title">${esc(sz.label)}${canChooseFlavor ? '' : ' · ' + esc(it.short)}</div>
          ${flavorSel}
        </div>
        <div class="line-right">
          <div class="line-price">${money(priceOf(l.itemId, l.sizeId) * l.qty)}${state.subscribe && extraOf(it) ? `<small class="line-extra">+${money(extraOf(it) * l.qty)} flavor</small>` : ''}</div>
          <div class="qty-stepper">
            <button type="button" class="qty-btn" data-line-step="${i}" data-step="-1" aria-label="Fewer">−</button>
            <span class="qty-value">${l.qty}</span>
            <button type="button" class="qty-btn" data-line-step="${i}" data-step="1" aria-label="More">+</button>
          </div>
          <button type="button" class="link-btn" data-remove="${i}">Remove</button>
        </div>
        ${warn}
      </div>`;
  }).join('');
}

// Everything a one-time buyer can add online: every bag size of every
// flavor that isn't Members-only, plus Gold Dust. [[itemId, sizeId], ...]
function addablePicks() {
  return CFG.items
    .filter((i) => !i.subscriberOnly)
    .flatMap((i) => i.sizes.filter((s) => CFG.sizes[s].online).map((s) => [i.id, s]))
    .filter(([i, s]) => priceOf(i, s) != null);
}
const inBagCount = (i, s) => state.cart.filter((l) => l.itemId === i && l.sizeId === s).reduce((n, l) => n + l.qty, 0);

// "Add to your order" in the bag: one tap adds one more of any size.
// Hidden for Wise Member boxes, since extra bags would turn the box into a one-time order.
function renderAddons() {
  const el = $('#drawerAddons');
  if (!state.cart.length || state.subscribe) { el.innerHTML = ''; return; }
  el.innerHTML = `
    <div class="addons">
      <h3>Add to your order</h3>
      ${addablePicks().map(([i, s]) => {
        const n = inBagCount(i, s);
        return `
          <div class="addon">
            <div class="thumb">${photo(i, s)}</div>
            <div class="grow"><b>${esc(item(i).short)}</b> · ${esc(CFG.sizes[s].label)}${n ? `<span class="addon-in">${n} in bag</span>` : ''}</div>
            <button type="button" class="btn btn-ghost btn-sm" data-addon="${i}:${s}" aria-label="Add ${esc(CFG.sizes[s].label)} ${esc(item(i).short)}, ${money(priceOf(i, s))}">+ ${money(priceOf(i, s))}</button>
          </div>`;
      }).join('')}
    </div>`;
}

function renderDrawerFoot() {
  const el = $('#drawerFoot');
  const subtotal = cartSubtotal();
  const t = clubTier();
  const locked = hasLockedFlavor() && !t;
  const freq = CFG.frequencies.find((f) => f.id === state.frequency);
  el.innerHTML = `
    <div class="foot-row"><span>Subtotal</span><span>${money(subtotal)}</span></div>
    ${t ? `<div class="foot-row save"><span>${esc(clubDiscountLabel(t))}</span><span>−${money(t.discount)}</span></div>` : ''}
    ${t && flavorExtra() ? `<div class="foot-row"><span>${esc(extraLabel())}</span><span>+${money(flavorExtra())}</span></div>` : ''}
    <div class="foot-row total"><span>${t ? `${esc(t.name)} box · ${esc(freq.label.toLowerCase())}` : 'Total'}</span><span>${money(t ? t.price + flavorExtra() : subtotal)}</span></div>
    ${!t && shipOn() ? freeShipHtml(subtotal) : ''}
    <p class="foot-note">${t ? (shipOn() ? `Pick up at the market, or ship for ${clubShipFee(t) ? `${money(clubShipFee(t))} per box` : 'free'}. Charged automatically each box.` : 'Wise Member boxes are picked up at the market.') : shipOn() ? `Pick up Thu/Fri at the market, or ship for ${money(CFG.shipping.fee)} (free on orders of ${money(CFG.shipping.freeOver)}+).` : 'Market pickup.'} Order by Monday 6 AM PT for this week's bake.</p>
    <button type="button" class="btn btn-primary btn-wide" id="toCheckout" ${!state.cart.length || locked ? 'disabled' : ''}>
      ${t ? 'Continue to member sign-up' : 'Checkout'}
    </button>`;
}

// "Add $12 more for free shipping" with a progress bar.
function freeShipHtml(subtotal) {
  if (!subtotal) return '';
  const left = toFreeShipping(subtotal, CFG.shipping);
  const pct = Math.min(100, Math.round((subtotal / CFG.shipping.freeOver) * 100));
  return `<div class="free-ship">${left ? `Add <b>${money(left)}</b> more for free shipping` : '🎉 Your order ships free'}
    <div class="progress" aria-hidden="true"><span style="width:${pct}%"></span></div></div>`;
}

function onDrawerClick(e) {
  const build = e.target.closest('[data-build]');
  if (build) return buildBox(build.dataset.build);

  const step = e.target.closest('[data-line-step]');
  if (step) {
    const l = state.cart[Number(step.dataset.lineStep)];
    l.qty = Math.min(20, Math.max(1, l.qty + Number(step.dataset.step)));
    save(); renderAllCart(); return;
  }
  const rm = e.target.closest('[data-remove]');
  if (rm) { state.cart.splice(Number(rm.dataset.remove), 1); save(); renderAllCart(); return; }

  const addMissing = e.target.closest('[data-add-missing]');
  if (addMissing) {
    const s = analysis().suggestions.find((x) => x.tier.id === addMissing.dataset.addMissing);
    if (s) {
      for (const [sizeId, n] of Object.entries(s.missing)) addToCart('original', sizeId, n, { open: false });
      toast(`Added! That's a ${s.tier.name} box`);
    }
    return;
  }
  const addon = e.target.closest('[data-addon]');
  if (addon) {
    const [i, s] = addon.dataset.addon.split(':');
    addToCart(i, s, 1, { open: false });
    toast(`Added ${CFG.sizes[s].label} ${item(i).short}`);
    return;
  }

  if (e.target.closest('#toCheckout')) { closeDrawer(); openCheckout(); }
}

function onDrawerChange(e) {
  if (e.target.name === 'buyType') {
    state.subscribe = e.target.value === 'club';
    if (!state.subscribe) {
      // Limited flavors can't be bought one time — switch those bags back to Original.
      state.cart.forEach((l) => { if (item(l.itemId).subscriberOnly) l.itemId = 'original'; });
      mergeLines();
    }
    save(); renderAllCart(); return;
  }
  if (e.target.id === 'freqSel') { state.frequency = e.target.value; save(); renderAllCart(); return; }
  if (e.target.dataset.lineFlavor !== undefined) {
    const line = state.cart[Number(e.target.dataset.lineFlavor)];
    if (line.qty > 1) {
      // Change ONE bag at a time, so a box can hold different flavors.
      line.qty -= 1;
      state.cart.push({ itemId: e.target.value, sizeId: line.sizeId, qty: 1 });
      toast(`Switched 1 bag to ${item(e.target.value).short}`);
    } else {
      line.itemId = e.target.value;
    }
    mergeLines(); save(); renderAllCart();
  }
}

// =====================================================================
// CHECKOUT
// =====================================================================
// Closed days can be added live by the owner, so re-check them when checkout opens
// and after a failed order (e.g. the day was just closed).
// Prices can also change from the Orders page (Prices panel). This re-reads them
// on checkout, every minute and when the tab comes back, and redraws the shop,
// bag, "Add more" bar and checkout only when a price actually changed.
const priceSig = (c) => JSON.stringify([c.sizes, c.items.map((i) => [i.id, i.prices, i.clubExtra]), c.tiers.map((t) => [t.percent, t.price]), c.shipping]);
async function refreshConfig() {
  try {
    const res = await fetch('/api/config', { cache: 'no-store' });
    if (!res.ok) return;
    const fresh = await res.json();
    const pricesChanged = priceSig(fresh) !== priceSig(CFG);
    CFG = { ...fresh, images: Object.keys(fresh.images || {}).length ? fresh.images : CFG.images };
    renderDeadline();
    renderMarkets();
    if (pricesChanged) {
      renderClub();
      renderShop();
      renderPolicies();
      renderAllCart(); // bag, "Add more" bar and (if open) checkout + payment amount
    } else if (!$('#checkout').hidden) {
      renderCalendar();
    }
  } catch { /* offline — keep what we have */ }
}

function openCheckout() {
  if (!state.cart.length) return;
  if (nlPrompt) nlPrompt.hideForNow();
  refreshConfig();
  $('#checkout').hidden = false;
  $('#receiptWrap').hidden = true;
  $('.checkout-grid').hidden = false;
  $('#quickAdd').hidden = false;
  renderCheckout();
  $('#checkout').scrollIntoView({ behavior: 'smooth' });
}

function isClub() { return Boolean(clubTier()); }
// Shipping for a Wise Member box is based on the box price (free at the same amount as one-time orders).
const clubShipFee = (t) => (shipOn() ? shippingFee(t.price, CFG.shipping) : 0);
function shipFee() { const t = clubTier(); return isShip() ? (t ? clubShipFee(t) : shippingFee(cartSubtotal(), CFG.shipping)) : 0; }
function checkoutTotal() { const t = clubTier(); return (t ? t.price + flavorExtra() : cartSubtotal()) + shipFee(); }
// Charged at checkout: a membership's prepaid boxes (MEMBERSHIP in config/business.js), or the order total.
const prepayCount = () => prepayBoxes(CFG.membership, state.frequency);
function todayTotal() { return isClub() ? checkoutTotal() * prepayCount() : checkoutTotal(); }
const manageLink = () => window.location.origin + (CFG.membership.manageUrl || '/manage');
function termsOpts(t) {
  const freq = CFG.frequencies.find((f) => f.id === state.frequency);
  return {
    membership: CFG.membership, tierName: t.name, frequencyId: freq.id, frequencyLabel: freq.label,
    boxPriceCents: checkoutTotal(), firstPickupDate: state.date, email: CFG.business.email,
    manageUrl: manageLink(), shipping: isShip() && shipFee() > 0
  };
}
// The membership terms box: today's charge, what renews, and the wording the
// customer ticks (the server builds the same text and saves it).
function renderTerms(t) {
  const freq = CFG.frequencies.find((f) => f.id === state.frequency);
  const n = prepayCount();
  const renews = state.date ? renewalStartDate(CFG.membership, freq.id, state.date) : null;
  const first = state.date ? S.formatDate(state.date, { weekday: 'short', month: 'short', day: 'numeric' }) : (isShip() ? 'your first ship date' : 'your first pickup');
  $('#prepaySummary').innerHTML = `
    <div class="prepay-line"><span>Today: first ${esc(String(CFG.membership.minCommitMonths))} months (${n} box${n === 1 ? '' : 'es'} × ${money(checkoutTotal())})</span><span>${money(todayTotal())}</span></div>
    <div class="prepay-line"><span>Then ${esc(freq.label.toLowerCase())}, until you cancel${renews ? ` (from ${esc(S.formatDate(renews, { month: 'short', day: 'numeric' }))})` : ''}</span><span>${money(checkoutTotal())} / box</span></div>
    <div class="prepay-line"><span>${isShip() ? 'First ship date' : 'First pickup'}</span><span>${esc(first)}</span></div>`;
  const box = $('#acceptAutoRenew');
  if (!state.date) {
    $('#autoRenewText').innerHTML = `<em>Pick your first ${isShip() ? 'ship' : 'pickup'} date to see your membership terms.</em>`;
    box.disabled = true; box.checked = false;
    return;
  }
  const fp = textFingerprint(consentPlain(termsOpts(t)));
  if ($('#autoRenewText').dataset.fp !== fp) box.checked = false; // wording changed: tick again
  box.disabled = false;
  $('#autoRenewText').dataset.fp = fp;
  $('#autoRenewText').innerHTML = consentParts(termsOpts(t)).map((x) => x.strong ? `<strong>${esc(x.text)}</strong>` : esc(x.text)).join('');
}
// First-batch banner (LAUNCH in config/business.js), shown until that week starts.
function renderLaunchNote() {
  const el = $('#launchNote');
  if (!el) return;
  const text = CFG.launch && CFG.launch.note;
  el.hidden = !(text && S.beforeFirstBatch());
  el.textContent = text || '';
}
// Navore Market card in the markets section (NAVORE in config/business.js).
function renderNavore() {
  const el = $('#navoreCard');
  const nv = CFG.navore;
  if (!el) return;
  if (!nv || !nv.enabled) { el.innerHTML = ''; return; }
  const live = nv.status === 'live' && nv.url;
  el.innerHTML = live ? `
    <div class="navore-card">
      <div class="market-day">Online · pickup hubs</div>
      <div class="market-name">Find us on Navore Market</div>
      <p>Add Wise Granola to your Navore order and pick it up at a Navore hub${nv.hubNote ? `, like ${esc(nv.hubNote)}` : ''}.</p>
      <a class="btn btn-dark btn-sm" href="${esc(nv.url)}" target="_blank" rel="noopener">Shop on Navore →</a>
    </div>` : `
    <div class="navore-card soon">
      <div class="market-day">Coming soon</div>
      <div class="market-name">Navore Market</div>
      <p>We're joining Navore, San Diego's online farmers market, so you'll be able to add Wise Granola to your Navore order and pick it up at a Navore hub.</p>
    </div>`;
}
// Thank-you screen: offer the newsletter if they didn't tick it at checkout.
function newsletterOffer(customer) {
  if (!CFG.newsletter || !CFG.newsletter.enabled || alreadyJoined() || !customer || !customer.email) return '';
  return `<div class="nl-inline" id="nlInline"><p>Want new flavors and market days in your inbox?</p>
    <button type="button" class="btn btn-sage btn-sm" id="nlJoin" data-email="${esc(customer.email)}" data-name="${esc(customer.name)}">Join the newsletter</button></div>`;
}
// "Family, Pantry" — Wise Member boxes that ship free.
const freeShipBoxes = () => CFG.tiers.filter((x) => !clubShipFee(x)).map((x) => x.name).join(', ');

// Card, Google Pay and Apple Pay are held until the deadline (see lib/orders.js).
const HOLD_METHODS = ['card', 'googlePay', 'applePay'];
let payMethod = 'card';

function renderCheckout() {
  if (!state.cart.length) { $('#checkout').hidden = true; return; }
  const club = isClub();
  const t = clubTier();
  const ship = isShip();
  $('#checkoutTitle').textContent = club ? `Become a Wise Member: ${t.name} box` : 'Checkout';
  $('#checkoutLead').textContent = club
    ? `Pick it up at the market${shipOn() ? ' or have it shipped' : ''}. Your first ${CFG.membership.minCommitMonths} months are paid today; after that your saved card is charged ${money(checkoutTotal())} a box automatically until you cancel, so there's no need to reorder.`
    : shipOn() ? 'Pick market pickup or shipping, then pay. You can change your order until the Monday deadline.' : 'Pick your market and pickup day, then pay.';

  // 1. markets (+ shipping)
  $('#marketLegend').textContent = !shipOn() ? 'Pick your market' : 'Pickup or shipping?';
  const shipPrice = club
    ? (clubShipFee(t) ? `${money(clubShipFee(t))} per box` : `free for a ${t.name} box`)
    : `${money(CFG.shipping.fee)}, free on orders of ${money(CFG.shipping.freeOver)}+`;
  const shipChoice = shipOn()
    ? choice('market', SHIP_ID, ship, `${DAY_NAMES[CFG.shipping.weekday]} · Ship to me`,
      `Arrives ${arrivalRange(CFG.shipping)} after it ships · ${shipPrice}`)
    : '';
  $('#marketChoices').innerHTML = CFG.markets.map((m) =>
    choice('market', m.id, state.marketId === m.id, `${DAY_NAMES[m.weekday]} · ${esc(m.name)}`, `${marketWindow(m)} · ${addressHtml(m)}`, false, true)
  ).join('') + shipChoice;

  // 2. calendar
  $('#dateLegend').textContent = `Pick your ${club ? 'first ' : ''}${ship ? 'ship' : 'pickup'} date`;
  renderCalendar();

  // 3. details + address (shipping only)
  $('#shipFields').hidden = !ship;

  // 4. policy + terms + payment
  const hold = CFG.business.holdWeeks;
  const changes = club ? '' : ' You can change or cancel your order online until its Monday 6 AM deadline.';
  $('#policyTitle').textContent = ship ? 'Shipping policy' : 'Pickup policy';
  $('#policyText').textContent = ship
    ? `We bake Wednesday and ship Thursday morning by ${CFG.shipping.carrier}. The date you pick is the ship date. It arrives ${arrivalRange(CFG.shipping)} later, depending on how far you are from San Diego. Please check your address. We can't redirect a package once it ships.${changes}`
    : `If you can't make your pickup day, collect your order at any of our markets within ${hold} weeks of your pickup date. ` +
      `After ${hold} weeks, unclaimed granola is discarded and the order is not refunded.` + changes;
  $('#acceptPickupText').textContent = ship ? 'I understand the shipping policy.' : `I understand the ${hold}-week pickup policy.`;
  $('#autoRenewRow').hidden = !club;
  if (club) renderTerms(clubTier());
  $('#newsletterRow').hidden = !(CFG.newsletter && CFG.newsletter.enabled) || alreadyJoined();
  $('#placeBtn').textContent = payLabel();
  $('#sandboxNote').hidden = CFG.square.environment !== 'sandbox';
  renderPayHint();

  renderSummary();
  renderQuickAdd();
  setupPayment();
}

const payLabel = () => (isClub() ? `Join & pay ${money(todayTotal())} today` : `Pay ${money(checkoutTotal())}`);

// Under the pay button: when the card is actually charged.
function renderPayHint() {
  const el = $('#payHint');
  const slot = state.date && place() && S.pickupSlots(place(), new Date(), weeksFor(place(), CFG.business), closures()).find((s) => s.date === state.date);
  if (isClub() || !slot) { el.textContent = ''; return; }
  const hours = (new Date(slot.orderBy) - Date.now()) / 3600000;
  el.textContent = HOLD_METHODS.includes(payMethod) && hours + 12 <= 168
    ? `Your card is authorized now and charged at the deadline (${S.formatCutoff(slot.orderBy)}). Change or cancel anytime before then.`
    : `You're charged now. Until the deadline (${S.formatCutoff(slot.orderBy)}) you can still change the date${isShip() ? ' or address' : ''}, or cancel for a full refund.`;
}

function choice(name, value, selected, title, sub, disabled = false, subIsHtml = false) {
  return `
    <label class="choice${selected ? ' selected' : ''}${disabled ? ' disabled' : ''}">
      <input type="radio" name="${name}" value="${value}" ${selected ? 'checked' : ''} ${disabled ? 'disabled' : ''}>
      <span><strong>${title}</strong><span>${subIsHtml ? sub : esc(sub)}</span></span>
    </label>`;
}

function renderCalendar() {
  const cal = $('#calendar');
  const m = place();
  const ship = isShip();
  if (!m) {
    cal.innerHTML = '';
    $('#calendarHelp').textContent = shipOn() ? 'Choose a market or shipping first, then pick a day here.' : 'Choose a market first, then pick a day here.';
    $('#pickedDate').textContent = '';
    return;
  }
  const slots = S.pickupSlots(m, new Date(), weeksFor(m, CFG.business), closures());
  const openDates = new Map(slots.filter((o) => !o.closed).map((o) => [o.date, o]));
  const closedDates = new Map(slots.filter((o) => o.closed).map((o) => [o.date, o.closed]));
  if (state.date && !openDates.has(state.date)) state.date = null;

  $('#calendarHelp').textContent = (ship
    ? `Pick the day we ship it: ${DAY_NAMES[m.weekday]} mornings, right after Wednesday's bake. It arrives ${arrivalRange(CFG.shipping)} later, depending on distance from San Diego. You can pick a date up to ${m.weeksAhead} weeks ahead.`
    : `${m.name} is open ${DAY_NAMES[m.weekday]}s, ${marketWindow(m)}. Highlighted days are open for ordering.`) +
    (closedDates.size ? ' Days marked "Closed" are skipped.' : '');

  // One month at a time; the arrows (top right) step through the months that have dates.
  const monthIndex = (date) => { const p = S.parseYmd(date); return p.y * 12 + (p.m - 1); };
  const firstMonth = monthIndex(slots[0].date);
  const lastMonth = monthIndex(slots[slots.length - 1].date);
  if (state.calMonth == null || state.calMonth < firstMonth || state.calMonth > lastMonth) {
    const firstOpen = [...openDates.keys()][0];
    state.calMonth = monthIndex(state.date || firstOpen || slots[0].date);
  }
  const yy = Math.floor(state.calMonth / 12);
  const mm = (state.calMonth % 12) + 1;
  const today = S.todayInLA();
  const cellNote = ship ? 'Ships' : `${S.formatHour(m.startHour).replace(' PM', '')}–${S.formatHour(m.endHour)}`;

  {
    const firstDay = S.ymd(yy, mm, 1);
    const lead = S.weekdayOf(firstDay);
    const daysIn = new Date(Date.UTC(yy, mm, 0)).getUTCDate();
    const title = S.formatDate(firstDay, { month: 'long', year: 'numeric' });
    let cells = ['S', 'M', 'T', 'W', 'T', 'F', 'S'].map((d) => `<div class="cal-dow" aria-hidden="true">${d}</div>`).join('');
    for (let i = 0; i < lead; i++) cells += '<div></div>';
    for (let d = 1; d <= daysIn; d++) {
      const date = S.ymd(yy, mm, d);
      const isOpen = openDates.has(date);
      const cls = ['cal-day', isOpen ? 'open' : '', state.date === date ? 'chosen' : '', date === today ? 'today' : ''].join(' ');
      const closedWhy = closedDates.get(date);
      if (isOpen) {
        cells += `<button type="button" class="${cls}" data-date="${date}" aria-pressed="${state.date === date}" aria-label="${S.formatDate(date)}">${d}<small>${cellNote}</small></button>`;
      } else if (closedWhy) {
        cells += `<div class="cal-day closed" title="${esc(closedWhy)}" aria-label="${esc(S.formatDate(date))}: closed (${esc(closedWhy)})">${d}<small>Closed</small></div>`;
      } else {
        cells += `<div class="${cls}" aria-hidden="true">${d}</div>`;
      }
    }
    const openThisMonth = [...openDates.keys()].filter((d) => monthIndex(d) === state.calMonth).length;
    cal.innerHTML = `
      <div class="cal-month">
        <div class="cal-head">
          <h4 aria-live="polite">${esc(title)} <small>${openThisMonth ? `${openThisMonth} open day${openThisMonth > 1 ? 's' : ''}` : 'no open days'}</small></h4>
          <div class="cal-nav">
            <button type="button" class="cal-arrow" data-cal-step="-1" aria-label="Previous month" ${state.calMonth <= firstMonth ? 'disabled' : ''}>‹</button>
            <button type="button" class="cal-arrow" data-cal-step="1" aria-label="Next month" ${state.calMonth >= lastMonth ? 'disabled' : ''}>›</button>
          </div>
        </div>
        <div class="cal-grid">${cells}</div>
      </div>`;
  }

  const picked = state.date && openDates.get(state.date);
  if (picked) {
    let repeat = '';
    if (isClub()) {
      const verb = ship ? 'ships' : 'is ready';
      repeat = state.frequency === 'biweekly'
        ? `<span>Then every 2 weeks: ${ship ? `shipped ${DAY_NAMES[m.weekday]} mornings` : `${DAY_NAMES[m.weekday]}s at ${esc(m.name)}`}. Your card is charged each time automatically.</span>`
        : `<span>Then monthly. Each month's box ${verb} the ${DAY_NAMES[m.weekday]} after that month's automatic charge.</span>`;
    }
    $('#pickedDate').innerHTML = `
      ${ship ? `Ships: ${esc(S.formatDate(state.date))} morning by ${esc(CFG.shipping.carrier)}<span>${esc(arrivalText(state.date, CFG.shipping))} (closer to San Diego = sooner)</span>` : `Pickup: ${esc(S.formatDate(state.date))}, ${marketWindow(m)} at ${esc(m.name)}`}
      <span>Order deadline for this date: ${esc(S.formatCutoff(picked.orderBy))}</span>${repeat}`;
  } else {
    $('#pickedDate').textContent = '';
  }
}

// ---------- shipping address ----------
function readAddress() {
  return {
    line1: $('#aLine1').value.trim(),
    line2: $('#aLine2').value.trim(),
    city: $('#aCity').value.trim(),
    state: $('#aState').value,
    zip: $('#aZip').value.trim()
  };
}
function fillAddress(a) {
  if (!a) return;
  $('#aLine1').value = a.line1 || '';
  $('#aLine2').value = a.line2 || '';
  $('#aCity').value = a.city || '';
  $('#aState').value = a.state || '';
  $('#aZip').value = a.zip || '';
}
function addressProblem(a) {
  if (a.line1.length < 3) return 'Please enter your street address.';
  if (a.city.length < 2) return 'Please enter your city.';
  if (!US_STATES.includes(a.state)) return 'Please choose your state.';
  if (!/^\d{5}(-\d{4})?$/.test(a.zip)) return 'Please enter a 5-digit ZIP code.';
  return '';
}

function renderSummary() {
  const t = clubTier();
  const ship = isShip();
  const m = state.marketId && !ship && market(state.marketId);
  // One-time orders can switch size and quantity right here; Wise Member boxes are fixed.
  const lines = state.cart.map((l, i) => {
    const it = item(l.itemId);
    const sizes = it.sizes.filter((s) => CFG.sizes[s].online);
    if (t || sizes.length < 2) {
      return `<div class="summary-line"><span>${l.qty} × ${esc(CFG.sizes[l.sizeId].label)} · ${esc(it.short)}${t && extraOf(it) ? ` <small class="muted">(+${money(extraOf(it))} each)</small>` : ''}</span><span>${money(priceOf(l.itemId, l.sizeId) * l.qty)}</span></div>`;
    }
    return `
      <div class="summary-line summary-edit-line">
        <span class="sum-item">
          <b>${esc(it.short)}</b>
          <select class="select" data-sum-size="${i}" aria-label="Size for ${esc(it.short)}">
            ${sizes.map((s) => `<option value="${s}" ${s === l.sizeId ? 'selected' : ''}>${esc(CFG.sizes[s].label)} · ${money(priceOf(l.itemId, s))}</option>`).join('')}
          </select>
        </span>
        <span class="sum-right">
          <span class="qty-stepper">
            <button type="button" class="qty-btn" data-sum-step="${i}" data-step="-1" aria-label="Fewer">−</button>
            <span class="qty-value">${l.qty}</span>
            <button type="button" class="qty-btn" data-sum-step="${i}" data-step="1" aria-label="More">+</button>
          </span>
          <b>${money(priceOf(l.itemId, l.sizeId) * l.qty)}</b>
        </span>
      </div>`;
  }).join('');
  const freq = CFG.frequencies.find((f) => f.id === state.frequency);
  const fee = shipFee();
  const a = readAddress();
  const where = ship
    ? `<strong>Shipping</strong>${state.date ? `Ships ${esc(S.formatDate(state.date))} morning<br>${esc(arrivalText(state.date, CFG.shipping))}` : 'Choose a ship date'}
       ${a.line1 ? `<br>${esc(addressText(a))}` : ''}`
    : `<strong>Market pickup</strong>
       ${m ? `${esc(m.name)}<br>${addressHtml(m)}` : shipOn() ? 'Choose a market or shipping' : 'Choose a market'}
       ${state.date && m ? `<br>${esc(S.formatDate(state.date))}, ${marketWindow(m)}` : ''}`;
  $('#checkoutSummary').innerHTML = `
    <h3>${t ? `${esc(t.name)} box` : 'Your order'}</h3>
    ${lines}
    ${t ? `
      <div class="summary-line subtotal"><span>Regular price</span><span>${money(t.regular)}</span></div>
      <div class="summary-line save"><span>${esc(clubDiscountLabel(t))}</span><span>−${money(t.discount)}</span></div>
      ${flavorExtra() ? `<div class="summary-line"><span>${esc(extraLabel())}</span><span>+${money(flavorExtra())}</span></div>` : ''}` : ''}
    ${ship ? `<div class="summary-line"><span>Shipping</span><span>${fee ? money(fee) : 'Free'}</span></div>` : ''}
    <div class="summary-line ${t ? '' : 'total'}"><span>${t ? `Per box, ${esc(freq.label.toLowerCase())}` : 'Total'}</span><span>${money(checkoutTotal())}</span></div>
    ${t ? `<div class="summary-line total"><span>Today: first ${esc(String(CFG.membership.minCommitMonths))} months (${prepayCount()} boxes)</span><span>${money(todayTotal())}</span></div>` : ''}
    ${t ? `<p class="summary-math">${money(t.regular)} − ${t.percent}% (${money(t.discount)}) = ${money(t.price)}${flavorExtra() ? ` + ${money(flavorExtra())} flavors` : ''}${ship ? ` + ${fee ? money(fee) : 'free'} shipping` : ''} = <b>${money(checkoutTotal())}</b> every box</p>` : ''}
    ${ship && fee ? (t ? (freeShipBoxes() ? `<p class="free-ship">${esc(freeShipBoxes())} boxes ship free.</p>` : '') : freeShipHtml(cartSubtotal())) : ''}
    <div class="summary-pickup">
      ${where}
      ${t ? '<br>Saved card, charged automatically each box' : ''}
    </div>
    <div class="summary-edit"><button type="button" class="link-btn" id="editBag">Edit bag</button></div>`;
}

// ---------- quick-add bar (bottom of checkout) ----------
// One tap adds another bag without leaving checkout. Hidden for Wise Member boxes,
// since extra bags would turn the box into a one-time order.
function renderQuickAdd() {
  const el = $('#quickAdd');
  if (isClub()) { el.innerHTML = ''; el.hidden = true; return; }
  el.hidden = !$('#receiptWrap').hidden;
  const picks = addablePicks();
  const left = isShip() ? toFreeShipping(cartSubtotal(), CFG.shipping) : 0;
  el.innerHTML = `
    <div class="quick-head">
      <strong>Add more</strong>
      <span>${left ? `${money(left)} more for free shipping` : isShip() ? 'Free shipping unlocked' : 'Tap to add to your order'}</span>
    </div>
    <div class="quick-list">
      ${picks.map(([i, s]) => {
        const inBag = inBagCount(i, s);
        return `
          <button type="button" class="quick-item" data-quick="${i}:${s}" aria-label="Add ${esc(CFG.sizes[s].label)} ${esc(item(i).short)}, ${money(priceOf(i, s))}">
            <span class="quick-thumb">${photo(i, s)}${inBag ? `<span class="quick-count">${inBag}</span>` : ''}</span>
            <span class="quick-text"><b>${esc(item(i).short)}</b><small>${esc(CFG.sizes[s].label)} · ${money(priceOf(i, s))}</small></span>
            <span class="quick-plus" aria-hidden="true">+</span>
          </button>`;
      }).join('')}
    </div>`;
}

// ---------- payment form ----------
function squareReady() {
  return CFG.square.applicationId && CFG.square.locationId && CFG.square.catalogReady &&
    (!isClub() || CFG.square.plansReady);
}

let unlockTimer;
function unlockPaymentSoon() {
  if (paymentForm) return;
  clearTimeout(unlockTimer);
  unlockTimer = setTimeout(setupPayment, 400);
}

// One payment-form update at a time (typing and re-renders can ask at once).
let paymentBusy = null;
function setupPayment() {
  if (!paymentBusy) paymentBusy = drawPayment().finally(() => { paymentBusy = null; });
  return paymentBusy;
}

async function drawPayment() {
  const area = $('#paymentArea');
  if (!squareReady()) {
    area.innerHTML = `<p class="pay-unavailable">Online payment isn't connected yet. (Owner: finish the Square setup in the README: add your keys to .env and run <code>npm run seed</code>.)</p>`;
    $('#placeBtn').hidden = false;
    return;
  }

  const methods = isClub() ? ['card'] : CFG.features.paymentMethods;
  const key = methods.join(',');
  // Already drawn: a bag change only updates the amount — the form isn't rebuilt.
  if (paymentForm && key === paymentKey && area.childElementCount) { paymentForm.setAmount(todayTotal()); return; }
  // Square's form only loads once delivery, date, details and policy are all filled in.
  if (!validate(false)) {
    if (paymentForm) { await paymentForm.destroy(); paymentForm = null; paymentKey = ''; }
    area.innerHTML = '<p class="pay-locked">🔒 Finish steps 1–3 and tick the policy box, then your payment options appear here. Nothing is charged until you press Pay.</p>';
    $('#placeBtn').hidden = false;
    $('#placeBtn').textContent = 'Continue to payment';
    return;
  }
  if (paymentForm) { await paymentForm.destroy(); paymentForm = null; }
  paymentKey = key;
  $('#placeBtn').textContent = payLabel();

  try {
    paymentForm = await createPaymentForm({
      square: CFG.square,
      methods,
      amountCents: todayTotal(),
      container: area,
      canStart: () => validate(true),
      getBuyerName: () => $('#cName').value.trim(),
      onToken: (token, method) => submit(token, method),
      onMethodChange: (method, needsMainButton) => { payMethod = method; $('#placeBtn').hidden = !needsMainButton; renderPayHint(); }
    });
  } catch (err) {
    area.innerHTML = `<p class="pay-unavailable">${esc(err.message)} Check your internet connection and refresh.</p>`;
  }
}

// ---------- validation + submit ----------
function showMsg(text) {
  const el = $('#checkoutMsg');
  el.textContent = text;
  el.classList.toggle('show', Boolean(text));
  if (text) el.scrollIntoView({ behavior: 'smooth', block: 'center' });
}

function validate(show = true) {
  let problem = '';
  if (!state.cart.length) problem = 'Your bag is empty.';
  else if (!place()) problem = shipOn() ? 'Please pick a market or shipping (step 1).' : 'Please pick a market (step 1).';
  else if (!state.date) problem = `Please pick a ${isShip() ? 'ship' : 'pickup'} date (step 2).`;
  else if ($('#cName').value.trim().length < 2) problem = 'Please enter your full name.';
  else if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test($('#cEmail').value.trim())) problem = 'Please enter a valid email.';
  else if (isShip() && addressProblem(readAddress())) problem = addressProblem(readAddress());
  else if (!$('#acceptPickup').checked) problem = `Please agree to the ${isShip() ? 'shipping' : 'pickup'} policy.`;
  else if (isClub() && !$('#acceptAutoRenew').checked) problem = 'Please tick the box to agree to the membership terms.';
  else if (hasLockedFlavor() && !isClub()) problem = 'Pumpkin Spice and Acai are for Wise Member boxes only.';
  else if (!S.isPickupDateAllowed(place(), state.date, new Date(), weeksFor(place(), CFG.business), closures())) {
    problem = 'That date just closed (orders close Monday 6 AM PT). Please pick another date.';
    state.date = null; renderCalendar();
  }
  if (show) showMsg(problem);
  return !problem;
}

async function onPlaceOrder(e) {
  e.preventDefault();
  if (submitting || !validate(true)) return;
  if (!paymentForm) {
    // "Continue to payment": everything is filled in, so load Square's form now.
    if (squareReady()) await setupPayment();
    if (!paymentForm) showMsg(squareReady() ? 'Payment form is loading. Try again in a moment.' : 'Online payment isn\'t ready yet.');
    return;
  }
  try {
    const { token, method } = await paymentForm.tokenize();
    await submit(token, method);
  } catch (err) {
    showMsg(err.message);
  }
}

async function submit(sourceId, method) {
  if (submitting) return;
  if (!validate(true)) return;
  submitting = true;
  const btn = $('#placeBtn');
  const label = btn.textContent;
  btn.disabled = true;
  btn.textContent = 'Working…';
  showMsg('');

  const t = clubTier();
  const ship = isShip();
  const customer = { name: $('#cName').value.trim(), email: $('#cEmail').value.trim(), phone: $('#cPhone').value.trim() };
  const common = {
    customer,
    delivery: ship ? 'ship' : 'pickup',
    marketId: ship ? null : state.marketId,
    pickupDate: ship ? null : state.date,
    shipDate: ship ? state.date : null,
    address: ship ? readAddress() : null,
    acceptPickupPolicy: $('#acceptPickup').checked,
    sourceId,
    method
  };
  const url = t ? '/api/subscribe' : '/api/order';
  const joinNl = !$('#newsletterRow').hidden && $('#joinNewsletter').checked;
  const body = t
    ? { ...common, tierId: t.id, frequency: state.frequency, box: state.cart, acceptAutoRenew: $('#acceptAutoRenew').checked,
        termsFingerprint: textFingerprint(consentPlain(termsOpts(t))), joinNewsletter: joinNl }
    : { ...common, cart: state.cart, payMode: 'online', joinNewsletter: joinNl };

  try {
    const res = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error((data.error || 'Something went wrong. Please try again.') + (data.detail && data.detail !== data.error ? ` (${data.detail})` : ''));
    store.set('wgg.customer', customer);
    if (ship) store.set('wgg.address', readAddress());
    if (joinNl) { try { localStorage.setItem('wgg.newsletter', 'joined'); } catch { /* ignore */ } }
    showReceipt(data, Boolean(t), customer);
    state.cart = [];
    state.subscribe = false;
    save();
    $('#navCartCount').textContent = '0';
    renderDrawer();
  } catch (err) {
    showMsg(err.message);
    refreshConfig();
  } finally {
    submitting = false;
    btn.disabled = false;
    btn.textContent = label;
  }
}

const PAY_TEXT = {
  HELD: 'Card on hold, charged at the deadline',
  COMPLETED: 'Paid',
  PENDING: 'Processing (bank payments take 2–3 days)',
  PAY_AT_PICKUP: 'Pay in person at pickup'
};

function showReceipt(data, club, customer) {
  $('.checkout-grid').hidden = true;
  $('#quickAdd').hidden = true;
  $('#receiptWrap').hidden = false;
  const hold = CFG.business.holdWeeks;
  const actions = `<div class="receipt-actions"><button type="button" class="btn btn-ghost" id="printReceipt">Print</button><button type="button" class="btn btn-primary" id="newOrder">Back to the shop</button></div>`;
  if (club) {
    const d = data.delivery;
    const shipped = d.type === 'ship';
    $('#receipt').innerHTML = `
      <h3>Welcome, Wise Member!</h3>
      <p class="sub">Your ${esc(data.tier)} box is set up. Your card is saved and charged automatically each box, so there's no need to reorder.</p>
      <div class="receipt-code"><div class="label">Subscription</div><div class="value">${esc(data.subscriptionId)}</div></div>
      <div class="receipt-row"><span>Box</span><span>${esc(data.tier)} · ${esc(data.frequency)}</span></div>
      <div class="receipt-row"><span>Regular price</span><span>${money(data.regular)}</span></div>
      <div class="receipt-row"><span>Member discount (${data.discountPercent}% × ${money(data.regular)})</span><span>−${money(data.discount)}</span></div>
      ${data.extra ? `<div class="receipt-row"><span>Pumpkin Spice / Acai bags</span><span>+${money(data.extra)}</span></div>` : ''}
      ${shipped ? `<div class="receipt-row"><span>Shipping</span><span>${data.shipping ? money(data.shipping) : 'Free'}</span></div>` : ''}
      <div class="receipt-row"><span><b>Price</b></span><span><b>${money(data.price)} per box</b></span></div>
      <div class="receipt-row"><span><b>Paid today</b></span><span><b>${money(data.prepaidTotal)}</b> (${esc(String(data.prepaidBoxes))} boxes)</span></div>
      <div class="receipt-row"><span>Automatic charges start</span><span>${esc(S.formatDate(data.renewalStart))}</span></div>
      <div class="receipt-row"><span>Card</span><span>${esc(data.card)}</span></div>
      <hr class="receipt-rule">
      ${shipped ? `
        <div class="receipt-row"><span>First ship date</span><span>${esc(S.formatDate(d.date))}</span></div>
        <p class="sub">${esc(d.arrival)} by ${esc(d.carrier)}, depending on distance from San Diego.</p>
        <div class="receipt-row"><span>Ship to</span><span>${esc(d.name)}<br>${esc(d.address)}</span></div>
        <hr class="receipt-rule">
        <p class="sub">To change your address or box, email ${esc(CFG.business.email)}.</p>` : `
        <div class="receipt-row"><span>First pickup</span><span>${esc(d.window)}</span></div>
        <div class="receipt-row"><span>Market</span><span>${esc(d.market)}</span></div>
        <p class="sub">${esc(d.address)}</p>
        <hr class="receipt-rule">
        <p class="sub">Not picked up within ${hold} weeks? It's discarded and not refunded. To change your box, email ${esc(CFG.business.email)}.</p>`}
      <p class="sub">Cancel anytime at <a href="${esc(data.manageUrl)}">${esc(data.manageUrl)}</a>. Cancel before ${esc(data.refundDeadline)} for a full refund of today's payment; after that your prepaid boxes are still made and nothing more is charged.</p>
      <p class="sub">${data.emailSent ? 'We\'ve emailed you these terms.' : 'Please print or save this page. It has your membership terms.'}</p>
      <div class="receipt-terms"><strong>The terms you agreed to:</strong> ${esc(data.termsText)}</div>
      ${newsletterOffer(customer)}
      ${actions}`;
  } else {
    const o = data.order;
    const ship = o.type === 'ship';
    const m = o.market && market(o.market.id);
    $('#receipt').innerHTML = `
      <h3>Order confirmed!</h3>
      <p class="sub">${data.paymentStatus === 'HELD' ? `Your card is on hold and charged at the deadline, ${esc(S.formatCutoff(o.deadline))}.` : 'Paid online.'}</p>
      <div class="receipt-code"><div class="label">Order code</div><div class="value">${esc(o.reference)}</div></div>
      ${o.items.map((i) => `<div class="receipt-row"><span>${i.qty} × ${esc(i.size)} ${esc(i.name)}</span></div>`).join('')}
      ${ship ? `<div class="receipt-row"><span>Shipping</span><span>${o.shipping ? money(o.shipping) : 'Free'}</span></div>` : ''}
      <div class="receipt-row"><span><b>Total</b></span><span><b>${money(o.total)}</b></span></div>
      <div class="receipt-row"><span>Payment</span><span>${esc(PAY_TEXT[data.paymentStatus] || data.paymentStatus.replace(/_/g, ' ').toLowerCase())}</span></div>
      <hr class="receipt-rule">
      ${ship ? `
        <div class="receipt-row"><span>Ships</span><span>${esc(S.formatDate(o.date))} morning</span></div>
        <div class="receipt-row"><span>Ship to</span><span>${esc(o.customer.name)}</span></div>
        <p class="sub">${esc(addressText(o.address))}</p>
        <div class="receipt-row"><span>Arrives</span><span>${esc(arrivalText(o.date, CFG.shipping).replace('Arrives about ', 'about '))}</span></div>
        <p class="sub">${esc(CFG.shipping.carrier)}, ${esc(arrivalRange(CFG.shipping))} after it ships, depending on distance from San Diego.</p>` : `
        <div class="receipt-row"><span>Pickup</span><span>${esc(S.formatDate(o.date))}${m ? `, ${marketWindow(m)}` : ''}</span></div>
        <div class="receipt-row"><span>Market</span><span>${esc(o.market ? o.market.name : '')}</span></div>
        <p class="sub">${esc(o.market ? o.market.address : '')}</p>
        <p class="sub">Can't make it? Pick up at any of our markets within ${hold} weeks. After that it's discarded and not refunded.</p>`}
      <hr class="receipt-rule">
      <p class="receipt-manage"><a class="btn btn-ghost btn-sm" href="${esc(data.manageUrl)}">Change my order</a></p>
      <p class="sub">You can change or cancel until ${esc(S.formatCutoff(o.deadline))}. Keep your order code <b>${esc(o.reference)}</b>. You'll need it with your email.</p>
      ${data.receiptUrl ? `<p class="sub"><a href="${esc(data.receiptUrl)}" target="_blank" rel="noopener">View your Square receipt</a></p>` : ''}
      ${newsletterOffer(customer)}
      ${actions}`;
  }
  $('#receiptWrap').scrollIntoView({ behavior: 'smooth' });
}

// Print only the receipt (see "@media print" in site.css).
function printReceipt() {
  document.body.classList.add('printing-receipt');
  const done = () => { document.body.classList.remove('printing-receipt'); window.removeEventListener('afterprint', done); };
  window.addEventListener('afterprint', done);
  window.print();
  setTimeout(done, 1000); // browsers without afterprint
}

// =====================================================================
// POLICIES SECTION
// =====================================================================
function renderPolicies() {
  const hold = CFG.business.holdWeeks;
  const sh = CFG.shipping;
  const cards = [
    ['Order by Monday 6 AM', 'We buy ingredients Monday and bake Wednesday, so orders close every Monday at 6:00 AM California time. Later orders go into the next week.'],
    ['Change your mind?', 'Use the "Change my order" link on your confirmation to change bags, date, address or cancel until the Monday 6 AM deadline. Cards are held and only charged at the deadline.'],
    [`${hold}-week pickup window`, `Missed your day? Pick up at any of our markets within ${hold} weeks of your pickup date. After ${hold} weeks, unclaimed granola is discarded and the order is not refunded.`],
    shipOn()
      ? ['Shipping', `Pick any Thursday up to ${sh.weeksAhead} weeks ahead. That's the day it ships, by ${sh.carrier}. It arrives ${arrivalRange(sh)} later, depending on distance from San Diego. US only. ${money(sh.fee)} shipping, free on orders of ${money(sh.freeOver)} or more.`]
      : ['Pickup only', 'Online orders are picked up at the market you choose.'],
    ['Jars & refills at the market', 'Glass jars and refills are sold in person only, to avoid mix-ups. Bring your clean jar back for a refill. Online orders are bags only.'],
    ['Wise Members', `Your first ${CFG.membership.minCommitMonths} months are paid when you join; after that your box renews automatically at the same price until you cancel online. Pick up Thursday or Friday${shipOn() ? `, or have it shipped Thursday (${money(CFG.shipping.fee)} per box; ${freeShipBoxes() || 'larger'} boxes ship free)` : ''}. Cancel anytime.`]
  ];
  $('#policyGrid').innerHTML = cards.map(([h, p]) => `<div class="policy-card"><h3>${esc(h)}</h3><p>${esc(p)}</p></div>`).join('');
}

// =====================================================================
// START
// =====================================================================
// =====================================================================
// FADE IN ON SCROLL
// Sections and cards fade up as they come into view; cards in a row follow
// each other a moment apart. Skipped when the visitor prefers less motion.
// =====================================================================
const REVEAL = [
  ['.hero-eyebrow, .hero h1, .hero .lede, .hero-ctas, .hero-facts li', ''],
  ['.hero-media', 'reveal-right'],
  ['.section-head', ''],
  ['.timeline li, .market-card, .tier-card, .product-card, .policy-card, .badge, .mo-card', ''],
  ['.band-track', ''],
  ['.how-note, .away-notice, .freq-switch, .club-fine, .limited-callout, .subhead, .subhead-note', ''],
  ['.about-copy', 'reveal-left'],
  ['.about-photos img', 'reveal-right'],
  ['.ceo-grid', ''],
  ['.founder-step, .founder-value, .founder-quote', '']
];

function setupReveal() {
  if (!('IntersectionObserver' in window) || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const io = new IntersectionObserver((entries) => {
    for (const e of entries) {
      if (!e.isIntersecting) continue;
      const el = e.target;
      el.classList.add('in');
      io.unobserve(el);
      // Once it has faded in, hand back to the element's own styles (hover lifts etc.).
      const wait = 800 + (parseInt(el.style.transitionDelay, 10) || 0);
      setTimeout(() => { el.classList.remove('reveal', 'in', 'reveal-left', 'reveal-right'); el.style.transitionDelay = ''; }, wait);
    }
  }, { rootMargin: '0px 0px -8% 0px', threshold: 0.12 });
  for (const [selector, extra] of REVEAL) {
    for (const el of document.querySelectorAll(selector)) {
      if (el.closest('#checkout, .drawer') || el.classList.contains('reveal')) continue;
      // Stagger siblings of the same kind (cards in a grid, timeline steps…)
      const twins = [...el.parentElement.children].filter((c) => c.className === el.className);
      const i = Math.max(0, twins.indexOf(el));
      el.style.transitionDelay = `${Math.min(i, 5) * 80}ms`;
      el.classList.add('reveal');
      if (extra) el.classList.add(extra);
      io.observe(el);
    }
  }
}

async function init() {
  $('#year').textContent = new Date().getFullYear();

  // nav toggle
  const navToggle = $('#navToggle');
  const navLinks = $('#navLinks');
  navToggle.addEventListener('click', () => {
    const open = navLinks.classList.toggle('open');
    navToggle.setAttribute('aria-expanded', String(open));
  });
  navLinks.addEventListener('click', (e) => { if (e.target.closest('a')) navLinks.classList.remove('open'); });

  try {
    const res = await fetch('/api/config');
    CFG = await res.json();
    if (!res.ok) throw new Error(CFG.error || 'config');
  } catch {
    document.body.insertAdjacentHTML('afterbegin', '<p style="background:#FBE9E0;padding:12px;text-align:center;margin:0">The shop couldn\'t load. Please refresh the page.</p>');
    return;
  }

  // First batch (no earlier weeks can be picked) — before anything is drawn.
  S.setFirstBatchMonday(CFG.launch && CFG.launch.firstBatchMonday);
  renderLaunchNote();

  // restore
  state.cart = store.get('wgg.cart', []).filter((l) => item(l.itemId) && CFG.sizes[l.sizeId] && CFG.sizes[l.sizeId].online && item(l.itemId).sizes.includes(l.sizeId));
  const sub = store.get('wgg.sub', {});
  state.subscribe = Boolean(sub.subscribe);
  if (CFG.frequencies.some((f) => f.id === sub.frequency)) state.frequency = sub.frequency;
  const savedCustomer = store.get('wgg.customer', null);
  if (savedCustomer) {
    $('#cName').value = savedCustomer.name || '';
    $('#cEmail').value = savedCustomer.email || '';
    $('#cPhone').value = savedCustomer.phone || '';
  }
  $('#aState').innerHTML = '<option value="">State</option>' + US_STATES.map((st) => `<option>${st}</option>`).join('');
  fillAddress(store.get('wgg.address', null));

  renderDeadline();
  setInterval(renderDeadline, 60 * 1000);
  renderMarkets();
  renderClub();
  renderShop();
  renderPolicies();
  renderNavore();
  renderAllCart();
  setupReveal();
  nlPrompt = initNewsletterPrompt(CFG.newsletter, () => !$('#checkout').hidden || $('#drawer').classList.contains('open'));
  setInterval(refreshConfig, 60 * 1000);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) refreshConfig(); });

  // events
  $('#productGrid').addEventListener('click', onShopClick);
  $('#clubFreq').addEventListener('click', (e) => {
    const b = e.target.closest('[data-freq]');
    if (b) { state.clubView = b.dataset.freq; renderClub(); }
  });
  $('#tierGrid').addEventListener('click', (e) => { const b = e.target.closest('[data-build]'); if (b) buildBox(b.dataset.build); });
  $('#navCartBtn').addEventListener('click', () => { if (nlPrompt) nlPrompt.hideForNow(); openDrawer(); });
  $('#drawerClose').addEventListener('click', closeDrawer);
  $('#drawerBackdrop').addEventListener('click', closeDrawer);
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeDrawer(); });
  $('#drawer').addEventListener('click', onDrawerClick);
  $('#drawer').addEventListener('change', onDrawerChange);

  $('#checkoutForm').addEventListener('change', (e) => {
    if (e.target.name === 'market') { state.marketId = e.target.value; state.date = null; state.calMonth = null; renderCheckout(); }
    if (e.target.id === 'acceptPickup' || e.target.id === 'acceptAutoRenew') { showMsg(''); unlockPaymentSoon(); }
  });
  // Typing details can unlock the payment form (it never loads before they're complete).
  $('#checkoutForm').addEventListener('input', unlockPaymentSoon);
  $('#calendar').addEventListener('click', (e) => {
    const step = e.target.closest('[data-cal-step]');
    if (step) { state.calMonth += Number(step.dataset.calStep); renderCalendar(); return; }
    const b = e.target.closest('[data-date]');
    if (b) { state.date = b.dataset.date; renderCheckout(); }
  });
  $('#quickAdd').addEventListener('click', (e) => {
    const b = e.target.closest('[data-quick]');
    if (!b) return;
    const [itemId, sizeId] = b.dataset.quick.split(':');
    addToCart(itemId, sizeId, 1, { open: false });
    toast(`Added ${CFG.sizes[sizeId].label} ${item(itemId).short}`);
  });
  $('#shipFields').addEventListener('input', () => renderSummary());
  $('#checkoutForm').addEventListener('submit', onPlaceOrder);
  // Checkout summary: change size / quantity of a one-time bag
  $('#checkoutSummary').addEventListener('change', (e) => {
    const sel = e.target.closest('[data-sum-size]');
    if (!sel) return;
    state.cart[Number(sel.dataset.sumSize)].sizeId = sel.value;
    mergeLines(); save(); renderAllCart();
  });
  $('#checkout').addEventListener('click', (e) => {
    const step = e.target.closest('[data-sum-step]');
    if (step) {
      const line = state.cart[Number(step.dataset.sumStep)];
      line.qty = Math.min(20, line.qty + Number(step.dataset.step));
      if (line.qty < 1) state.cart.splice(Number(step.dataset.sumStep), 1);
      save(); renderAllCart();
      return;
    }
    if (e.target.closest('#editBag')) openDrawer();
    if (e.target.closest('#printReceipt')) printReceipt();
    const nlBtn = e.target.closest('#nlJoin');
    if (nlBtn) {
      nlBtn.disabled = true;
      joinNewsletter(nlBtn.dataset.email, 'thank-you', nlBtn.dataset.name)
        .then(() => { $('#nlInline').innerHTML = '<p>You\'re on the list. Thanks!</p>'; })
        .catch((err) => { nlBtn.disabled = false; toast(err.message); });
    }
    if (e.target.closest('#newOrder')) {
      $('#checkout').hidden = true;
      $('#shop').scrollIntoView({ behavior: 'smooth' });
    }
  });

  // If a payment app sent the buyer back here (Cash App on mobile, bank login),
  // reopen checkout so the Square SDK can finish.
  if (state.cart.length && /[?&](transactionId|referenceId)=/.test(window.location.search)) openCheckout();
}

init();
