// =====================================================================
// costs.js — owner Costs page (/costs).
//  1. This week's and next week's orders (and Wise Member boxes) with estimated
//     costs, Square fees and profit.
//  2. A price playground: re-price real orders from any dates, or try a
//     made-up mix of orders. Charts update on the fly. Saved in this
//     browser only — it never changes the website or Square.
// =====================================================================
import * as S from './schedule.js';
import { economics, times, addUp } from './costs-model.js';

const $ = (s) => document.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const money = (c) => (c < 0 ? '−$' : '$') + (Math.abs(c) / 100).toFixed(2);
const pct = (part, whole) => (whole ? `${Math.round((part / whole) * 100)}%` : '-');
const PLAY_KEY = 'wgg.costs.v2';

const local = {
  get(k) { try { return JSON.parse(localStorage.getItem(k) || 'null'); } catch { return null; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* private mode */ } },
  del(k) { try { localStorage.removeItem(k); } catch { /* ignore */ } }
};

let key = '';
try { key = sessionStorage.getItem('wgg.admin') || ''; } catch { /* ignore */ }
let CFG = null;
let DATA = null;
let play = null;        // playground settings
let view = 'total';     // bar chart: 'total' (all orders) or 'each' (per order)

// ---------- login ----------
function showLogin(msg) {
  $('#board').hidden = true;
  $('#logout').hidden = true;
  $('#login').hidden = false;
  const m = $('#loginMsg');
  m.textContent = msg || '';
  m.classList.toggle('show', Boolean(msg));
}

async function load() {
  try {
    const [cfgRes, adminRes] = await Promise.all([fetch('/api/config'), fetch('/api/admin', { headers: { 'x-admin-key': key } })]);
    const body = await adminRes.json().catch(() => ({}));
    if (adminRes.status === 401 || adminRes.status === 503) return showLogin(body.error);
    if (!adminRes.ok) throw new Error(body.error || 'Could not load orders');
    CFG = await cfgRes.json();
    DATA = body;
  } catch (err) {
    return showLogin(err.message);
  }
  $('#login').hidden = true;
  $('#board').hidden = false;
  $('#logout').hidden = false;
  $('#feeText').textContent = `${DATA.costs.squarePct}% + ${DATA.costs.squareFixed}¢ per payment`;
  play = loadPlay();
  renderWeeks();
  renderInputs();
  renderPlay();
}

// ---------- products ----------
// Everything sold online: each bag size of granola, plus Gold Dust.
function products() {
  const gd = CFG.items.find((i) => i.id === 'golddust');
  return [
    ...Object.entries(CFG.sizes).filter(([, s]) => s.online && s.container === 'bag')
      .map(([sizeId, s]) => ({ key: sizeId, sizeId, label: s.label, oz: s.oz, price: s.price })),
    ...(gd ? [{ key: 'golddust', sizeId: 'bag8', label: 'Gold Dust 8 oz', oz: CFG.sizes.bag8.oz, price: gd.prices.bag8 }] : [])
  ];
}
// Pumpkin Spice / Acai bags in a member's box (flavors saved at sign-up).
const specialOf = (mem) => (mem.boxItems || []).filter((i) => i.clubOnly).reduce((n, i) => n + i.qty, 0);
// Average flavor extra per bag at playground prices ($1 by default).
const extraEach = (set) => { const v = Object.values(set.extras || {}); return v.length ? Math.round(v.reduce((a, b) => a + b, 0) / v.length) : 0; };
const tierBags = (t) => Object.values(t.contents).reduce((a, b) => a + b, 0);
const tierOz = (t) => Object.entries(t.contents).reduce((s, [sz, n]) => s + CFG.sizes[sz].oz * n, 0);

// =====================================================================
// 1. REAL ORDERS — this week and next week
// =====================================================================
function addMonths(date, k) {
  const { y, m, d } = S.parseYmd(date);
  const last = new Date(Date.UTC(y, m - 1 + k + 1, 0)).getUTCDate();
  const t = new Date(Date.UTC(y, m - 1 + k, Math.min(d, last)));
  return S.ymd(t.getUTCFullYear(), t.getUTCMonth() + 1, t.getUTCDate());
}

