// =====================================================================
// manage.js — "Manage your membership" page (/manage).
// Step 1: email yourself a link. Step 2: the link opens your memberships,
// with a one-click Cancel. No account or password.
// =====================================================================
import { formatDate } from './schedule.js';

const $ = (s) => document.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const money = (c) => '$' + (c / 100).toFixed(2);
const token = new URLSearchParams(location.search).get('t') || '';

async function call(body) {
  const res = await fetch('/api/membership', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const out = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(out.error || 'Something went wrong. Please try again.');
  return out;
}

function msg(el, text, ok = true) {
  el.textContent = text;
  el.classList.toggle('show', Boolean(text));
  el.classList.toggle('ok', ok);
}

function statusText(m) {
  if (m.canceledDate || m.status === 'CANCELED') return 'Cancelled';
  if (m.status === 'PENDING') return 'Prepaid';
  return 'Active';
}

function render(list, email) {
  $('#memberships').hidden = false;
  $('#linkForm').hidden = true;
  if (!list.length) {
    $('#memberList').innerHTML = '<div class="manage-card"><p>No memberships found for this email.</p></div>';
    return;
  }
  $('#memberList').innerHTML = list.map((m) => {
    const cancelled = Boolean(m.canceledDate || m.status === 'CANCELED');
    return `
      <div class="manage-card" data-id="${esc(m.id)}">
        <div class="manage-row"><h2>${esc(m.box)}</h2><span class="tag state">${esc(statusText(m))}</span></div>
        <p>${esc(m.frequency)}${m.price ? ` · ${money(m.price)} per box` : ''}</p>
        ${m.firstPickup ? `<p>First box: ${esc(formatDate(m.firstPickup))}</p>` : ''}
        ${m.prepaidBoxes ? `<p>Prepaid boxes: ${m.prepaidBoxes}</p>` : ''}
        ${!cancelled && m.renewsFrom ? `<p>Automatic renewals ${m.status === 'PENDING' ? 'start' : 'started'}: ${esc(formatDate(m.renewsFrom))}</p>` : ''}
        ${cancelled ? `<p class="muted">Cancelled${m.canceledDate ? ` — last date ${esc(formatDate(m.canceledDate))}` : ''}. You won't be charged again.</p>`
          : `<button type="button" class="btn btn-dark" data-cancel="${esc(m.id)}">Cancel this membership</button>`}
      </div>`;
  }).join('');
  $('#manageHelp').textContent = `Questions or want to change your box? Email ${email}.`;
}

async function load() {
  try {
    const out = await call({ action: 'list', token });
    render(out.memberships, out.email);
  } catch (err) {
    $('#linkForm').hidden = false;
    msg($('#linkMsg'), err.message, false);
  }
}

$('#linkForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const btn = $('#linkBtn');
  btn.disabled = true;
  try {
    const out = await call({ action: 'link', email: $('#mEmail').value });
    msg($('#linkMsg'), out.message, true);
  } catch (err) {
    msg($('#linkMsg'), err.message, false);
  } finally {
    btn.disabled = false;
  }
});

$('#memberList').addEventListener('click', async (e) => {
  const b = e.target.closest('[data-cancel]');
  if (!b) return;
  if (!confirm('Cancel this membership? You won\'t be charged again.')) return;
  b.disabled = true;
  b.textContent = 'Cancelling…';
  try {
    const out = await call({ action: 'cancel', token, subscriptionId: b.dataset.cancel });
    msg($('#manageMsg'), out.message, true);
    load();
  } catch (err) {
    msg($('#manageMsg'), err.message, false);
    b.disabled = false;
    b.textContent = 'Cancel this membership';
  }
});

if (token) load();
