// Shared input checks for the order and subscription endpoints.
import { MARKETS, BUSINESS, SHIPPING, FEATURES, LAUNCH } from '../config/business.js';
import { isPickupDateAllowed, weekdayOf, closureFor, isPastCutoff, todayInLA, addDays, setFirstBatchMonday } from '../public/js/schedule.js';
import { shipDay, SHIP_ID, US_STATES, weeksFor } from '../public/js/shipping.js';
import { getClosures } from './closures.js';

// No orders for weeks before the first batch (LAUNCH in config/business.js).
setFirstBatchMonday(LAUNCH.firstBatchMonday);

export function bad(message, status = 400) {
  const e = new Error(message);
  e.status = status;
  e.expose = true;
  return e;
}

// emailOptional: true for orders the owner types in (phone / walk-up orders).
export function checkCustomer(c, { emailOptional = false } = {}) {
  if (!c || typeof c !== 'object') throw bad('Please fill in your name and email.');
  const name = String(c.name || '').trim();
  const email = String(c.email || '').trim();
  const phone = String(c.phone || '').trim();
  if (name.length < 2) throw bad('Please enter your full name.');
  if ((email || !emailOptional) && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw bad('Please enter a valid email address.');
  if (phone && !/^[0-9+()\-.\s]{7,20}$/.test(phone)) throw bad('Please check your phone number.');
  return { name: name.slice(0, 100), email: email.slice(0, 200), phone: normalizePhone(phone) };
}

// Square prefers +1XXXXXXXXXX for US numbers.
function normalizePhone(phone) {
  if (!phone) return '';
  const digits = phone.replace(/\D/g, '');
  if (digits.length === 10) return '+1' + digits;
  if (digits.length === 11 && digits.startsWith('1')) return '+' + digits;
  return phone;
}

// Checks a date for a market (or for shipping, which acts like a market).
// Customers: must be an open date before its deadline.
// Owner (Orders page): any upcoming market day; after the deadline only with allowLate.
// Closed days are blocked for everyone.
async function checkDate(place, date, { owner = false, allowLate = false } = {}) {
  const ship = place.id === SHIP_ID;
  const label = ship ? 'Shipping' : place.name;
  if (typeof date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(date)) throw bad(`Please choose a ${ship ? 'ship' : 'pickup'} date.`);
  if (weekdayOf(date) !== place.weekday) throw bad(`${label} is only on its set day. Please pick a highlighted date.`);

  const closures = await getClosures();
  const closed = closureFor(place, date, closures);
  if (closed) throw bad(`${label} is closed that day (${closed.reason}). Please pick another date.`);

  if (owner) {
    const today = todayInLA();
    if (date < today) throw bad('That date is in the past.');
    if (date > addDays(today, 7 * Math.max(12, weeksFor(place, BUSINESS)))) throw bad('That date is too far ahead.');
    if (isPastCutoff(date) && !allowLate) {
      throw bad('That date is past its Monday 6 AM deadline. Tick "Allow after deadline" if you can still fill it.');
    }
    return;
  }

  if (!isPickupDateAllowed(place, date, new Date(), weeksFor(place, BUSINESS), closures)) {
    throw bad('That date is no longer available. Orders close Monday at 6:00 AM PT. Please pick another date.');
  }
}

export async function checkPickup(marketId, date, opts = {}) {
  const market = MARKETS.find((m) => m.id === marketId);
  if (!market) throw bad('Please choose a pickup market.');
  await checkDate(market, date, opts);
  return market;
}

export async function checkShipDate(date) {
  if (!FEATURES.shipping) throw bad('Shipping isn\'t available right now.');
  await checkDate(shipDay(SHIPPING), date);
  return date;
}

// US street address -> { line1, line2, city, state, zip }
export function checkAddress(a) {
  if (!a || typeof a !== 'object') throw bad('Please enter your shipping address.');
  const clean = (v, max) => String(v || '').trim().replace(/\s+/g, ' ').slice(0, max);
  const out = {
    line1: clean(a.line1, 100),
    line2: clean(a.line2, 100),
    city: clean(a.city, 60),
    state: clean(a.state, 2).toUpperCase(),
    zip: clean(a.zip, 10)
  };
  if (out.line1.length < 3) throw bad('Please enter your street address.');
  if (out.city.length < 2) throw bad('Please enter your city.');
  if (!US_STATES.includes(out.state)) throw bad('Please choose your state. We ship within the US.');
  if (!/^\d{5}(-\d{4})?$/.test(out.zip)) throw bad('Please enter a 5-digit ZIP code.');
  return out;
}

// body: { delivery: 'pickup' | 'ship', marketId, pickupDate, shipDate, address }
// -> { type: 'pickup', market, date } | { type: 'ship', date, address }
export async function checkDelivery(body, { allowShip = true } = {}) {
  if (body.delivery === 'ship') {
    if (!allowShip) throw bad('Shipping isn\'t available for this order. Please choose a market.');
    const date = await checkShipDate(body.shipDate);
    return { type: 'ship', date, address: checkAddress(body.address) };
  }
  const market = await checkPickup(body.marketId, body.pickupDate);
  return { type: 'pickup', market, date: body.pickupDate };
}

export function checkQty(q) {
  const n = Number(q);
  if (!Number.isInteger(n) || n < 1 || n > 20) throw bad('Quantities must be between 1 and 20.');
  return n;
}
