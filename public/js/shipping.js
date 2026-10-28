// =====================================================================
// shipping.js — shipping fee and ship days. Shared by the browser and the
// server, like schedule.js, so the price shown is the price charged.
// =====================================================================

import { addDays, formatDate } from './schedule.js';

export const SHIP_ID = 'shipping';

// $9 unless the granola subtotal reaches the free-shipping amount.
export function shippingFee(subtotal, shipping) {
  return subtotal >= shipping.freeOver ? 0 : shipping.fee;
}

// How much more to spend for free shipping (0 if already free).
export function toFreeShipping(subtotal, shipping) {
  return Math.max(0, shipping.freeOver - subtotal);
}

// Shipping behaves like a "market" for the calendar: one weekday, and closed
// days with market 'all' or 'shipping' apply to it. It can be booked further ahead.
export function shipDay(shipping) {
  return { id: SHIP_ID, name: 'Shipping', weekday: shipping.weekday, startHour: shipping.shipHour, endHour: shipping.shipHour, weeksAhead: shipping.weeksAhead };
}

// How many weeks of dates to offer for a market or for shipping.
export function weeksFor(place, business) {
  return (place && place.weeksAhead) || business.weeksAhead;
}

// "Arrives about Sat, Nov 7 – Sun, Nov 15" (2–10 days after the ship date).
export function arrivalText(shipDate, shipping) {
  const [min, max] = shipping.arrivalDays;
  const opts = { weekday: 'short', month: 'short', day: 'numeric' };
  return `Arrives about ${formatDate(addDays(shipDate, min), opts)} – ${formatDate(addDays(shipDate, max), opts)}`;
}

// "2–10 days" — the general promise, for places with no date picked yet.
export function arrivalRange(shipping) {
  return `${shipping.arrivalDays[0]}–${shipping.arrivalDays[1]} days`;
}

export const US_STATES = [
  'AL', 'AK', 'AZ', 'AR', 'CA', 'CO', 'CT', 'DE', 'DC', 'FL', 'GA', 'HI', 'ID', 'IL', 'IN', 'IA', 'KS',
  'KY', 'LA', 'ME', 'MD', 'MA', 'MI', 'MN', 'MS', 'MO', 'MT', 'NE', 'NV', 'NH', 'NJ', 'NM', 'NY', 'NC',
  'ND', 'OH', 'OK', 'OR', 'PA', 'RI', 'SC', 'SD', 'TN', 'TX', 'UT', 'VT', 'VA', 'WA', 'WV', 'WI', 'WY'
];

// "1 Main St, Apt 2, La Mesa, CA 91942"
export function addressText(a) {
  if (!a) return '';
  return [a.line1, a.line2, a.city, `${a.state} ${a.zip}`.trim()].filter(Boolean).join(', ');
}