// Wise Member boxes billed between two dates (Square bills on the start date, then every cycle).
// Canceled members still count for boxes billed before their cancel date.
// every: false -> at most one box per member (a single week); true -> every billing day.
function clubBoxes(start, end, { every = false } = {}) {
  const out = [];
  for (const mem of DATA.members) {
    if (!['ACTIVE', 'PENDING', 'CANCELED'].includes(mem.status) || !mem.startDate) continue;
    const tier = CFG.tiers.find((t) => t.id === mem.tierId);
    if (!tier) continue;
    const monthly = /month/i.test(mem.frequency);
    const shipped = mem.delivery === 'ship';
    for (let k = 0; k < 400; k++) {
      const d = monthly ? addMonths(mem.startDate, k) : S.addDays(mem.startDate, 14 * k);
      if (d > end || (mem.canceledDate && d >= mem.canceledDate)) break;
      if (d < start) continue;
      out.push({
        mem, tier, date: d,
        // Flavor extras (price above the plan) count as granola sales, not shipping.
        e: economics({
          goods: tier.price + Math.max(0, (mem.price || 0) - (mem.planPrice || mem.price || 0)),
          shipping: (mem.planPrice || mem.price || tier.price) - tier.price,
          oz: tierOz(tier), bags: tierBags(tier), shipped, card: true, special: specialOf(mem)
        }, DATA.costs)
      });
      if (!every) break;
    }
  }
  return out;
}

function weekData() {
  const thisMon = S.bakeMondayFor(S.todayInLA());
  return [['This week', thisMon], ['Next week', S.addDays(thisMon, 7)]].map(([label, mon]) => {
    const sun = S.addDays(mon, 6);
    const orders = DATA.orders
      .filter((o) => o.date && o.date >= mon && o.date <= sun && o.state !== 'CANCELED')
      .map((o) => {
        // Weight from the catalog, else from the size name ("15 oz bag"), else assume 1 lb.
        const ozOf = (i) => i.oz || Number((/([\d.]+)\s*oz/i.exec(i.size || '') || [])[1]) || 0;
        const oz = o.items.reduce((s, i) => s + ozOf(i) * i.qty, 0) || 16;
        const bags = o.items.reduce((s, i) => s + i.qty, 0) || 1;
        return { o, e: economics({ goods: o.subtotal, shipping: o.shipping, oz, bags, shipped: o.type === 'ship', card: o.pay !== 'due' }, DATA.costs) };
      });
    const boxes = clubBoxes(mon, sun);
    return { label, mon, sun, orders, boxes, total: addUp([...orders, ...boxes].map((x) => x.e)) };
  });
}

function renderWeeks() {
  const weeks = weekData();
  const range = (w) => `${S.formatDate(w.mon, { month: 'short', day: 'numeric' })} – ${S.formatDate(w.sun, { month: 'short', day: 'numeric' })}`;
  hbars($('#weekBars'), weeks.map((w) => ({ label: w.label, sub: range(w), e: w.total })));

  $('#weeks').innerHTML = weeks.map((w) => {
    const count = w.orders.length + w.boxes.length;
    const rows = [
      ...w.orders.map(({ o, e }) => `
        <tr>
          <td>${esc(S.formatDate(o.date, { weekday: 'short', month: 'short', day: 'numeric' }))}</td>
          <td><span class="tag kind once">One-time</span> ${esc(o.customer)}<br><span class="muted">${esc(o.reference)}</span></td>
          <td>${o.type === 'ship' ? '<span class="tag ship">Ship</span>' : esc(o.market)}</td>
          <td>${esc(o.items.map((i) => `${i.qty}× ${i.size} ${i.name}`).join(', '))}</td>
          ${money5(e)}
        </tr>`),
      ...w.boxes.map(({ mem, tier, date, e }) => `
        <tr>
          <td>${esc(S.formatDate(date, { weekday: 'short', month: 'short', day: 'numeric' }))}</td>
          <td><span class="tag kind club">Member</span> ${esc(mem.name)}<br><span class="muted">${esc(mem.frequency)}</span></td>
          <td>${mem.delivery === 'ship' ? '<span class="tag ship">Ship</span>' : 'Pickup'}</td>
          <td>${esc(tier.name)} box${(mem.boxItems || []).length ? `<br><span class="muted">${esc(mem.boxItems.map((i) => `${i.qty}× ${i.size} ${i.name}`).join(', '))}</span>` : ''}</td>
          ${money5(e)}
        </tr>`)
    ].join('');
    return `
      <div class="week">
        <div class="week-head">
          <h3>${esc(w.label)} <span class="muted">${esc(range(w))} · ${count} order${count === 1 ? '' : 's'}</span></h3>
          <div class="week-sum">
            <span>Revenue <b>${money(w.total.revenue)}</b></span>
            <span>Costs <b>${money(w.total.costs)}</b></span>
            <span>Square <b>${money(w.total.fees)}</b></span>
            <span>Profit <b class="${w.total.profit < 0 ? 'loss' : ''}">${money(w.total.profit)}</b> ${pct(w.total.profit, w.total.revenue)}</span>
          </div>
        </div>
        ${count ? `
          <div class="table-scroll"><table class="orders cost-table">
            <thead><tr><th>Date</th><th>Customer</th><th>How</th><th>Items</th><th class="num">Charged</th><th class="num">Est. costs</th><th class="num">Square</th><th class="num">Profit</th></tr></thead>
            <tbody>${rows}</tbody>
          </table></div>` : '<p class="empty">No orders yet for this week.</p>'}
      </div>`;
  }).join('');
}

