// =====================================================================
// email.js — our own order confirmation email (items, pickup or shipping
// address, and the "Change my order" link). Square still sends its own
// payment receipt; this one is optional.
//
// Off until you add RESEND_API_KEY and EMAIL_FROM (README, "Order emails").
// Uses Resend's REST API with fetch, so there's no package to install.
// A failed email never fails the order — it's only logged.
// =====================================================================

import { BUSINESS, SHIPPING } from '../config/business.js';
import { addressText, arrivalText, arrivalRange } from '../public/js/shipping.js';
import { formatDate, formatCutoff } from '../public/js/schedule.js';
import { pickupWindow } from './orders.js';

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const money = (c) => '$' + (c / 100).toFixed(2);

export function emailEnabled() {
  return Boolean(process.env.RESEND_API_KEY && process.env.EMAIL_FROM);
}

// view: describeOrder() result. kind: 'placed' | 'changed' | 'canceled'
export async function sendOrderEmail(view, { kind = 'placed', manageUrl = '' } = {}) {
  if (!emailEnabled() || !view.customer.email) return false;
  const ship = view.type === 'ship';
  const subject = {
    placed: `Your Wise Granola Goods order ${view.reference}`,
    changed: `Order ${view.reference} updated`,
    canceled: `Order ${view.reference} canceled`
  }[kind];
  const when = ship
    ? `<b>Ships ${esc(formatDate(view.date))}</b> (Thursday morning). ${esc(arrivalText(view.date, SHIPPING))}, ${esc(arrivalRange(SHIPPING))} after it ships, depending on distance from San Diego.<br>Ship to:<br>${esc(view.customer.name)}<br>${esc(addressText(view.address))}`
    : `<b>Pickup ${esc(pickupWindow(view.market, view.date))}</b><br>${esc(view.market.name)}<br>${esc(view.market.address)}`;
  const pay = {
    held: `Your card is on hold for ${money(view.total)} and is charged at the order deadline (${esc(formatCutoff(view.deadline))}).`,
    charged: `Paid ${money(view.total)}.`,
    due: `Please pay ${money(view.total)} when you pick up.`
  }[view.pay] || '';

  const html = kind === 'canceled'
    ? `<p>Hi ${esc(view.customer.name)},</p><p>Your order <b>${esc(view.reference)}</b> is canceled. Any payment hold was released, and any charge was refunded (refunds show in 5–10 business days).</p><p>${esc(BUSINESS.name)}</p>`
    : `<p>Hi ${esc(view.customer.name)},</p>
      <p>${kind === 'changed' ? 'Your order was updated.' : 'Thanks for your order!'} Order <b>${esc(view.reference)}</b></p>
      <table cellpadding="4" style="border-collapse:collapse">
        ${view.items.map((i) => `<tr><td>${i.qty} × ${esc(i.size)} ${esc(i.name)}</td></tr>`).join('')}
        ${ship ? `<tr><td>Shipping: ${view.shipping ? money(view.shipping) : 'free'}</td></tr>` : ''}
        <tr><td><b>Total: ${money(view.total)}</b></td></tr>
      </table>
      <p>${when}</p>
      <p>${pay}</p>
      ${manageUrl ? `<p>Need to change something? <a href="${esc(manageUrl)}">Change my order</a> until ${esc(formatCutoff(view.deadline))}.</p>` : ''}
      <p>Questions? Reply to this email or write ${esc(BUSINESS.email)}.</p>
      <p>${esc(BUSINESS.name)}</p>`;

  try {
    const res = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { Authorization: `Bearer ${process.env.RESEND_API_KEY}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ from: process.env.EMAIL_FROM, to: [view.customer.email], reply_to: BUSINESS.email, subject, html })
    });
    if (!res.ok) console.warn('[email] not sent:', res.status, await res.text().catch(() => ''));
    return res.ok;
  } catch (err) {
    console.warn('[email] not sent:', err.message);
    return false;
  }
}

// Link to the "Change my order" page, built from the request's own address.
export function manageUrlFor(req, reference) {
  const proto = String(req.headers['x-forwarded-proto'] || 'http').split(',')[0];
  const host = req.headers['x-forwarded-host'] || req.headers.host;
  return `${proto}://${host}/order?ref=${encodeURIComponent(reference)}`;
}


// ---- Generic emails (membership confirmations, cancel links) ----
export function emailReady() {
  return emailEnabled();
}

export async function sendEmail({ to, subject, text, html, replyTo }) {
  if (!to || !subject || !(text || html)) return { sent: false, reason: 'incomplete' };
  if (!emailReady()) {
    console.warn(`[email] not sent (RESEND_API_KEY / EMAIL_FROM not set) -> ${to}: ${subject}`);
    return { sent: false, reason: 'not_configured' };
  }
  try {
    const res = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { Authorization: `Bearer ${process.env.RESEND_API_KEY}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        from: process.env.EMAIL_FROM,
        to: [to],
        subject,
        text,
        html,
        reply_to: replyTo || undefined
      })
    });
    if (!res.ok) {
      const body = await res.text().catch(() => '');
      console.warn(`[email] Resend refused (${res.status}): ${body.slice(0, 200)}`);
      return { sent: false, reason: 'provider_error' };
    }
    return { sent: true };
  } catch (err) {
    console.warn('[email] failed:', err.message);
    return { sent: false, reason: 'network' };
  }
}

// Minimal HTML wrapper so emails look tidy without a template engine.
export function simpleHtml(paragraphs) {
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const body = paragraphs.map((p) => {
    if (Array.isArray(p)) return `<ul>${p.map((li) => `<li>${esc(li)}</li>`).join('')}</ul>`;
    if (p && typeof p === 'object' && p.link) return `<p><a href="${esc(p.link)}">${esc(p.label || p.link)}</a></p>`;
    return `<p>${esc(p)}</p>`;
  }).join('');
  return `<div style="font-family:Arial,Helvetica,sans-serif;font-size:15px;line-height:1.5;color:#2B1B0F;max-width:560px">${body}</div>`;
}
