// =====================================================================
// admin-prices.js — Orders page "Prices" panel.
// Change bag prices, Gold Dust, Club discounts and shipping, review the
// changes, then save: Square is updated first, then the website
// (lib/prices.js). Existing Wise Members keep their price unless you tick
// "move existing members".
// =====================================================================

const $ = (s, el = document) => el.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const money = (c) => '$' + (c / 100).toFixed(2);

export function initPrices({ api, toast, onSaved }) {
  let CFG = null;       // public config (sizes, items, tiers, shipping) for labels + contents
  let S = null;         // { current, defaults, updatedAt, storage, members }
  let draft = null;     // what's in the inputs
  let reviewing = false;

  const clone = (o) => JSON.parse(JSON.stringify(o));

  // ---- same math as the server (lib/prices.js) ----
  const tierPrice = (p, t) => {
    const regular = Object.entries(t.contents).reduce((sum, [s, n]) => sum + p.sizes[s] * n, 0);
    return { regular, price: regular - Math.round((regular * p.percents[t.id]) / 100) };
  };
  const planPrice = (p, t, type) => {
    const box = tierPrice(p, t).price;
    return box + (type === 'ship' && box < p.shipping.freeOver ? p.shipping.fee : 0);
  };

  async function refresh() {
    try {
      const [cfgRes, settings] = await Promise.all([fetch('/api/config', { cache: 'no-store' }), api('/api/admin-prices')]);
      CFG = await cfgRes.json();
      S = settings;
      draft = clone(S.current);
      reviewing = false;
      render();
    } catch (err) {
      $('#pricesBody').innerHTML = `<p class="form-msg show">${esc(err.message)}</p>`;
    }
  }

  // ---- what changed ----
  function changes() {
    const out = [];
    const c = S.current;
    for (const [id, v] of Object.entries(draft.sizes)) {
      if (v !== c.sizes[id]) out.push(`${CFG.sizes[id].label}: ${money(c.sizes[id])} → ${money(v)}`);
    }
    for (const [itemId, pr] of Object.entries(draft.items)) {
      for (const [sizeId, v] of Object.entries(pr)) {
        if (v !== c.items[itemId][sizeId]) out.push(`${itemName(itemId)} ${CFG.sizes[sizeId].label}: ${money(c.items[itemId][sizeId])} → ${money(v)}`);
      }
    }
    for (const t of CFG.tiers) {
      if (draft.percents[t.id] !== c.percents[t.id]) out.push(`${t.name} box discount: ${c.percents[t.id]}% → ${draft.percents[t.id]}%`);
    }
    for (const [id, v] of Object.entries(draft.extras || {})) {
      if (v !== c.extras[id]) out.push(`${itemName(id)} extra per member bag: ${money(c.extras[id])} → ${money(v)} (new sign-ups)`);
    }
    if (draft.shipping.fee !== c.shipping.fee) out.push(`Shipping fee: ${money(c.shipping.fee)} → ${money(draft.shipping.fee)}`);
    if (draft.shipping.freeOver !== c.shipping.freeOver) out.push(`Free shipping at: ${money(c.shipping.freeOver)} → ${money(draft.shipping.freeOver)}`);
    return out;
  }

  // Wise Member box + delivery whose Square price changes: [{ label, from, to, members }]
  function planChanges() {
    const out = [];
    for (const t of CFG.tiers) {
      for (const type of CFG.features.shipping ? ['pickup', 'ship'] : ['pickup']) {
        const from = planPrice(S.current, t, type);
        const to = planPrice(draft, t, type);
        if (from !== to) out.push({ label: `${t.name} box, ${type === 'ship' ? 'shipped' : 'pickup'}`, from, to, members: S.members[`${t.id}:${type}`] || 0 });
      }
    }
    return out;
  }

  const itemName = (id) => (CFG.items.find((i) => i.id === id) || {}).short || id;

  // ---- render ----
  function priceInput(path, cents, label) {
    return `<span class="play-input money"><i>$</i><input type="number" min="0.01" step="0.01" inputmode="decimal" value="${(cents / 100).toFixed(2)}" data-price="${path}" aria-label="${esc(label)}"></span>`;
  }

  function render() {
    const el = $('#pricesBody');
    if (reviewing) return renderReview(el);
    const d = draft;
    const def = S.defaults;
    const sizeRows = Object.entries(CFG.sizes).map(([id, s]) => `
      <tr>
        <td>${esc(s.label)} ${s.online ? '' : '<span class="tag state">in person</span>'}</td>
        <td class="muted">${money(def.sizes[id])}</td>
        <td>${priceInput(`sizes.${id}`, d.sizes[id], s.label)}</td>
      </tr>`).join('');
    const itemRows = Object.entries(d.items).flatMap(([itemId, pr]) => Object.entries(pr).map(([sizeId, v]) => `
      <tr>
        <td>${esc(itemName(itemId))} · ${esc(CFG.sizes[sizeId].label)}</td>
        <td class="muted">${money(def.items[itemId][sizeId])}</td>
        <td>${priceInput(`items.${itemId}.${sizeId}`, v, `${itemName(itemId)} ${CFG.sizes[sizeId].label}`)}</td>
      </tr>`)).join('');
    const tierRows = CFG.tiers.map((t) => {
      const tp = tierPrice(d, t);
      const mP = S.members[`${t.id}:pickup`] || 0;
      const mS = S.members[`${t.id}:ship`] || 0;
      return `
        <tr>
          <td>${esc(t.name)} <span class="muted">${esc(Object.entries(t.contents).map(([s, n]) => `${n} × ${CFG.sizes[s].label}`).join(' + '))}</span></td>
          <td><span class="play-input pct"><input type="number" min="0" max="90" step="0.5" value="${d.percents[t.id]}" data-price="percents.${t.id}" aria-label="${esc(t.name)} discount"><i>%</i></span></td>
          <td class="num" data-tier-out="${t.id}">${money(tp.regular)} → <b>${money(tp.price)}</b></td>
          <td class="num" data-tier-ship="${t.id}">${money(planPrice(d, t, 'ship'))}</td>
          <td class="num muted">${mP + mS ? `${mP} pickup · ${mS} ship` : 'none'}</td>
        </tr>`;
    }).join('');

    el.innerHTML = `
      <p class="muted">${S.storage === 'none'
        ? '⚠ Saving prices needs storage on this server (Upstash for Redis on Vercel, see README). You can still look, but Save is off.'
        : S.updatedAt ? `Prices last changed ${esc(new Date(S.updatedAt).toLocaleString())}.` : 'Using the prices from config/products.js.'}
        Saving updates Square first, then the website. Orders already placed keep their prices.</p>
      <div class="price-grid">
        <div>
          <h3>Bags &amp; jars</h3>
          <table class="orders price-table">
            <thead><tr><th>Size</th><th>File</th><th>Price</th></tr></thead>
            <tbody>${sizeRows}${itemRows}</tbody>
          </table>
          <p class="muted small">"File" is the default in config/products.js. Every flavor in a size uses that size's price.</p>
        </div>
        <div>
          <h3>Wise Members discount</h3>
          <table class="orders price-table">
            <thead><tr><th>Box</th><th>Discount</th><th class="num">Box price</th><th class="num">Shipped</th><th class="num">Members</th></tr></thead>
            <tbody>${tierRows}</tbody>
          </table>
          ${Object.keys(d.extras || {}).length ? `
            <h3>Members-only flavors</h3>
            <div class="price-ship">
              ${Object.entries(d.extras).map(([id, v]) => `<label>${esc(itemName(id))}, extra per bag ${priceInput(`extras.${id}`, v, `${itemName(id)} extra per bag`)}</label>`).join('')}
            </div>
            <p class="muted small">Added to a Wise Member box for each bag of that flavor. Changes apply to new sign-ups; current members keep what they signed up for.</p>` : ''}
          <h3>Shipping</h3>
          <div class="price-ship">
            <label>Shipping fee ${priceInput('shipping.fee', d.shipping.fee, 'Shipping fee')}</label>
            <label>Free shipping at ${priceInput('shipping.freeOver', d.shipping.freeOver, 'Free shipping at')}</label>
          </div>
        </div>
      </div>
      <div class="price-actions">
        <span class="muted" id="priceCount"></span>
        <button type="button" class="btn btn-ghost btn-sm" data-price-act="defaults">Fill in config-file prices</button>
        <button type="button" class="btn btn-ghost btn-sm" data-price-act="undo">Undo edits</button>
        <button type="button" class="btn btn-primary btn-sm" data-price-act="review" ${S.storage === 'none' ? 'disabled' : ''}>Review changes</button>
      </div>
      <p class="form-msg" id="priceMsg" role="alert"></p>`;
    updateLive();
  }

  // Live numbers without redrawing the inputs (keeps typing smooth).
  function updateLive() {
    for (const t of CFG.tiers) {
      const tp = tierPrice(draft, t);
      const a = $(`[data-tier-out="${t.id}"]`);
      if (a) a.innerHTML = `${money(tp.regular)} → <b>${money(tp.price)}</b>`;
      const b = $(`[data-tier-ship="${t.id}"]`);
      if (b) b.textContent = money(planPrice(draft, t, 'ship'));
    }
    const n = changes().length;
    const c = $('#priceCount');
    if (c) c.textContent = n ? `${n} change${n === 1 ? '' : 's'} not saved yet` : 'No changes';
    const btn = $('[data-price-act="review"]');
    if (btn) btn.disabled = !n || S.storage === 'none';
  }

  function renderReview(el) {
    const list = changes();
    const plans = planChanges();
    const members = plans.reduce((sum, p) => sum + p.members, 0);
    el.innerHTML = `
      <div class="price-review">
        <h3>Review before saving</h3>
        <ul>${list.map((x) => `<li>${esc(x)}</li>`).join('')}</ul>
        ${plans.length ? `
          <h3>Wise Member box prices in Square</h3>
          <p class="muted small">Square can't change a Member plan's price, so new plans are made at these prices for new sign-ups.</p>
          <ul>${plans.map((p) => `<li>${esc(p.label)}: ${money(p.from)} → <b>${money(p.to)}</b>${p.members ? ` <span class="muted">(${p.members} member${p.members === 1 ? '' : 's'} now)</span>` : ''}</li>`).join('')}</ul>
          <label class="checkbox-row">
            <input type="checkbox" id="moveMembers" ${members ? '' : 'disabled'}>
            <span>Also move existing members on these boxes to the new price from their next charge${members ? ` (${members} member${members === 1 ? '' : 's'})` : ' (none right now)'}. Leave unticked to keep their current price.</span>
          </label>` : ''}
        <div class="price-actions">
          <button type="button" class="btn btn-ghost btn-sm" data-price-act="back">Back to editing</button>
          <button type="button" class="btn btn-primary btn-sm" data-price-act="save">Save &amp; update Square</button>
        </div>
        <p class="form-msg" id="priceMsg" role="alert"></p>
      </div>`;
  }

  async function save(btn) {
    const msg = $('#priceMsg');
    btn.disabled = true;
    btn.textContent = 'Updating Square…';
    try {
      const out = await api('/api/admin-prices', { ...draft, moveMembers: Boolean($('#moveMembers') && $('#moveMembers').checked) });
      S = out;
      draft = clone(S.current);
      reviewing = false;
      render();
      const parts = [];
      if (out.changedProducts) parts.push(`${out.changedProducts} product price${out.changedProducts === 1 ? '' : 's'}`);
      if (out.newClubPlans) parts.push(`${out.newClubPlans} new Member plan${out.newClubPlans === 1 ? '' : 's'}`);
      if (out.moved) parts.push(`${out.moved} member${out.moved === 1 ? '' : 's'} moved`);
      toast(`Prices saved. Website and Square updated${parts.length ? `: ${parts.join(', ')}` : ''}.`);
      if (out.moveErrors && out.moveErrors.length) alert(['Some members could not be moved:', ...out.moveErrors].join('\n'));
      if (onSaved) onSaved();
    } catch (err) {
      msg.textContent = err.message;
      msg.classList.add('show');
      btn.disabled = false;
      btn.textContent = 'Save & update Square';
    }
  }

  // ---- events ----
  const body = $('#pricesBody');
  body.addEventListener('input', (e) => {
    const path = e.target.dataset.price;
    if (!path) return;
    const v = Number(e.target.value);
    if (!Number.isFinite(v) || v < 0) return;
    const parts = path.split('.');
    let o = draft;
    for (const p of parts.slice(0, -1)) o = o[p];
    o[parts[parts.length - 1]] = parts[0] === 'percents' ? v : Math.round(v * 100);
    updateLive();
  });
  body.addEventListener('click', (e) => {
    const act = e.target.closest('[data-price-act]');
    if (!act) return;
    const a = act.dataset.priceAct;
    if (a === 'review') { reviewing = true; render(); }
    if (a === 'back') { reviewing = false; render(); }
    if (a === 'undo') { draft = clone(S.current); render(); }
    if (a === 'defaults') { draft = clone(S.defaults); render(); }
    if (a === 'save') save(act);
  });

  return { refresh };
}