function money5(e) {
  return `<td class="num">${money(e.revenue)}</td><td class="num">${money(e.costs)}</td><td class="num">${money(e.fees)}</td><td class="num ${e.profit < 0 ? 'loss' : ''}">${money(e.profit)}</td>`;
}

// =====================================================================
// 2. PLAYGROUND
// Two tabs, each with its own saved prices, costs and orders:
//   live  — real orders placed between two dates, re-priced at the
//           playground prices (plus Wise Member boxes billed in that time)
//   blank — your real prices, no orders until you add some
// Switching tabs keeps everything; each tab is saved in this browser.
// =====================================================================
const MODES = ['live', 'blank'];
const history = new Map();  // "from|to" -> { orders, truncated } | { loading } | { error }

const s = () => play[play.mode]; // settings of the open tab

function realSettings() {
  return {
    prices: Object.fromEntries(products().map((p) => [p.key, p.price])),
    percents: Object.fromEntries(CFG.tiers.map((t) => [t.id, t.percent])),
    shipFee: CFG.shipping.fee,
    freeOver: CFG.shipping.freeOver,
    extras: Object.fromEntries(CFG.items.filter((i) => i.clubExtra).map((i) => [i.id, i.clubExtra])),
    costs: { ...DATA.costs },
    mix: { regularPickup: 0, regularShip: 0, special: 0, club: Object.fromEntries(CFG.tiers.map((t) => [t.id, { pickup: 0, ship: 0 }])) },
    basket: Object.fromEntries(products().map((p) => [p.key, p.key === 'bag12' ? 1 : 0]))
  };
}

const today = () => S.todayInLA();
const defaultRange = () => ({ from: S.addDays(today(), -14), to: today() });

function freshPlay() {
  return { mode: 'live', live: { ...realSettings(), ...defaultRange() }, blank: realSettings() };
}

// Saved settings + anything new since (a new bag size, a new Wise Member box…)
function mergeSettings(real, saved) {
  if (!saved) return real;
  return {
    ...real, ...saved,
    prices: { ...real.prices, ...saved.prices },
    percents: { ...real.percents, ...saved.percents },
    extras: { ...real.extras, ...saved.extras },
    costs: { ...real.costs, ...saved.costs },
    basket: { ...real.basket, ...saved.basket },
    mix: { ...real.mix, ...saved.mix, club: { ...real.mix.club, ...(saved.mix && saved.mix.club) } }
  };
}

function loadPlay() {
  local.del('wgg.costs.v1'); // older single-tab format
  const fresh = freshPlay();
  const saved = local.get(PLAY_KEY);
  if (!saved) return fresh;
  return {
    mode: MODES.includes(saved.mode) ? saved.mode : 'live',
    live: { ...mergeSettings(fresh.live, saved.live), from: (saved.live && saved.live.from) || fresh.live.from, to: (saved.live && saved.live.to) || fresh.live.to },
    blank: mergeSettings(fresh.blank, saved.blank)
  };
}

const savePlay = () => local.set(PLAY_KEY, play);

// ---------- pricing at playground prices ----------
function playTier(set, t) {
  const regular = Object.entries(t.contents).reduce((sum, [sz, n]) => sum + (set.prices[sz] || 0) * n, 0);
  const price = regular - Math.round((regular * (set.percents[t.id] || 0)) / 100);
  return { regular, price, ship: price >= set.freeOver ? 0 : set.shipFee };
}

// Playground price of one real order line, or null if it isn't sold online (jars, refills…).
function linePrice(set, i) {
  if (i.itemId === 'golddust' || /gold dust/i.test(i.name || '')) return set.prices.golddust ?? null;
  const sizeId = i.sizeId || Object.keys(CFG.sizes).find((k) => CFG.sizes[k].label === i.size);
  return sizeId && set.prices[sizeId] != null ? set.prices[sizeId] : null;
}

const ozOfItem = (i) => i.oz || Number((/([\d.]+)\s*oz/i.exec(i.size || '') || [])[1]) || 0;

// One group of orders, e.g. "One-time · shipped ×4", with totals.
function group(rows, keyName, label, sub) {
  let g = rows.find((r) => r.key === keyName);
  if (!g) { g = { key: keyName, label, sub, n: 0, list: [] }; rows.push(g); }
  return g;
}
function finish(rows) {
  return rows.map((g) => ({ ...g, total: addUp(g.list) }));
}

