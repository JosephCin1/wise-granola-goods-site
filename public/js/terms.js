// =====================================================================
// terms.js — Wise Members prepay math and the auto-renewal wording.
// Shared by the browser (checkout) and the server (re-checks the amount and
// saves the exact wording the customer agreed to), so they never disagree.
//
// The numbers come from MEMBERSHIP in config/business.js (sent to the
// browser by /api/config). Nothing here is hard-coded.
// =====================================================================

import { addDays, bakeMondayFor, parseYmd, ymd, zonedTimeToDate, CUTOFF, formatDate } from './schedule.js';

// How many boxes are paid up front for this frequency (monthly: 2, every 2 weeks: 4).
export function prepayBoxes(membership, frequencyId) {
  const n = membership && membership.prepayBoxes ? membership.prepayBoxes[frequencyId] : 0;
  return Number.isInteger(n) && n > 0 ? n : 0;
}

// Amount charged today, in cents.
export function prepayTotal(membership, frequencyId, boxPriceCents) {
  return prepayBoxes(membership, frequencyId) * boxPriceCents;
}

function addMonths(dateStr, months) {
  const { y, m, d } = parseYmd(dateStr);
  const total = (m - 1) + months;
  const ny = y + Math.floor(total / 12);
  const nm = (total % 12) + 1;
  const last = new Date(Date.UTC(ny, nm, 0)).getUTCDate();
  return ymd(ny, nm, Math.min(d, last));
}

// The date automatic renewals start: the first box AFTER the prepaid ones.
//   every 2 weeks: first box's Monday + 2 weeks × prepaid boxes (always a Monday)
//   monthly:       first box's Monday + prepaid months (same day of the month)
export function renewalStartDate(membership, frequencyId, firstPickupDate) {
  const firstMonday = bakeMondayFor(firstPickupDate);
  const boxes = prepayBoxes(membership, frequencyId);
  if (!boxes) return firstMonday;
  return frequencyId === 'monthly' ? addMonths(firstMonday, boxes) : addDays(firstMonday, 14 * boxes);
}

// Order deadline of the first box (Monday 6:00 AM PT of that week). Cancel before
// this for a full refund of the prepayment.
export function firstBoxDeadline(firstPickupDate) {
  return zonedTimeToDate(bakeMondayFor(firstPickupDate), CUTOFF.hour, CUTOFF.minute);
}

export function canRefundPrepay(firstPickupDate, now = new Date()) {
  return now < firstBoxDeadline(firstPickupDate);
}

const dollars = (cents) => '$' + (cents / 100).toFixed(2);

// The auto-renewal disclosure shown next to the Join button, as parts so the
// browser can bold the key terms and the server can store plain text.
// California's auto-renewal law asks for: that it continues until cancelled,
// how to cancel, the recurring charge, and any minimum purchase. All four are here.
export function consentParts({ membership, tierName, frequencyId, frequencyLabel, boxPriceCents, firstPickupDate, email, manageUrl, shipping = false }) {
  const boxes = prepayBoxes(membership, frequencyId);
  const total = boxes * boxPriceCents;
  const deadline = formatDate(bakeMondayFor(firstPickupDate), { weekday: 'short', month: 'short', day: 'numeric' }) + ' at 6 AM PT';
  const months = membership.minCommitMonths || 2;
  return [
    { strong: true, text: 'Start my Wise Membership. ' },
    { text: `I'll pay ` },
    { strong: true, text: `${dollars(total)} today` },
    { text: ` for my first ${months} months (${boxes} ${tierName} box${boxes === 1 ? '' : 'es'}, ${frequencyLabel.toLowerCase()}). After that, my membership ` },
    { strong: true, text: `renews automatically at ${dollars(boxPriceCents)} per box${shipping ? ' (including shipping)' : ''}, charged to this card ${frequencyId === 'monthly' ? 'once a month' : 'every 2 weeks'}, until I cancel.` },
    { text: ` My first ${months} months are a minimum purchase: I can cancel for a full refund until my first box's order deadline (${deadline}). After that, my prepaid boxes are still made for me, and cancelling stops all future charges. ` },
    { text: `I can cancel anytime online at ${manageUrl} or by emailing ${email}.` }
  ];
}

export function consentPlain(opts) {
  return consentParts(opts).map((p) => p.text).join('');
}

// A short fingerprint of the wording, so the server can tell the customer saw
// the same text it is about to save.
export function textFingerprint(text) {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0).toString(16).padStart(8, '0');
}
