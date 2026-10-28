// =====================================================================
// order.js — the "Change my order" page (/order).
// Find an order by code + email, then change bags, date, market or
// shipping address, or cancel — until the Monday 6 AM deadline.
// The server (api/my-order.js) decides what's allowed and moves the money.
// =====================================================================

import * as S from './schedule.js';
import { createPaymentForm } from './payments.js';
import { shippingFee, shipDay, SHIP_ID, US_STATES, addressText, weeksFor, arrivalText, arrivalRange } from './shipping.js';

const $ = (sel, root = document) => root.querySelector(sel);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const money = (cents) => '$' + (cents % 100 === 0 ? (cents / 100).toFixed(0) : (cents / 100).toFixed(2));
const DAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

let CFG = null;
let email = '';
let order = null;        // describeOrder() from the server
let rules = null;        // what may change
let cart = [];           // [{ itemId, sizeId, qty }]
let placeId = null;      // market id or 'shipping'
let date = null;
let paymentForm = null;
let paymentFor = 0;      // amount the card form is drawn for
let busy = false;

const item = (id) => CFG.items.find((i) => i.id === id);
const priceOf = (itemId, sizeId) => { const it = item(itemId); return (it.prices && it.prices[sizeId]) ?? CFG.sizes[sizeId].price; };
const isShip = () => placeId === SHIP_ID;
const place = () => (isShip() ? shipDay(CFG.shipping) : CFG.markets.find((m) => m.id === placeId)) || null;
const subtotal = () => cart.reduce((s, l) => s + priceOf(l.itemId, l.sizeId) * l.qty, 0);
const newTotal = () => subtotal() + (isShip() ? shippingFee(subtotal(), CFG.shipping) : 0);
const switching = () => (isShip() ? 'ship' : 'pickup') !== order.type;

function toast(msg) {
  const t = $('#toast');
  t.textContent = msg;
  t.classList.add('show');
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => t.classList.remove('show'), 3000);
}
function msg(el, text) { el.textContent = text; el.classList.toggle('show', Boolean(text)); }