// ---------- the two scenarios ----------
function blankRows(set) {
  const c = set.costs;
  const rows = [];
  const list = products();
  const goods = list.reduce((sum, p) => sum + (set.prices[p.key] || 0) * (set.basket[p.key] || 0), 0);
  const oz = list.reduce((sum, p) => sum + p.oz * (set.basket[p.key] || 0), 0);
  const bags = list.reduce((sum, p) => sum + (set.basket[p.key] || 0), 0);
  const add = (keyName, label, sub, n, e) => { if (!n) return; const g = group(rows, keyName, label, sub); g.n += n; g.list.push(times(e, n)); };
  if (bags) {
    const basketText = list.filter((p) => set.basket[p.key]).map((p) => `${set.basket[p.key]}× ${p.label}`).join(', ');
    add('rp', 'One-time · pickup', basketText, set.mix.regularPickup, economics({ goods, shipping: 0, oz, bags, shipped: false }, c));
    add('rs', 'One-time · shipped', basketText, set.mix.regularShip, economics({ goods, shipping: goods >= set.freeOver ? 0 : set.shipFee, oz, bags, shipped: true }, c));
  }
  for (const t of CFG.tiers) {
    const m = set.mix.club[t.id] || {};
    const pt = playTier(set, t);
    const base = { goods: pt.price, oz: tierOz(t), bags: tierBags(t) };
    add(`${t.id}p`, `${t.name} box · pickup`, 'Wise Member', m.pickup, economics({ ...base, shipping: 0, shipped: false }, c));
    add(`${t.id}s`, `${t.name} box · shipped`, 'Wise Member', m.ship, economics({ ...base, shipping: pt.ship, shipped: true }, c));
  }
  // Pumpkin Spice / Acai bags inside those Wise Member boxes: +extra each, costlier ingredients,
  // Square's percent fee on the extra (the 30¢ is already counted on the box).
  add('fx', 'Pumpkin Spice / Acai bags', 'Member flavor extra', set.mix.special || 0,
    economics({ goods: extraEach(set), shipping: 0, oz: 0, bags: 0, shipped: false, special: 1, card: false }, c));
  const fx = rows.find((r) => r.key === 'fx');
  if (fx) for (const e of fx.list) { const f = Math.round((e.revenue * c.squarePct) / 100); e.fees += f; e.profit -= f; }
  return finish(rows);
}

function liveRows(set, orders) {
  const c = set.costs;
  const rows = [];
  for (const o of orders) {
    const prices = o.items.map((i) => linePrice(set, i));
    // Lines we can't re-price (jars, refills) keep what the customer actually paid.
    const goods = prices.every((p) => p != null)
      ? o.items.reduce((sum, i, k) => sum + prices[k] * i.qty, 0)
      : o.subtotal;
    const shipped = o.type === 'ship';
    const oz = o.items.reduce((sum, i) => sum + ozOfItem(i) * i.qty, 0) || 16;
    const bags = o.items.reduce((sum, i) => sum + i.qty, 0) || 1;
    const e = economics({ goods, shipping: shipped ? (goods >= set.freeOver ? 0 : set.shipFee) : 0, oz, bags, shipped, card: o.pay !== 'due' }, c);
    const g = shipped ? group(rows, 'rs', 'One-time · shipped', 'Real orders') : group(rows, 'rp', 'One-time · pickup', 'Real orders');
    g.n += 1;
    g.list.push(e);
  }
  // Wise Member boxes billed in the range (up to today — those are real charges).
  const end = set.to < today() ? set.to : today();
  for (const { mem, tier } of clubBoxes(set.from, end, { every: true })) {
    const pt = playTier(set, tier);
    const shipped = mem.delivery === 'ship';
    const g = group(rows, `${tier.id}${shipped ? 's' : 'p'}`, `${tier.name} box · ${shipped ? 'shipped' : 'pickup'}`, 'Wise Member, real billing');
    g.n += 1;
    const special = specialOf(mem);
    g.list.push(economics({ goods: pt.price + special * extraEach(set), shipping: shipped ? pt.ship : 0, oz: tierOz(tier), bags: tierBags(tier), shipped, card: true, special }, c));
  }
  return finish(rows);
}

