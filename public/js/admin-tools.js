// =====================================================================
// admin-tools.js — owner tools on the Orders page:
//   • "+ Add an order" (phone / text / walk-up orders -> Square)
//   • "Closed days" (holidays) — add / reopen live
// To remove these tools: delete this file, its import in admin.js,
// and the two panels in admin.html.
// =====================================================================
import * as S from './schedule.js';

const $ = (s, root = document) => root.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const money = (c) => '$' + (c / 100).toFixed(2);
const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const OWNER_WEEKS = 8; // how far ahead the owner can book

export function initTools({ api, toast, reload, getOrders }) {
  let CFG = null;           // public site config (markets, items, sizes)
  let closures = [];        // [{ id, date, market, reason, source }]
  let storage = 'file';

  // ---------- helpers ----------
  // 'shipping' acts like a market for closed days (no shipping that day).
  const shipPlace = () => (CFG.shipping ? { id: 'shipping', name: 'Shipping', weekday: CFG.shipping.weekday } : null);
  const marketById = (id) => (id === 'shipping' ? shipPlace() : CFG.markets.find((m) => m.id === id));
  const priceOf = (itemId, sizeId) => {
    const it = CFG.items.find((i) => i.id === itemId);
    return (it && it.prices && it.prices[sizeId]) ?? CFG.sizes[sizeId].price;
  };
  const showMsg = (el, text) => { el.textContent = text || ''; el.classList.toggle('show', Boolean(text)); };

  // =============== ADD AN ORDER ===============
  function marketOptions() {
    $('#aoMarket').innerHTML = CFG.markets.map((m) => `<option value="${m.id}">${DAYS[m.weekday]} · ${esc(m.name)}</option>`).join('');
  }

  function dateOptions() {
    const m = marketById($('#aoMarket').value);
    const today = S.todayInLA();
    const back = (S.weekdayOf(today) - m.weekday + 7) % 7;
    let d = back === 0 ? today : S.addDays(today, 7 - back);
    const prev = $('#aoDate').value;
    const opts = [];
    let firstOpen = null;
    for (let i = 0; i < OWNER_WEEKS; i++, d = S.addDays(d, 7)) {
      const c = S.closureFor(m, d, closures);
      const late = S.isPastCutoff(d);
      if (!c && !late && !firstOpen) firstOpen = d;
      const label = `${S.formatDate(d, { weekday: 'short', month: 'short', day: 'numeric' })}` +
        (c ? ` (closed: ${c.reason})` : late ? ' (after deadline)' : '');
      opts.push(`<option value="${d}" ${c ? 'disabled' : ''} data-late="${late}">${esc(label)}</option>`);
    }
    $('#aoDate').innerHTML = opts.join('');
    const sel = $('#aoDate');
    if (prev && [...sel.options].some((o) => o.value === prev && !o.disabled)) sel.value = prev;
    else if (firstOpen) sel.value = firstOpen;
    lateRow();
  }

  function lateRow() {
    const opt = $('#aoDate').selectedOptions[0];
    const late = opt && opt.dataset.late === 'true';
    $('#aoLateRow').hidden = !late;
    if (!late) $('#aoLate').checked = false;
  }

  function itemRow(itemId = CFG.items[0].id, sizeId = 'bag8', qty = 1) {
    const row = document.createElement('div');
    row.className = 'ao-item';
    row.innerHTML = `
      <select class="select" data-f="item" aria-label="Flavor">
        ${CFG.items.map((i) => `<option value="${i.id}" ${i.id === itemId ? 'selected' : ''}>${esc(i.short)}${i.subscriberOnly ? ' (Member flavor)' : ''}</option>`).join('')}
      </select>
      <select class="select" data-f="size" aria-label="Size"></select>
      <input class="select" data-f="qty" type="number" min="1" max="20" value="${qty}" aria-label="Quantity">
      <span class="ao-line" data-f="line"></span>
      <button type="button" class="icon-btn" data-f="remove" aria-label="Remove item">✕</button>`;
    $('#aoItems').appendChild(row);
    sizeOptions(row, sizeId);
    totals();
  }

  function sizeOptions(row, want) {
    const it = CFG.items.find((i) => i.id === $('[data-f=item]', row).value);
    const sel = $('[data-f=size]', row);
    const cur = want || sel.value;
    sel.innerHTML = it.sizes.map((s) => `<option value="${s}">${esc(CFG.sizes[s].label)}${CFG.sizes[s].online ? '' : ' (in person)'}, ${money(priceOf(it.id, s))}</option>`).join('');
    if (it.sizes.includes(cur)) sel.value = cur;
  }

  function cartFromForm() {
    return [...document.querySelectorAll('.ao-item')].map((row) => ({
      itemId: $('[data-f=item]', row).value,
      sizeId: $('[data-f=size]', row).value,
      qty: Math.max(1, Math.min(20, Number($('[data-f=qty]', row).value) || 1))
    }));
  }

  function totals() {
    let sum = 0;
    document.querySelectorAll('.ao-item').forEach((row) => {
      const line = priceOf($('[data-f=item]', row).value, $('[data-f=size]', row).value) *
        Math.max(1, Math.min(20, Number($('[data-f=qty]', row).value) || 1));
      $('[data-f=line]', row).textContent = money(line);
      sum += line;
    });
    $('#aoTotal').textContent = `Total ${money(sum)}`;
  }

  function resetForm() {
    $('#addOrder').reset();
    $('#aoItems').innerHTML = '';
    itemRow();
    marketOptions();
    dateOptions();
  }

  async function submitOrder(e) {
    e.preventDefault();
    const msg = $('#aoMsg');
    showMsg(msg, '');
    const payment = $('input[name=aoPay]:checked').value;
    const body = {
      action: 'create',
      customer: { name: $('#aoName').value.trim(), email: $('#aoEmail').value.trim(), phone: $('#aoPhone').value.trim() },
      marketId: $('#aoMarket').value,
      pickupDate: $('#aoDate').value,
      allowLate: $('#aoLate').checked,
      cart: cartFromForm(),
      payment,
      paidVia: $('#aoVia').value.trim(),
      note: $('#aoNote').value.trim()
    };
    if (body.customer.name.length < 2) return showMsg(msg, 'Enter the customer\'s name.');
    if (payment === 'other' && !body.paidVia) return showMsg(msg, 'How did they pay? (e.g. Venmo)');
    const btn = $('#aoSubmit');
    btn.disabled = true;
    btn.textContent = 'Saving to Square…';
    try {
      const out = await api('/api/admin-order', body);
      toast(`Order ${out.reference} added: ${money(out.total)}`);
      resetForm();
      reload();
    } catch (err) {
      showMsg(msg, err.message);
    } finally {
      btn.disabled = false;
      btn.textContent = 'Add order';
    }
  }

  // =============== CLOSED DAYS ===============
  function ordersOn(c) {
    const m = c.market === 'all' ? null : marketById(c.market);
    return getOrders().filter((o) => o.pickupDate === c.date && o.fulfillment !== 'CANCELED' &&
      (!m || o.market === m.name)).length;
  }

  function closureFormSetup() {
    $('#clMarket').innerHTML = `<option value="all">All markets</option>` +
      CFG.markets.map((m) => `<option value="${m.id}">${esc(m.name)} (${DAYS[m.weekday]})</option>`).join('') +
      (shipPlace() ? `<option value="shipping">Shipping only (${DAYS[CFG.shipping.weekday]})</option>` : '');
    $('#clDate').min = S.todayInLA();
    $('#clTo').min = S.todayInLA();
  }

  function renderClosures() {
    $('#storageNote').textContent = storage === 'none'
      ? 'Live editing is off on this server: connect Upstash for Redis in Vercel (README → "Closed days"). Days in config/business.js still work.'
      : storage === 'file'
        ? 'Running on your computer: days you add here are saved in data/store.json (only on this computer).'
        : 'Days you add here are saved online and show on the website right away.';

    const short = (d) => S.formatDate(d, { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' });
    $('#closures').innerHTML = closures.length ? `
      <table class="orders">
        <thead><tr><th>Dates</th><th>Market</th><th>Reason</th><th></th></tr></thead>
        <tbody>${groupClosures(closures).map((g) => {
          const n = g.list.reduce((sum, c) => sum + ordersOn(c), 0);
          const m = g.market === 'all' ? null : g.market === 'shipping' ? { name: 'Shipping only' } : marketById(g.market);
          const first = g.list[0].date;
          const last = g.list[g.list.length - 1].date;
          return `<tr>
            <td><b>${esc(first === last ? short(first) : `${short(first)} to ${short(last)}`)}</b>
              ${g.list.length > 1 ? `<br><span class="muted">${g.list.length} days closed</span>` : ''}
              ${n ? `<br><span class="tag due">${n} order${n > 1 ? 's' : ''} on ${g.list.length > 1 ? 'these days' : 'that day'}, contact them</span>` : ''}</td>
            <td>${m ? esc(m.name) : 'All markets'}</td>
            <td>${esc(g.reason)}</td>
            <td>${g.source === 'live'
              ? `<button type="button" class="btn btn-ghost btn-sm" data-reopen="${esc(g.list.map((c) => c.id).join(','))}">${g.list.length > 1 ? 'Reopen all' : 'Reopen'}</button>`
              : '<span class="muted">In config file</span>'}</td>
          </tr>`;
        }).join('')}</tbody>
      </table>` : '<p class="empty">No upcoming closed days.</p>';
  }

  // Days closed together (same market + reason, no more than a week apart) show as one row.
  function groupClosures(list) {
    const groups = [];
    for (const c of [...list].sort((a, b) => a.date.localeCompare(b.date))) {
      const g = groups.find((x) => x.market === c.market && x.reason === c.reason && x.source === c.source &&
        S.addDays(x.list[x.list.length - 1].date, 7) >= c.date);
      if (g) g.list.push(c);
      else groups.push({ market: c.market, reason: c.reason, source: c.source, list: [c] });
    }
    return groups.sort((a, b) => a.list[0].date.localeCompare(b.list[0].date));
  }

  async function loadClosures() {
    const out = await api('/api/closures');
    closures = out.closures;
    storage = out.storage;
    renderClosures();
    if (CFG) dateOptions();
  }

  async function submitClosure(e) {
    e.preventDefault();
    const msg = $('#clMsg');
    showMsg(msg, '');
    const date = $('#clDate').value;
    const to = $('#clTo').value;
    const market = $('#clMarket').value;
    if (!date) return showMsg(msg, 'Pick a date.');
    const range = to && to !== date;
    if (!range) {
      const place = market === 'shipping' ? shipPlace() : market === 'all' ? null : marketById(market);
      const days = place ? [place.weekday] : [...CFG.markets, shipPlace()].filter(Boolean).map((m) => m.weekday);
      if (!days.includes(S.weekdayOf(date))) {
        if (!confirm(`No ${market === 'all' ? 'market' : 'pickup at that market'} is scheduled on ${S.formatDate(date)} anyway. Close it anyway?`)) return;
      }
    }
    try {
      const out = await api('/api/closures', { date, to: range ? to : undefined, market, reason: $('#clReason').value.trim() || 'Closed' });
      closures = out.closures;
      storage = out.storage;
      renderClosures();
      dateOptions();
      const added = closures.filter((c) => c.market === market && c.date >= date && c.date <= (range ? to : date));
      const n = added.reduce((sum, c) => sum + ordersOn(c), 0);
      const what = range ? `${added.length} market day${added.length === 1 ? '' : 's'} closed` : 'Closed';
      toast(n ? `${what}. ${n} existing order${n > 1 ? 's are' : ' is'} on those days. Contact the customer${n > 1 ? 's' : ''}.` : `${what}. Customers can't pick ${range ? 'those days' : 'that day'} now.`);
      $('#addClosure').reset();
    } catch (err) {
      showMsg(msg, err.message);
    }
  }

  async function reopen(idList) {
    const ids = idList.split(',');
    if (!confirm(ids.length > 1 ? `Reopen these ${ids.length} days for orders?` : 'Reopen this day for orders?')) return;
    try {
      const out = await api('/api/closures', ids.length > 1 ? { removeMany: ids } : { remove: ids[0] });
      closures = out.closures;
      renderClosures();
      dateOptions();
      toast('Reopened');
    } catch (err) {
      showMsg($('#clMsg'), err.message);
    }
  }

  // ---------- wire up ----------
  $('#aoMarket').addEventListener('change', dateOptions);
  $('#aoDate').addEventListener('change', lateRow);
  $('#aoAddItem').addEventListener('click', () => itemRow());
  $('#aoItems').addEventListener('change', (e) => {
    const row = e.target.closest('.ao-item');
    if (e.target.dataset.f === 'item') sizeOptions(row);
    totals();
  });
  $('#aoItems').addEventListener('input', totals);
  $('#aoItems').addEventListener('click', (e) => {
    if (e.target.dataset.f !== 'remove') return;
    if (document.querySelectorAll('.ao-item').length > 1) e.target.closest('.ao-item').remove();
    totals();
  });
  $('#aoVia').addEventListener('focus', () => { $('input[name=aoPay][value=other]').checked = true; });
  $('#addOrder').addEventListener('submit', submitOrder);
  $('#addClosure').addEventListener('submit', submitClosure);
  // "Whole week": Monday to Sunday of the week the From date is in.
  $('#clWeek').addEventListener('click', () => {
    const from = $('#clDate').value || S.todayInLA();
    const monday = S.addDays(from, -((S.weekdayOf(from) + 6) % 7));
    $('#clDate').value = monday < S.todayInLA() ? S.todayInLA() : monday;
    $('#clTo').value = S.addDays(monday, 6);
    if (!$('#clReason').value) $('#clReason').value = 'Not at the market this week';
  });
  $('#clDate').addEventListener('change', () => { $('#clTo').min = $('#clDate').value; });
  $('#closures').addEventListener('click', (e) => {
    const b = e.target.closest('[data-reopen]');
    if (b) reopen(b.dataset.reopen);
  });

  return {
    // Called after login: load site config + closed days.
    async refresh() {
      try {
        if (!CFG) {
          const res = await fetch('/api/config', { cache: 'no-store' });
          CFG = await res.json();
          resetForm();
          closureFormSetup();
        }
        await loadClosures();
      } catch (err) {
        showMsg($('#clMsg'), err.message);
      }
    },
    // Called whenever the order list refreshes (updates "N orders that day").
    ordersChanged() { if (CFG) renderClosures(); }
  };
}