async function api(body) {
  const res = await fetch('/api/my-order', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const out = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error((out.error || 'Something went wrong. Please try again.') + (out.detail && out.detail !== out.error ? ` (${out.detail})` : ''));
  return out;
}

// ---------------------------------------------------------------------
// Find
// ---------------------------------------------------------------------
async function onFind(e) {
  e.preventDefault();
  if (busy) return;
  busy = true;
  $('#findBtn').disabled = true;
  msg($('#findMsg'), '');
  try {
    email = $('#fEmail').value.trim();
    const out = await api({ action: 'find', reference: $('#fRef').value, email });
    load(out.order, out.rules);
  } catch (err) {
    msg($('#findMsg'), err.message);
  } finally {
    busy = false;
    $('#findBtn').disabled = false;
  }
}

function load(o, r) {
  order = o;
  rules = r;
  cart = o.items.filter((i) => i.itemId).map((i) => ({ itemId: i.itemId, sizeId: i.sizeId, qty: i.qty }));
  placeId = o.type === 'ship' ? SHIP_ID : (o.market && o.market.id);
  date = o.date;
  fillAddress(o.address);
  $('#ePhone').value = o.customer.phone || '';
  $('#findForm').hidden = true;
  $('#editor').hidden = false;
  history.replaceState(null, '', `/order?ref=${encodeURIComponent(o.reference)}`);
  render();
}

// ---------------------------------------------------------------------
// Render
// ---------------------------------------------------------------------
const PAY_TEXT = {
  held: (o) => `Card on hold for ${money(o.total)}, charged at the deadline`,
  charged: (o) => `Paid ${money(o.total)}`,
  due: (o) => `Pay ${money(o.total)} at pickup`
};

function render() {
  $('#eTitle').textContent = `Order ${order.reference}`;
  const deadline = order.deadline ? S.formatCutoff(order.deadline) : '';
  $('#eStatus').innerHTML = `${esc((PAY_TEXT[order.pay] || (() => ''))(order))}` +
    (rules.canEdit ? ` · Changes open until <b>${esc(deadline)}</b>` : '');
  msg($('#lockedMsg'), rules.canEdit ? '' : rules.why);
  $('#editForm').classList.toggle('locked', !rules.canEdit);
  $('#saveBtn').hidden = !rules.canEdit;
  $('#cancelBtn').hidden = !rules.canCancel;

  renderLines();
  renderPlaces();
  renderDates();
  $('#eShipStep').hidden = !isShip();
  $('#saveNum').textContent = isShip() ? '4' : '3';
  renderSummary();
  renderDiff();
}

function renderLines() {
  const can = rules.canChangeItems;
  $('#eLines').innerHTML = cart.length ? cart.map((l, i) => `
    <div class="line">
      <div>
        <div class="line-title">${esc(CFG.sizes[l.sizeId].label)} · ${esc(item(l.itemId).short)}</div>
      </div>
      <div class="line-right">
        <div class="line-price">${money(priceOf(l.itemId, l.sizeId) * l.qty)}</div>
        ${can ? `
          <div class="qty-stepper">
            <button type="button" class="qty-btn" data-step="-1" data-i="${i}" aria-label="Fewer">−</button>
            <span class="qty-value">${l.qty}</span>
            <button type="button" class="qty-btn" data-step="1" data-i="${i}" aria-label="More">+</button>
          </div>
          <button type="button" class="link-btn" data-remove="${i}">Remove</button>` : `<span class="qty-value">× ${l.qty}</span>`}
      </div>
    </div>`).join('') : '<p class="drawer-empty">No bags. Add one below, or cancel the order.</p>';

  if (!can) {
    $('#eAdd').innerHTML = '';
    $('#itemsHelp').textContent = rules.canEdit
      ? 'This order was paid right away, so bags can\'t be changed online. You can still change the date or address, or cancel for a full refund.'
      : '';
    return;
  }
  const sizes = Object.entries(CFG.sizes).filter(([, s]) => s.online);
  const opts = [];
  for (const it of CFG.items.filter((i) => !i.subscriberOnly)) {
    for (const [sizeId, s] of sizes) {
      if (it.sizes.includes(sizeId)) opts.push(`<option value="${it.id}:${sizeId}">${esc(s.label)} · ${esc(it.short)}, ${money(priceOf(it.id, sizeId))}</option>`);
    }
  }
  $('#eAdd').innerHTML = `
    <label class="visually-hidden" for="addSel">Add a bag</label>
    <select class="select" id="addSel">${opts.join('')}</select>
    <button type="button" class="btn btn-ghost btn-sm" id="addBtn">+ Add</button>`;
  $('#itemsHelp').textContent = '';
}

function choiceHtml(value, title, sub, selected, disabled) {
  return `
    <label class="choice${selected ? ' selected' : ''}${disabled ? ' disabled' : ''}">
      <input type="radio" name="place" value="${esc(value)}" ${selected ? 'checked' : ''} ${disabled ? 'disabled' : ''}>
      <span><strong>${title}</strong><span>${sub}</span></span>
    </label>`;
}

function renderPlaces() {
  const sameTypeOnly = !rules.canSwitchDelivery;
  const markets = CFG.markets.map((m) => choiceHtml(m.id, `${DAY_NAMES[m.weekday]} · ${esc(m.name)}`,
    `${S.formatHour(m.startHour)}–${S.formatHour(m.endHour)} · ${esc(m.address)}`,
    placeId === m.id, !rules.canEdit || (sameTypeOnly && order.type !== 'pickup')));
  const ship = CFG.features.shipping
    ? choiceHtml(SHIP_ID, `${DAY_NAMES[CFG.shipping.weekday]} · Ship to me`,
      `Arrives ${esc(arrivalRange(CFG.shipping))} after it ships · ${money(CFG.shipping.fee)}, free over ${money(CFG.shipping.freeOver)}`,
      isShip(), !rules.canEdit || (sameTypeOnly && order.type !== 'ship'))
    : '';
  $('#ePlaces').innerHTML = markets.join('') + ship;
  $('#placeHelp').textContent = rules.canEdit && sameTypeOnly
    ? 'Paid orders can\'t switch between pickup and shipping. Cancel for a full refund and reorder instead.'
    : rules.canEdit && switching()
      ? 'Switching between pickup and shipping makes a new order code. You\'ll enter your card again, and your old hold is released.'
      : '';
}

function renderDates() {
  const p = place();
  $('#eDateLabel').textContent = isShip() ? `Ship date (Thursday morning, arrives ${arrivalRange(CFG.shipping)} later)` : 'Pickup date';
  if (!p) { $('#eDate').innerHTML = ''; return; }
  const slots = S.pickupDates(p, new Date(), weeksFor(p, CFG.business), CFG.closures || []);
  if (date && !slots.some((s) => s.date === date)) {
    // The current date stays selectable even if it's this week (its deadline is what counts).
    if (date === order.date && (isShip() ? 'ship' : 'pickup') === order.type && (isShip() || placeId === (order.market && order.market.id))) {
      slots.unshift({ date, orderBy: order.deadline });
    } else {
      date = null;
    }
  }
  if (!date && slots[0]) date = slots[0].date;
  $('#eDate').innerHTML = slots.map((s) => `<option value="${s.date}" ${s.date === date ? 'selected' : ''}>${esc(S.formatDate(s.date))}</option>`).join('');
  $('#eDate').disabled = !rules.canEdit;
}

function renderSummary() {
  const fee = isShip() ? shippingFee(subtotal(), CFG.shipping) : 0;
  const p = place();
  const a = readAddress();
  $('#eSummary').innerHTML = `
    <h3>${rules.canEdit ? 'After your changes' : 'Your order'}</h3>
    ${cart.map((l) => `<div class="summary-line"><span>${l.qty} × ${esc(CFG.sizes[l.sizeId].label)} · ${esc(item(l.itemId).short)}</span><span>${money(priceOf(l.itemId, l.sizeId) * l.qty)}</span></div>`).join('')}
    ${isShip() ? `<div class="summary-line"><span>Shipping</span><span>${fee ? money(fee) : 'Free'}</span></div>` : ''}
    <div class="summary-line total"><span>Total</span><span>${money(newTotal())}</span></div>
    <div class="summary-pickup">
      ${isShip()
        ? `<strong>Shipping</strong>${date ? `Ships ${esc(S.formatDate(date))} morning<br>${esc(arrivalText(date, CFG.shipping))}` : ''}${a.line1 ? `<br>${esc(addressText(a))}` : ''}`
        : `<strong>Market pickup</strong>${p ? `${esc(p.name)}<br>${esc(p.address)}` : ''}${date && p ? `<br>${esc(S.formatDate(date))}, ${S.formatHour(p.startHour)}–${S.formatHour(p.endHour)}` : ''}`}
    </div>`;
}

// How the money changes, and whether a card is needed.
function amountToPay() {
  if (!rules.canEdit) return 0;
  if (switching()) return newTotal();
  if (order.pay === 'held') return Math.max(0, newTotal() - order.total);
  return 0;
}

async function renderDiff() {
  const el = $('#eDiff');
  if (!rules.canEdit) { el.innerHTML = ''; await drawCard(0); return; }
  const diff = newTotal() - order.total;
  const pay = amountToPay();
  let text;
  if (switching()) text = `New order total <b>${money(newTotal())}</b>. Enter your card below. Your current ${order.pay === 'held' ? 'hold' : 'reservation'} is released.`;
  else if (diff === 0) text = 'No price change.';
  else if (order.pay === 'held') text = diff > 0 ? `You'll pay <b>${money(diff)} more</b>. Enter a card below for the extra.` : `Your hold goes down by <b>${money(-diff)}</b>. You're only charged the new total at the deadline.`;
  else if (order.pay === 'due') text = `New total <b>${money(newTotal())}</b>, paid at pickup.`;
  else text = '';
  el.innerHTML = text ? `<p>${text}</p>` : '';
  await drawCard(pay);
}

// Square card form, only when a payment is needed.
async function drawCard(amount) {
  const area = $('#paymentArea');
  $('#sandboxNote').hidden = !(amount > 0 && CFG.square.environment === 'sandbox');
  if (amount <= 0) {
    if (paymentForm) { await paymentForm.destroy(); paymentForm = null; }
    area.innerHTML = '';
    paymentFor = 0;
    return;
  }
  if (paymentForm && paymentFor === amount) return;
  if (paymentForm) { await paymentForm.destroy(); paymentForm = null; }
  paymentFor = amount;
  try {
    paymentForm = await createPaymentForm({
      square: CFG.square, methods: ['card'], amountCents: amount, container: area,
      onToken: () => {}, onMethodChange: () => {}
    });
  } catch (err) {
    area.innerHTML = `<p class="pay-unavailable">${esc(err.message)}</p>`;
  }
}

// ---------------------------------------------------------------------
// Address
// ---------------------------------------------------------------------
function readAddress() {
  return { line1: $('#aLine1').value.trim(), line2: $('#aLine2').value.trim(), city: $('#aCity').value.trim(), state: $('#aState').value, zip: $('#aZip').value.trim() };
}
function fillAddress(a) {
  if (!a) return;
  $('#aLine1').value = a.line1 || '';
  $('#aLine2').value = a.line2 || '';
  $('#aCity').value = a.city || '';
  $('#aState').value = a.state || '';
  $('#aZip').value = a.zip || '';
}

// ---------------------------------------------------------------------
// Save / cancel
// ---------------------------------------------------------------------
async function onSave(e) {
  e.preventDefault();
  if (busy || !rules.canEdit) return;
  const m = $('#editMsg');
  msg(m, '');
  if (!cart.length) return msg(m, 'Add at least one bag, or cancel the order below.');
  if (!date) return msg(m, 'Please pick a date.');
  busy = true;
  const btn = $('#saveBtn');
  btn.disabled = true;
  btn.textContent = 'Saving…';
  try {
    const body = {
      action: 'update', orderId: order.id, email, cart, phone: $('#ePhone').value.trim(),
      delivery: isShip() ? 'ship' : 'pickup',
      marketId: isShip() ? null : placeId,
      pickupDate: isShip() ? null : date,
      shipDate: isShip() ? date : null,
      address: isShip() ? readAddress() : null
    };
    if (amountToPay() > 0) {
      if (!paymentForm) throw new Error('The card form is still loading.');
      const { token, method } = await paymentForm.tokenize();
      body.sourceId = token;
      body.method = method;
    }
    let out = await api(body);
    if (out.needsPayment) throw new Error(`Please enter a card for ${money(out.needsPayment)}.`);
    const replaced = out.replaced;
    load(out.order, out.rules);
    toast('Saved');
    msg($('#lockedMsg'), '');
    if (replaced) {
      $('#eDiff').innerHTML = `<p>Saved. Your new order code is <b>${esc(out.order.reference)}</b> (order ${esc(replaced)} was canceled and its hold released).</p>`;
    } else {
      $('#eDiff').innerHTML = '<p>Saved. ✓</p>';
    }
  } catch (err) {
    msg(m, err.message);
  } finally {
    busy = false;
    btn.disabled = false;
    btn.textContent = 'Save changes';
  }
}

async function onCancel() {
  if (busy) return;
  const refund = order.pay === 'charged' ? ' You\'ll get a full refund (5–10 business days).' : order.pay === 'held' ? ' Your card hold is released, so you won\'t be charged.' : '';
  if (!confirm(`Cancel order ${order.reference}?${refund}`)) return;
  busy = true;
  try {
    const out = await api({ action: 'cancel', orderId: order.id, email });
    order = out.order;
    rules = out.rules;
    render();
    msg($('#lockedMsg'), out.refunded ? 'Order canceled. Your refund is on its way (5–10 business days).' : 'Order canceled. You won\'t be charged.');
  } catch (err) {
    msg($('#editMsg'), err.message);
  } finally {
    busy = false;
  }
}

// ---------------------------------------------------------------------
// Start
// ---------------------------------------------------------------------
async function init() {
  try {
    const res = await fetch('/api/config', { cache: 'no-store' });
    CFG = await res.json();
    if (!res.ok) throw new Error();
  } catch {
    msg($('#findMsg'), 'The page couldn\'t load. Please refresh.');
    return;
  }
  $('#aState').innerHTML = '<option value="">State</option>' + US_STATES.map((st) => `<option>${st}</option>`).join('');

  const ref = new URLSearchParams(location.search).get('ref');
  if (ref) $('#fRef').value = ref;
  try {
    const saved = JSON.parse(localStorage.getItem('wgg.customer') || 'null');
    if (saved && saved.email) $('#fEmail').value = saved.email;
  } catch { /* private mode */ }

  $('#findForm').addEventListener('submit', onFind);
  $('#otherOrder').addEventListener('click', () => { $('#editor').hidden = true; $('#findForm').hidden = false; });
  $('#editForm').addEventListener('submit', onSave);
  $('#cancelBtn').addEventListener('click', onCancel);

  $('#eLines').addEventListener('click', (e) => {
    const step = e.target.closest('[data-step]');
    if (step) {
      const l = cart[Number(step.dataset.i)];
      l.qty = Math.min(20, Math.max(1, l.qty + Number(step.dataset.step)));
    }
    const rm = e.target.closest('[data-remove]');
    if (rm) cart.splice(Number(rm.dataset.remove), 1);
    if (step || rm) { renderLines(); renderSummary(); renderDiff(); }
  });
  $('#eAdd').addEventListener('click', (e) => {
    if (!e.target.closest('#addBtn')) return;
    const [itemId, sizeId] = $('#addSel').value.split(':');
    const line = cart.find((l) => l.itemId === itemId && l.sizeId === sizeId);
    if (line) line.qty = Math.min(20, line.qty + 1); else cart.push({ itemId, sizeId, qty: 1 });
    renderLines(); renderSummary(); renderDiff();
  });
  $('#ePlaces').addEventListener('change', (e) => {
    if (e.target.name !== 'place') return;
    placeId = e.target.value;
    date = null;
    render();
  });
  $('#eDate').addEventListener('change', (e) => { date = e.target.value; renderSummary(); });
  $('#eShipStep').addEventListener('input', () => renderSummary());

  // Opened from the confirmation page with the code and a saved email: look it up right away.
  if (ref && $('#fEmail').value) $('#findBtn').click();
}

init();