async function loadHistory(from, to) {
  const k = `${from}|${to}`;
  if (history.has(k)) return;
  history.set(k, { loading: true });
  try {
    const res = await fetch(`/api/admin-history?from=${from}&to=${to}`, { headers: { 'x-admin-key': key } });
    const body = await res.json().catch(() => ({}));
    if (res.status === 401) return showLogin(body.error);
    if (!res.ok) throw new Error(body.error || 'Could not load orders');
    history.set(k, { orders: body.orders, truncated: body.truncated });
  } catch (err) {
    history.set(k, { error: err.message });
  }
  if (play.mode === 'live' && s().from === from && s().to === to) renderPlay();
}

function scenario() {
  const set = s();
  if (play.mode === 'blank') return { rows: blankRows(set) };
  const h = history.get(`${set.from}|${set.to}`);
  if (!h) { loadHistory(set.from, set.to); return { rows: [], status: 'Loading orders…' }; }
  if (h.loading) return { rows: [], status: 'Loading orders…' };
  if (h.error) return { rows: [], status: `⚠ ${h.error}` };
  return { rows: liveRows(set, h.orders), truncated: h.truncated };
}

// ---------- render ----------
function renderModeBar() {
  document.querySelectorAll('[data-mode]').forEach((b) => b.setAttribute('aria-selected', String(b.dataset.mode === play.mode)));
  const live = play.mode === 'live';
  const set = s();
  $('#playRange').innerHTML = live ? `
    <label>From <input type="date" id="rangeFrom" value="${set.from}" max="${today()}"></label>
    <label>To <input type="date" id="rangeTo" value="${set.to}"></label>
    <span class="range-quick">
      <button type="button" class="chip" data-range="7">Last 7 days</button>
      <button type="button" class="chip" data-range="14">Last 2 weeks</button>
      <button type="button" class="chip" data-range="30">Last 30 days</button>
      <button type="button" class="chip" data-range="90">Last 90 days</button>
    </span>` : '<span class="muted">Your real prices with no orders yet. Add orders under “Orders to try”.</span>';
  $('#reset').textContent = live ? 'Reset prices & costs to live' : 'Reset to my real prices, no orders';
  $('#modeNote').textContent = live
    ? 'Real orders placed in these dates, re-priced with the prices below. Change any price or cost to see what those same orders would have made.'
    : 'Try a made-up week: set how many orders of each kind, and play with prices and costs.';
  $('#mixLegend').textContent = live ? 'Orders in these dates' : 'Orders to try';
}

function renderPlay() {
  const { rows, status, truncated } = scenario();
  const total = addUp(rows.map((r) => r.total));
  const orders = rows.reduce((sum, r) => sum + r.n, 0);
  const set = s();
  const when = play.mode === 'live'
    ? ` · ${S.formatDate(set.from, { month: 'short', day: 'numeric' })} – ${S.formatDate(set.to, { month: 'short', day: 'numeric' })}`
    : '';

  $('#kpis').innerHTML = `
    <div class="kpi"><span>Revenue</span><b>${money(total.revenue)}</b><small>${status ? esc(status) : `${orders} order${orders === 1 ? '' : 's'}${when}`}</small></div>
    <div class="kpi"><span><i class="sw s1"></i>Costs</span><b>${money(total.costs)}</b><small>Ingredients ${money(total.ingredients)} · packing ${money(total.packaging)} · labels ${money(total.label)}</small></div>
    <div class="kpi"><span><i class="sw s2"></i>Square fees</span><b>${money(total.fees)}</b><small>${pct(total.fees, total.revenue)} of revenue</small></div>
    <div class="kpi"><span><i class="sw s3"></i>Net profit</span><b class="${total.profit < 0 ? 'loss' : ''}">${money(total.profit)}</b><small>${total.profit < 0 ? '⚠ Losing money' : `${pct(total.profit, total.revenue)} margin`}</small></div>`;

  const perOrder = (t, n) => Object.fromEntries(Object.entries(t).map(([k, v]) => [k, Math.round(v / n)]));
  hbars($('#typeBars'), rows.map((r) => ({
    label: view === 'total' ? `${r.label} ×${r.n}` : r.label,
    sub: view === 'total' ? r.sub : `${r.sub} · average of ${r.n}`,
    e: view === 'total' ? r.total : perOrder(r.total, r.n)
  })), status || (play.mode === 'live' ? 'No orders were placed in these dates.' : 'Add some orders under “Orders to try”.'));
  donut($('#donut'), total);

  $('#playTable').innerHTML = rows.length ? `
    <table class="orders cost-table">
      <thead><tr><th>Order type</th><th class="num">Count</th><th class="num">Revenue</th><th class="num">Ingredients</th><th class="num">Packing</th><th class="num">Labels</th><th class="num">Square</th><th class="num">Profit</th></tr></thead>
      <tbody>
        ${rows.map((r) => { const e = r.total; return `<tr><td>${esc(r.label)}</td><td class="num">${r.n}</td><td class="num">${money(e.revenue)}</td><td class="num">${money(e.ingredients)}</td><td class="num">${money(e.packaging)}</td><td class="num">${money(e.label)}</td><td class="num">${money(e.fees)}</td><td class="num ${e.profit < 0 ? 'loss' : ''}">${money(e.profit)}</td></tr>`; }).join('')}
        <tr class="total"><td>Total</td><td class="num">${orders}</td><td class="num">${money(total.revenue)}</td><td class="num">${money(total.ingredients)}</td><td class="num">${money(total.packaging)}</td><td class="num">${money(total.label)}</td><td class="num">${money(total.fees)}</td><td class="num">${money(total.profit)}</td></tr>
      </tbody>
    </table>` : '<p class="empty">No orders to show.</p>';

  // Live tab: what's in the date range (read-only). Blank tab: the count steppers.
  if (play.mode === 'live') {
    $('#mixInputs').innerHTML = rows.length
      ? `<ul class="range-list">${rows.map((r) => `<li><span>${esc(r.label)}</span><b>${r.n}</b></li>`).join('')}</ul>
         ${truncated ? '<p class="loss-note">Showing the newest 1,000 orders in these dates. Pick a shorter range for exact totals.</p>' : ''}
         <p class="muted small">Orders count by the day they were placed. Wise Member boxes count on each billing day.</p>`
      : `<p class="muted">${esc(status || 'No orders were placed in these dates.')}</p>`;
  }

  // Live Wise Member box prices next to the % inputs
  for (const t of CFG.tiers) {
    const el = document.querySelector(`[data-boxprice="${t.id}"]`);
    if (!el) continue;
    const pt = playTier(set, t);
    el.textContent = `${money(pt.regular)} → ${money(pt.price)} · ship ${pt.ship ? money(pt.ship) : 'free'}`;
  }
  const bt = $('#basketTotal');
  if (bt) {
    const oneTime = products().reduce((sum, p) => sum + (set.prices[p.key] || 0) * (set.basket[p.key] || 0), 0);
    bt.textContent = `${money(oneTime)} per order · ships ${oneTime >= set.freeOver ? 'free' : `for ${money(set.shipFee)}`}`;
  }
}

