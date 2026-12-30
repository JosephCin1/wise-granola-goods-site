// =====================================================================
// admin.js — owner Orders page. Checks Square every 15 seconds.
// The "Add an order" form and "Closed days" panel live in admin-tools.js.
// =====================================================================
import { formatDate, nextCutoff, zonedTimeToDate, addDays, CUTOFF } from './schedule.js';
import { initTools } from './admin-tools.js';
import { initPrices } from './admin-prices.js';

const $ = (s) => document.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const money = (c) => '$' + (c / 100).toFixed(2);
const REFRESH_MS = 15000;

let key = '';
try { key = sessionStorage.getItem('wgg.admin') || ''; } catch { /* ignore */ }
let data = null;
let seen = new Set();
let firstLoad = true;
let timer = null;
let tools = null;
let prices = null;

function toast(msg) {
  const t = $('#toast');
  t.textContent = msg;
  t.classList.add('show');
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => t.classList.remove('show'), 3500);
}

// Calls an owner endpoint with the password. Throws with the server's message.
async function api(path, body) {
  const res = await fetch(path, {
    method: body ? 'POST' : 'GET',
    headers: { 'x-admin-key': key, ...(body ? { 'Content-Type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined
  });
  const out = await res.json().catch(() => ({}));
  if (res.status === 401) { showLogin(out.error); throw new Error(out.error || 'Wrong password.'); }
  if (!res.ok) throw new Error(out.error || `Request failed (${res.status})`);
  return out;
}

// ---- "Placed" picker: which ordering week to show ----
// Orders close every Monday 6 AM. Week 0 = placed since the last Monday 6 AM (the
// batch being ordered now); week 1 = the Monday before that up to last Monday; etc.
const WEEKS_BACK = 12;
let placedWeek = '0';
try { placedWeek = sessionStorage.getItem('wgg.placed') || '0'; } catch { /* ignore */ }

function placedRange(k) {
  const lastMonday = addDays(nextCutoff().monday, -7);       // most recent Monday deadline that has passed
  const startMonday = addDays(lastMonday, -7 * k);
  const endMonday = addDays(startMonday, 7);                  // its deadline = the bake week these orders belong to
  return {
    from: zonedTimeToDate(startMonday, CUTOFF.hour, CUTOFF.minute).toISOString(),
    to: k === 0 ? null : zonedTimeToDate(endMonday, CUTOFF.hour, CUTOFF.minute).toISOString(),
    startMonday,
    bakeMonday: endMonday
  };
}

function placedOptions() {
  const short = (d) => formatDate(d, { month: 'short', day: 'numeric' });
  const opts = [];
  for (let k = 0; k <= WEEKS_BACK; k++) {
    const r = placedRange(k);
    opts.push(`<option value="${k}">${k === 0
      ? `Since Mon, ${short(r.startMonday)} (this week)`
      : `Mon, ${short(r.startMonday)} to Mon, ${short(r.bakeMonday)}${k === 1 ? ' (last week)' : ''}`}</option>`);
  }
  opts.push('<option value="all">Newest 100, any time</option>');
  $('#placedFilter').innerHTML = opts.join('');
  $('#placedFilter').value = [...$('#placedFilter').options].some((o) => o.value === placedWeek) ? placedWeek : '0';
}

function adminUrl() {
  if (placedWeek === 'all') return '/api/admin';
  const r = placedRange(Number(placedWeek));
  return `/api/admin?from=${encodeURIComponent(r.from)}${r.to ? `&to=${encodeURIComponent(r.to)}` : ''}&week=${r.bakeMonday}`;
}

async function load() {
  try {
    const res = await fetch(adminUrl(), { headers: { 'x-admin-key': key } });
    const body = await res.json().catch(() => ({}));
    if (res.status === 401 || res.status === 503) return showLogin(body.error);
    if (!res.ok) throw new Error(body.error || 'Could not load orders');
    data = body;
    // Don't redraw under an open status dropdown (it would close while choosing).
    if (!firstLoad && document.activeElement && document.activeElement.matches('.stage-select')) return;
    $('#live').hidden = false;
    $('#live').classList.remove('stale');
    $('#updated').textContent = new Date().toLocaleTimeString([], { hour: 'numeric', minute: '2-digit', second: '2-digit' });

    const fresh = data.orders.filter((o) => !seen.has(o.id));
    if (!firstLoad && fresh.length) toast(`🎉 ${fresh.length} new order${fresh.length > 1 ? 's' : ''}`);
    if (data.charging && data.charging.charged) toast(`💳 Charged ${data.charging.charged} held card${data.charging.charged > 1 ? 's' : ''} (deadline passed)`);
    if (data.charging && data.charging.failed && data.charging.failed.length) alert(['Some held cards could not be charged:', ...data.charging.failed].join('\n'));
    render(new Set(firstLoad ? [] : fresh.map((o) => o.id)));
    data.orders.forEach((o) => seen.add(o.id));
    firstLoad = false;
  } catch (err) {
    $('#live').classList.add('stale');
    $('#updated').textContent = 'connection problem, retrying';
    if (firstLoad) $('#orders').innerHTML = `<p class="form-msg show">${esc(err.message)}</p>`;
    console.warn(err);
  }
}

function showLogin(msg) {
  clearInterval(timer);
  $('#board').hidden = true;
  $('#login').hidden = false;
  $('#logout').hidden = true;
  $('#live').hidden = true;
  const m = $('#loginMsg');
  m.textContent = msg || '';
  m.classList.toggle('show', Boolean(msg) && key !== '');
}

async function start() {
  $('#login').hidden = true;
  $('#board').hidden = false;
  $('#logout').hidden = false;
  if (!tools) {
    tools = initTools({ api, toast, reload: load, getOrders: () => (data ? data.orders : []) });
    // After a price change, the "Add an order" form needs the new prices too.
    prices = initPrices({ api, toast, onSaved: () => { tools.refresh(); load(); } });
  }
  tools.refresh();
  prices.refresh();
  placedOptions();
  load();
  clearInterval(timer);
  timer = setInterval(load, REFRESH_MS);
}

function fillFilters() {
  const boxes = data.clubBoxes || [];
  const dates = [...new Set([...data.orders.map((o) => o.pickupDate), ...boxes.map((b) => b.date)].filter(Boolean))].sort();
  const markets = [...new Set([...data.orders.map((o) => o.market), ...boxes.map((b) => b.market)].filter(Boolean))].sort();
  const keep = (sel, opts, label) => {
    const cur = sel.value;
    sel.innerHTML = `<option value="">${label}</option>` + opts.map((o) => `<option value="${esc(o.value)}">${esc(o.label)}</option>`).join('');
    if ([...sel.options].some((o) => o.value === cur)) sel.value = cur;
  };
  keep($('#dateFilter'), dates.map((d) => ({ value: d, label: formatDate(d) })), 'All dates');
  keep($('#marketFilter'), markets.map((m) => ({ value: m, label: m })), 'All markets');
}

// "Show" chips above the Orders list. order(o) / box(b) say what belongs in each.
const open = (o) => o.fulfillment !== 'CANCELED' && o.fulfillment !== 'COMPLETED';
const SHOW = [
  { id: 'all', label: 'All', order: () => true, box: () => true },
  { id: 'ship', label: 'To ship', order: (o) => open(o) && o.type === 'ship', box: (b) => b.delivery === 'ship' && b.stage !== 'done' },
  { id: 'pickup', label: 'Not picked up', order: (o) => open(o) && o.type !== 'ship', box: (b) => b.delivery !== 'ship' && b.stage !== 'done' },
  { id: 'unpaid', label: 'Not paid yet', order: (o) => o.fulfillment !== 'CANCELED' && o.pay !== 'charged', box: () => false },
  { id: 'due', label: 'Pay in person', order: (o) => o.fulfillment !== 'CANCELED' && o.pay === 'due', box: () => false },
  { id: 'done', label: 'Done', order: (o) => o.fulfillment === 'COMPLETED', box: (b) => b.stage === 'done' }
];
let showFilter = 'all';
try { showFilter = sessionStorage.getItem('wgg.show') || 'all'; } catch { /* ignore */ }
try { $('#sortOrder').value = sessionStorage.getItem('wgg.sort') || 'newest'; } catch { /* ignore */ }

const PAY_TAG = {
  charged: '<span class="tag paid">Paid</span>',
  held: '<span class="tag held" title="Card authorized. Charged automatically at the Monday 6 AM deadline.">Card on hold</span>',
  due: '<span class="tag due">Pay at pickup</span>'
};

// Bake status: New -> Baking -> Baked & packed can go back and forth.
// Shipped / Picked up is final (it completes the order in Square and charges a held card).
const STAGE_LABEL = { new: 'New', baking: 'Baking', baked: 'Baked & packed' };
const doneLabel = (type) => (type === 'ship' ? 'Shipped' : 'Picked up');

function stageSelect(o) {
  if (o.fulfillment === 'CANCELED') return '<span class="tag state">canceled</span>';
  if (o.fulfillment === 'COMPLETED') return `<span class="tag paid">✓ ${doneLabel(o.type)}</span>`;
  const done = o.type === 'ship' ? 'shipped' : 'picked_up';
  const needsPay = o.pay === 'due';
  return `
    <label class="stage-wrap"><span class="visually-hidden">Status</span>
      <select class="select stage-select stage-${esc(o.stage)}" data-stage-order="${esc(o.id)}">
        ${Object.entries(STAGE_LABEL).map(([v, l]) => `<option value="${v}" ${o.stage === v ? 'selected' : ''}>${l}</option>`).join('')}
        <option value="${done}" ${needsPay ? 'disabled' : ''}>${doneLabel(o.type)} ✓${needsPay ? ' (record payment first)' : ''}</option>
      </select>
    </label>`;
}

// Wise Member boxes: same steps, saved on this site (Square bills them automatically).
function boxStageSelect(b) {
  return `
    <label class="stage-wrap"><span class="visually-hidden">Status</span>
      <select class="select stage-select stage-${esc(b.stage)}" data-stage-box="${esc(b.memberId)}" data-date="${esc(b.date)}">
        ${Object.entries(STAGE_LABEL).map(([v, l]) => `<option value="${v}" ${b.stage === v ? 'selected' : ''}>${l}</option>`).join('')}
        <option value="done" ${b.stage === 'done' ? 'selected' : ''}>${doneLabel(b.delivery)} ✓</option>
      </select>
    </label>`;
}

// Payment buttons + cancel for this order right now.
function actionsFor(o) {
  if (o.fulfillment === 'CANCELED' || o.fulfillment === 'COMPLETED') return '';
  const b = [];
  if (o.pay === 'due') {
    b.push(`<button type="button" class="btn btn-sage btn-sm" data-act="pay-cash" data-id="${esc(o.id)}">Paid cash</button>`);
    b.push(`<button type="button" class="btn btn-ghost btn-sm" data-act="pay-other" data-id="${esc(o.id)}">Paid other…</button>`);
  }
  if (o.pay !== 'charged') b.push(`<button type="button" class="link-btn" data-act="cancel" data-id="${esc(o.id)}">Cancel</button>`);
  return b.length ? `<div class="row-actions">${b.join('')}</div>` : '';
}

function render(newIds = new Set()) {
  fillFilters();
  const date = $('#dateFilter').value;
  const market = $('#marketFilter').value;
  // Sort by pickup / ship day (then when it was ordered): newest first, or oldest first.
  const dir = $('#sortOrder').value === 'oldest' ? 1 : -1;
  const byDate = (da, db, ca = '', cb = '') => dir * ((da || '').localeCompare(db || '') || ca.localeCompare(cb));
  const list = data.orders
    .filter((o) => (!date || o.pickupDate === date) && (!market || o.market === market))
    .sort((a, b) => byDate(a.pickupDate, b.pickupDate, a.createdAt, b.createdAt));
  // Wise Member boxes in the same batch: billed on the Monday that closes the picked week.
  const batch = placedWeek === 'all' ? null : placedRange(Number(placedWeek)).bakeMonday;
  const allBoxes = (data.clubBoxes || [])
    .filter((b) => (!batch || b.billed === batch) && (!date || b.date === date) && (!market || b.market === market))
    .sort((a, b) => byDate(a.date, b.date, a.name, b.name));

  // "Show" chips: what still needs doing. Wise Member boxes are paid by Square automatically.
  const show = SHOW.find((s) => s.id === showFilter) || SHOW[0];
  $('#showChips').innerHTML = SHOW.map((s) => {
    const n = list.filter(s.order).length + allBoxes.filter(s.box).length;
    return `<button type="button" role="radio" aria-checked="${s.id === show.id}" data-show="${s.id}" class="chip${s.id === show.id ? ' on' : ''}">${s.label} <span>${n}</span></button>`;
  }).join('');
  const shown = list.filter(show.order);
  const boxes = allBoxes.filter(show.box);

  $('#envNote').textContent = data.environment === 'sandbox'
    ? 'Sandbox (test) orders. Refreshes every 15 seconds.'
    : 'Live orders. Refreshes every 15 seconds.';

  // What to bake & pack
  const totals = {};
  let oz = 0;
  const add = (i) => {
    const k = `${i.name}, ${i.size}`;
    totals[k] = (totals[k] || 0) + i.qty;
    oz += i.qty * (i.oz || 0);
  };
  for (const o of list) if (o.fulfillment !== 'CANCELED') o.items.forEach(add);
  for (const b of allBoxes) b.items.forEach(add); // Wise Member boxes, including Pumpkin Spice / Acai
  const entries = Object.entries(totals).sort();
  $('#totals').innerHTML = entries.length
    ? `<div class="tot-grid">${entries.map(([k, n]) => `<div class="tot"><b>${n}</b><span>${esc(k)}</span></div>`).join('')}</div>
       <p class="tot-sum">${oz.toFixed(1)} oz total (${(oz / 16).toFixed(1)} lb) for ${list.length} order${list.length === 1 ? '' : 's'}${allBoxes.length ? ` and ${allBoxes.length} Wise Member box${allBoxes.length === 1 ? '' : 'es'}` : ''}</p>`
    : '<p class="empty">No orders for this filter yet.</p>';

  // Orders table
  $('#orderCount').textContent = `(${shown.length})`;
  $('#orders').innerHTML = shown.length ? `
    <table class="orders">
      <thead><tr><th>Pickup / ship</th><th>Customer</th><th>Items</th><th>Total</th><th>Status</th></tr></thead>
      <tbody>
        ${shown.map((o) => `
          <tr class="${newIds.has(o.id) ? 'new' : ''}">
            <td><b>${o.pickupDate ? esc(formatDate(o.pickupDate, { weekday: 'short', month: 'short', day: 'numeric' })) : '-'}</b><br>
                ${o.type === 'ship' ? `<span class="tag ship">Ship</span><br><span class="muted ship-to">${esc(o.customer)}<br>${esc(o.shipTo)}</span>` : `<span class="muted">${esc(o.market)}</span>`}</td>
            <td><span class="tag kind once">One-time</span> ${esc(o.customer)}${o.ownerAdded ? ' <span class="tag state">added by you</span>' : ''}<br><span class="muted">${esc(o.email)} ${esc(o.phone)}</span><br><span class="muted">#${esc(o.reference)}</span></td>
            <td>${o.items.map((i) => `${i.qty} × ${esc(i.size)} ${esc(i.name)}`).join('<br>')}</td>
            <td>${money(o.total)}${o.type === 'ship' ? `<br><span class="muted">incl. ${o.shipping ? money(o.shipping) : 'free'} shipping</span>` : ''}</td>
            <td>${stageSelect(o)}
                ${PAY_TAG[o.pay] || ''}<br>
                <span class="muted">Ordered ${esc(new Date(o.createdAt).toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }))}</span>
                ${actionsFor(o)}</td>
          </tr>`).join('')}
      </tbody>
    </table>` : list.length
      ? `<p class="empty">Nothing here: no orders are "${esc(show.label.toLowerCase())}". 🎉</p>`
      : '<p class="empty">No orders yet. Place a test order on the website, or use "+ Add an order" above. It appears here within 15 seconds.</p>';

  // Wise Member boxes due (pickup or ship day), with flavors and bake status
  $('#boxCount').textContent = `(${boxes.length})`;
  $('#clubBoxes').innerHTML = boxes.length ? `
    <table class="orders">
      <thead><tr><th>Pickup / ship</th><th>Member</th><th>Box</th><th>Price</th><th>Status</th></tr></thead>
      <tbody>
        ${boxes.map((b) => `
          <tr>
            <td><b>${esc(formatDate(b.date, { weekday: 'short', month: 'short', day: 'numeric' }))}</b><br>
                ${b.delivery === 'ship' ? `<span class="tag ship">Ship</span><br><span class="muted ship-to">${esc(b.name)}<br>${esc(b.shipTo)}</span>` : `<span class="muted">${esc(b.market)}</span>`}</td>
            <td><span class="tag kind club">Member</span> ${esc(b.name)}<br><span class="muted">${esc(b.email)}</span></td>
            <td><b>${esc(b.box)} box</b><br>${b.items.length ? b.items.map((i) => `${i.qty} × ${esc(i.size)} ${esc(i.name)}${i.clubOnly ? ' <span class="tag held">Member flavor</span>' : ''}`).join('<br>') : '<span class="muted">Flavors not saved</span>'}</td>
            <td>${b.price ? money(b.price) : ''}<br><span class="tag paid" title="Square charges the member's card on the Monday of this week">Charged by Square</span></td>
            <td>${boxStageSelect(b)}</td>
          </tr>`).join('')}
      </tbody>
    </table>` : '<p class="empty">No Wise Member boxes for this filter.</p>';

  // Wise Members
  $('#memberCount').textContent = `(${data.members.length})`;
  $('#members').innerHTML = data.members.length ? `
    <table class="orders">
      <thead><tr><th>Member</th><th>Box</th><th>Status</th><th>Details</th></tr></thead>
      <tbody>
        ${data.members.map((m) => `
          <tr>
            <td>${esc(m.name)}<br><span class="muted">${esc(m.email)}</span></td>
            <td>${esc(m.box)}${m.price ? ` · ${money(m.price)}` : ''} ${m.delivery === 'ship' ? '<span class="tag ship">Ship</span>' : ''}<br><span class="muted">${esc(m.frequency)}</span>
              ${(m.boxItems || []).length ? `<div class="muted">${m.boxItems.map((i) => `${i.qty} × ${esc(i.size)} ${esc(i.name)}`).join(', ')}</div>` : ''}
              ${m.shipTo ? `<div class="ship-to">Ship to: ${esc(m.shipTo)}</div>` : ''}</td>
            <td><span class="tag state">${esc(m.canceledDate ? 'cancelled' : m.prepaid ? 'prepaid' : (m.status || '').toLowerCase())}</span><br><span class="muted">${m.canceledDate ? `Ends ${esc(m.canceledDate)}` : m.prepaid ? `Boxes from ${esc(m.scheduleStart || '')} · charges from ${esc(m.startDate || '')}` : `Started ${esc(m.startDate || '')}`}</span></td>
            <td class="muted">${esc(m.details)}</td>
          </tr>`).join('')}
      </tbody>
    </table>` : '<p class="empty">No Wise Members yet.</p>';

  if (tools) tools.ordersChanged();
}

// ---- order row buttons ----
async function onOrderAction(e) {
  const btn = e.target.closest('[data-act]');
  if (!btn) return;
  const id = btn.dataset.id;
  const act = btn.dataset.act;
  let body;
  if (act === 'pay-cash') body = { action: 'pay', orderId: id, payment: 'cash' };
  if (act === 'pay-other') {
    const via = prompt('How did they pay? (e.g. Venmo, Zelle)');
    if (!via) return;
    body = { action: 'pay', orderId: id, payment: 'other', paidVia: via };
  }
  if (act === 'cancel') {
    if (!confirm('Cancel this order? Any card hold is released. It will be removed from the list.')) return;
    body = { action: 'status', orderId: id, status: 'canceled' };
  }
  if (!body) return;
  btn.closest('.row-actions').querySelectorAll('button').forEach((b) => { b.disabled = true; });
  btn.textContent = 'Saving…';
  try {
    await api('/api/admin-order', body);
    toast('Saved');
  } catch (err) {
    toast(err.message);
    alert(err.message);
  }
  load();
}

$('#login').addEventListener('submit', (e) => {
  e.preventDefault();
  key = $('#pw').value;
  try { sessionStorage.setItem('wgg.admin', key); } catch { /* ignore */ }
  firstLoad = true;
  seen = new Set();
  start();
});
$('#logout').addEventListener('click', () => {
  key = '';
  try { sessionStorage.removeItem('wgg.admin'); } catch { /* ignore */ }
  showLogin('');
});
$('#dateFilter').addEventListener('change', () => render());
$('#placedFilter').addEventListener('change', () => {
  placedWeek = $('#placedFilter').value;
  try { sessionStorage.setItem('wgg.placed', placedWeek); } catch { /* ignore */ }
  firstLoad = true; // older orders aren't "new" — no pop-up
  $('#orders').innerHTML = '<p class="muted">Loading orders…</p>';
  load();
});
$('#marketFilter').addEventListener('change', () => render());
$('#orders').addEventListener('click', onOrderAction);
$('#nlDownload').addEventListener('click', async () => {
  try {
    const res = await fetch('/api/admin-newsletter', { headers: { 'x-admin-key': key } });
    if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || `Download failed (${res.status})`);
    const url = URL.createObjectURL(await res.blob());
    const a = Object.assign(document.createElement('a'), { href: url, download: 'wise-granola-newsletter.csv' });
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 2000);
  } catch (err) {
    toast(err.message);
  }
});
$('#sortOrder').addEventListener('change', () => {
  try { sessionStorage.setItem('wgg.sort', $('#sortOrder').value); } catch { /* ignore */ }
  render();
});
$('#showChips').addEventListener('click', (e) => {
  const b = e.target.closest('[data-show]');
  if (!b) return;
  showFilter = b.dataset.show;
  try { sessionStorage.setItem('wgg.show', showFilter); } catch { /* ignore */ }
  render();
});

// ---- status dropdowns (orders and Wise Member boxes) ----
async function onStageChange(e) {
  const sel = e.target.closest('[data-stage-order], [data-stage-box]');
  if (!sel) return;
  const v = sel.value;
  let body;
  if (sel.dataset.stageOrder) {
    if ((v === 'shipped' || v === 'picked_up') &&
        !confirm(`Mark this order ${v === 'shipped' ? 'shipped' : 'picked up'}? This is final, and a card on hold is charged now.`)) {
      return render();
    }
    body = { action: 'status', orderId: sel.dataset.stageOrder, status: v };
  } else {
    body = { action: 'club-stage', subscriptionId: sel.dataset.stageBox, date: sel.dataset.date, stage: v };
  }
  sel.disabled = true;
  try {
    await api('/api/admin-order', body);
    toast(`Status: ${sel.options[sel.selectedIndex].text}`);
  } catch (err) {
    toast(err.message);
    alert(err.message);
  }
  load();
}
$('#orders').addEventListener('change', onStageChange);
$('#clubBoxes').addEventListener('change', onStageChange);

if (key) start(); else showLogin('');