// ---------- charts ----------
// Horizontal stacked bars: costs | Square fees | profit. The whole bar is the revenue.
function hbars(el, rows, emptyText = 'No orders to show.') {
  if (!rows.length) { el.innerHTML = `<p class="empty">${esc(emptyText)}</p>`; return; }
  const max = Math.max(1, ...rows.map((r) => Math.max(r.e.revenue, r.e.costs + r.e.fees)));
  el.innerHTML = rows.map((r) => {
    const { costs, fees, profit, revenue } = r.e;
    const seg = (cls, v, name) => (v > 0
      ? `<span class="bar ${cls}" style="width:${(v / max) * 100}%" data-tip="${esc(r.label)}&#10;${name}: ${money(v)} (${pct(v, revenue)} of revenue)"></span>` : '');
    return `
      <div class="hbar-row">
        <div class="hbar-label">${esc(r.label)}${r.sub ? `<small>${esc(r.sub)}</small>` : ''}</div>
        <div class="hbar-track">${seg('s1', costs, 'Costs')}${seg('s2', fees, 'Square fees')}${seg('s3', profit, 'Net profit')}</div>
        <div class="hbar-value">${money(revenue)}<small class="${profit < 0 ? 'loss' : ''}">${profit < 0 ? '⚠ ' : ''}${money(profit)} profit</small></div>
      </div>`;
  }).join('');
}

// Donut: share of revenue that goes to costs, Square and profit.
function donut(el, t) {
  const parts = [['s1', 'Costs', t.costs], ['s2', 'Square fees', t.fees], ['s3', 'Net profit', Math.max(0, t.profit)]];
  const sum = parts.reduce((acc, p) => acc + p[2], 0);
  if (!sum) { el.innerHTML = '<p class="empty">No orders to show.</p>'; return; }
  const R = 70;
  const C = 2 * Math.PI * R;
  const GAP = parts.filter((p) => p[2] > 0).length > 1 ? 2 : 0; // surface gap between slices
  let offset = 0;
  const arcs = parts.map(([cls, name, v]) => {
    if (v <= 0) return '';
    const len = (v / sum) * C;
    const arc = `<circle class="arc ${cls}" r="${R}" cx="90" cy="90" stroke-dasharray="${Math.max(0, len - GAP)} ${C}" stroke-dashoffset="${-offset}" data-tip="${name}: ${money(v)} (${pct(v, t.revenue)} of revenue)"></circle>`;
    offset += len;
    return arc;
  }).join('');
  el.innerHTML = `
    <svg viewBox="0 0 180 180" class="donut" role="img" aria-label="Costs ${money(t.costs)}, Square fees ${money(t.fees)}, net profit ${money(t.profit)}">
      <g transform="rotate(-90 90 90)">${arcs}</g>
      <text x="90" y="86" text-anchor="middle" class="donut-big">${t.revenue ? pct(t.profit, t.revenue) : '-'}</text>
      <text x="90" y="106" text-anchor="middle" class="donut-small">profit margin</text>
    </svg>
    <ul class="donut-legend">
      ${parts.map(([cls, name, v]) => `<li><i class="sw ${cls}"></i><span>${name}</span><b>${money(name === 'Net profit' ? t.profit : v)}</b><small>${pct(name === 'Net profit' ? t.profit : v, t.revenue)}</small></li>`).join('')}
      <li class="donut-rev"><span>Revenue</span><b>${money(t.revenue)}</b></li>
    </ul>
    ${t.profit < 0 ? `<p class="loss-note">⚠ Costs and fees are ${money(-t.profit)} more than revenue.</p>` : ''}`;
}

// ---------- inputs (drawn from the open tab's settings) ----------
function numInput(path, value, unit, label, extra = '') {
  const shown = unit === 'money' ? (value / 100).toFixed(2) : value;
  const step = unit === 'money' ? '0.01' : unit === 'pct' ? '0.1' : '1';
  return `
    <label class="play-field">
      <span>${label}</span>
      <span class="play-input ${unit}">
        ${unit === 'money' ? '<i>$</i>' : ''}<input type="number" inputmode="decimal" min="0" step="${step}" value="${shown}" data-path="${path}" data-unit="${unit}">${unit === 'pct' ? '<i>%</i>' : unit === 'oz' ? '<i>oz</i>' : ''}
      </span>
      ${extra}
    </label>`;
}

function count(path, value, label) {
  return `<span class="stepper"><button type="button" data-step="-1" data-for="${path}" aria-label="Fewer: ${esc(label)}">−</button><input type="number" min="0" max="999" step="1" value="${value || 0}" data-path="${path}" data-unit="int" aria-label="${esc(label)}"><button type="button" data-step="1" data-for="${path}" aria-label="More: ${esc(label)}">+</button></span>`;
}

function renderInputs() {
  renderModeBar();
  const set = s();
  const list = products();
  if (play.mode === 'blank') {
    $('#mixInputs').innerHTML = `
      <div class="mix-grid">
        <span></span><span class="mix-col">Pickup</span><span class="mix-col">Shipped</span>
        <span class="mix-name">One-time order</span>
        ${count('mix.regularPickup', set.mix.regularPickup, 'One-time orders picked up')}${count('mix.regularShip', set.mix.regularShip, 'One-time orders shipped')}
        ${CFG.tiers.map((t) => `
          <span class="mix-name">${esc(t.name)} box <small>Member</small></span>
          ${count(`mix.club.${t.id}.pickup`, set.mix.club[t.id].pickup, `${t.name} boxes picked up`)}${count(`mix.club.${t.id}.ship`, set.mix.club[t.id].ship, `${t.name} boxes shipped`)}`).join('')}
      </div>
      <div class="mix-grid mix-special">
        <span class="mix-name">Pumpkin Spice / Acai bags <small>in those Wise Member boxes</small></span>
        ${count('mix.special', set.mix.special || 0, 'Pumpkin Spice or Acai bags in Wise Member boxes')}
      </div>`;
    $('#basketInputs').innerHTML = `
      <h4>A typical one-time order</h4>
      <div class="basket-grid">${list.map((p) => numInput(`basket.${p.key}`, set.basket[p.key] || 0, 'int', esc(p.label))).join('')}</div>
      <p class="muted small" id="basketTotal"></p>`;
  } else {
    $('#basketInputs').innerHTML = '';
  }
  $('#priceInputs').innerHTML = `
    ${list.map((p) => numInput(`prices.${p.key}`, set.prices[p.key], 'money', esc(p.label))).join('')}
    <h4>Member discount</h4>
    ${CFG.tiers.map((t) => numInput(`percents.${t.id}`, set.percents[t.id], 'pct', `${esc(t.name)} box`, `<small class="box-price" data-boxprice="${t.id}"></small>`)).join('')}
    ${Object.keys(set.extras || {}).length ? `<h4>Members-only flavors</h4>${Object.entries(set.extras).map(([id, v]) => numInput(`extras.${id}`, v, 'money', `${esc((CFG.items.find((i) => i.id === id) || {}).short || id)} extra, per bag`)).join('')}` : ''}
    <h4>Shipping</h4>
    ${numInput('shipFee', set.shipFee, 'money', 'Shipping fee')}
    ${numInput('freeOver', set.freeOver, 'money', 'Free shipping at')}`;
  const c = set.costs;
  $('#costInputs').innerHTML = `
    ${numInput('costs.ingredientsPerOz', c.ingredientsPerOz, 'money', 'Ingredients per oz')}
    ${numInput('costs.bagEach', c.bagEach, 'money', 'Bag + label, each')}
    ${numInput('costs.clubFlavorExtra', c.clubFlavorExtra || 0, 'money', 'Pumpkin Spice / Acai extra ingredients, per bag')}
    ${numInput('costs.packingShip', c.packingShip, 'money', 'Mailer + filler, per shipment')}
    ${numInput('costs.labelFirstLb', c.labelFirstLb, 'money', 'USPS label, first lb')}
    ${numInput('costs.labelExtraLb', c.labelExtraLb, 'money', 'USPS label, each extra lb')}
    ${numInput('costs.packageOz', c.packageOz, 'oz', 'Mailer weight')}
    <h4>Square</h4>
    ${numInput('costs.squarePct', c.squarePct, 'pct', 'Card fee')}
    ${numInput('costs.squareFixed', c.squareFixed, 'money', 'Plus per payment')}`;
}

function setPath(path, value) {
  const parts = path.split('.');
  let o = s();
  for (const p of parts.slice(0, -1)) o = o[p];
  o[parts[parts.length - 1]] = value;
}

function readInput(input) {
  const v = Number(input.value);
  if (!Number.isFinite(v) || v < 0) return;
  const unit = input.dataset.unit;
  setPath(input.dataset.path, unit === 'money' ? Math.round(v * 100) : unit === 'int' ? Math.round(v) : v);
  savePlay();
  renderPlay();
}

function setRange(from, to) {
  if (!from || !to) return;
  if (from > to) [from, to] = [to, from];
  play.live.from = from;
  play.live.to = to;
  savePlay();
  renderModeBar();
  renderPlay();
}

// ---------- tooltip ----------
function initTooltip() {
  const tip = $('#tip');
  document.addEventListener('pointermove', (e) => {
    const t = e.target.closest && e.target.closest('[data-tip]');
    if (!t) { tip.hidden = true; return; }
    tip.textContent = t.getAttribute('data-tip');
    tip.hidden = false;
    const x = Math.min(e.clientX + 14, window.innerWidth - tip.offsetWidth - 8);
    tip.style.left = `${x}px`;
    tip.style.top = `${e.clientY + 14}px`;
  });
}

// ---------- start ----------
window.addEventListener('DOMContentLoaded', () => {
  $('#login').addEventListener('submit', (e) => {
    e.preventDefault();
    key = $('#pw').value;
    try { sessionStorage.setItem('wgg.admin', key); } catch { /* ignore */ }
    load();
  });
  $('#logout').addEventListener('click', () => {
    key = '';
    try { sessionStorage.removeItem('wgg.admin'); } catch { /* ignore */ }
    showLogin();
  });
  document.addEventListener('input', (e) => { if (e.target.dataset && e.target.dataset.path) readInput(e.target); });
  document.addEventListener('change', (e) => {
    if (e.target.id === 'rangeFrom' || e.target.id === 'rangeTo') setRange($('#rangeFrom').value, $('#rangeTo').value);
  });
  document.addEventListener('click', (e) => {
    const step = e.target.closest('[data-step][data-for]');
    if (step) {
      const input = document.querySelector(`input[data-path="${step.dataset.for}"]`);
      input.value = Math.max(0, Number(input.value || 0) + Number(step.dataset.step));
      readInput(input);
    }
    const seg = e.target.closest('[data-view]');
    if (seg) {
      view = seg.dataset.view;
      document.querySelectorAll('[data-view]').forEach((b) => b.setAttribute('aria-checked', String(b === seg)));
      renderPlay();
    }
    const mode = e.target.closest('[data-mode]');
    if (mode && mode.dataset.mode !== play.mode) {
      play.mode = mode.dataset.mode;
      savePlay();
      renderInputs();
      renderPlay();
    }
    const range = e.target.closest('[data-range]');
    if (range) setRange(S.addDays(today(), -Number(range.dataset.range)), today());
    if (e.target.closest('#reset')) {
      if (play.mode === 'live') play.live = { ...realSettings(), from: play.live.from, to: play.live.to };
      else play.blank = realSettings();
      savePlay();
      renderInputs();
      renderPlay();
    }
  });
  initTooltip();
  if (key) load(); else showLogin();
});
