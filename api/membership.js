// POST /api/membership — "Manage my membership" (the /manage page).
//   { action: 'link', email }                  -> emails a 1-hour sign-in link
//   { action: 'list', token }                  -> the member's memberships
//   { action: 'cancel', token, subscriptionId } -> cancels one (refund if before first deadline)
// California's auto-renewal law requires online cancellation for memberships
// bought online; this is it. No password needed: the emailed link proves it's them.
import { withErrors, siteOrigin } from '../lib/http.js';
import { bad } from '../lib/validate.js';
import { BUSINESS, MEMBERSHIP } from '../config/business.js';
import { CLUB_TIERS, FREQUENCIES } from '../config/products.js';
import { squareFetch, loadSquareIds, clubPlanPrice } from '../lib/square.js';
import { makeManageToken, readManageToken } from '../lib/manage-token.js';
import { sendEmail, simpleHtml, emailReady } from '../lib/email.js';
import { cancelMembership, findPrepayOrder } from '../lib/membership.js';
import { cleanEmail } from '../lib/newsletter.js';
import { formatDate } from '../public/js/schedule.js';

const money = (c) => '$' + (c / 100).toFixed(2);

function describe(sub, planByVariation, prepay) {
  const [tierId, freqId, shipKey] = (planByVariation[sub.plan_variation_id] || '').split(':');
  const tier = CLUB_TIERS.find((t) => t.id === tierId);
  const freq = FREQUENCIES.find((f) => f.id === freqId);
  const meta = (prepay && prepay.metadata) || {};
  return {
    id: sub.id,
    status: sub.status,
    box: tier ? tier.name : 'Wise Members box',
    frequency: freq ? freq.label : '',
    price: (sub.price_override_money && sub.price_override_money.amount) ?? (tier ? clubPlanPrice(tier, shipKey === 'ship' ? 'ship' : 'pickup') : null),
    delivery: shipKey === 'ship' ? 'ship' : 'pickup',
    renewsFrom: sub.start_date || null,
    canceledDate: sub.canceled_date || null,
    firstPickup: meta.first_pickup || null,
    prepaidBoxes: meta.boxes ? Number(meta.boxes) : 0
  };
}

async function customersByEmail(email) {
  const r = await squareFetch('POST', '/v2/customers/search', { query: { filter: { email_address: { exact: email } } } });
  return r.customers || [];
}

async function subscriptionsFor(customerId) {
  const r = await squareFetch('POST', '/v2/subscriptions/search', {
    limit: 100,
    query: { filter: { customer_ids: [customerId], location_ids: [process.env.SQUARE_LOCATION_ID] } }
  });
  return r.subscriptions || [];
}

async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Use POST' });
  const body = req.body || {};
  const ids = loadSquareIds() || { planVariations: {} };
  const planByVariation = { ...(ids.retiredPlans || {}), ...Object.fromEntries(Object.entries(ids.planVariations || {}).map(([k, v]) => [v, k])) };

  if (body.action === 'link') {
    const email = cleanEmail(body.email);
    if (!email) throw bad('Please enter the email you joined with.');
    const generic = `If there's a membership for ${email}, we've emailed a link to manage it. It works for 1 hour.`;
    if (!emailReady()) {
      return res.status(200).json({ ok: true, message: `Email links aren't switched on yet. Please email ${BUSINESS.email} and we'll cancel or change it for you.` });
    }
    for (const c of await customersByEmail(email)) {
      const subs = (await subscriptionsFor(c.id)).filter((s) => s.status !== 'CANCELED');
      if (!subs.length) continue;
      const link = `${siteOrigin(req)}/manage?t=${encodeURIComponent(makeManageToken(c.id))}`;
      await sendEmail({
        to: email,
        subject: 'Manage your Wise Membership',
        text: `Here's your link to view or cancel your Wise Membership (works for 1 hour):\n${link}\n\nDidn't ask for this? You can ignore this email.`,
        html: simpleHtml(["Here's your link to view or cancel your Wise Membership. It works for 1 hour.", { link, label: 'Manage my membership' }, "Didn't ask for this? You can ignore this email."]),
        replyTo: BUSINESS.email
      });
      break;
    }
    return res.status(200).json({ ok: true, message: generic });
  }

  const customerId = readManageToken(body.token);
  if (!customerId) throw bad('This link has expired. Enter your email again for a new one.', 401);

  if (body.action === 'list') {
    const subs = await subscriptionsFor(customerId);
    const out = [];
    for (const s of subs) out.push(describe(s, planByVariation, await findPrepayOrder(customerId, s.id).catch(() => null)));
    return res.status(200).json({ ok: true, memberships: out, email: BUSINESS.email, minCommitMonths: MEMBERSHIP.minCommitMonths });
  }

  if (body.action === 'cancel') {
    if (typeof body.subscriptionId !== 'string' || body.subscriptionId.length > 64) throw bad('Unknown membership.');
    const result = await cancelMembership({ customerId, subscriptionId: body.subscriptionId });
    const prepay = await findPrepayOrder(customerId, body.subscriptionId).catch(() => null);
    const info = describe(result.subscription, planByVariation, prepay);
    let message;
    if (result.alreadyCanceled) message = 'This membership was already cancelled.';
    else if (result.refunded) message = `Cancelled. Your prepayment of ${money(result.refunded)} is being refunded to your card (it can take 5–10 business days to show).`;
    else message = 'Cancelled. Your prepaid boxes are still coming, and you won\'t be charged again.';

    if (!result.alreadyCanceled) {
      const c = await squareFetch('GET', `/v2/customers/${customerId}`).then((r) => r.customer).catch(() => null);
      if (c && c.email_address) {
        await sendEmail({
          to: c.email_address,
          subject: 'Your Wise Membership is cancelled',
          text: `${message}\n\nBox: ${info.box} (${info.frequency}).${info.firstPickup ? ` First box: ${formatDate(info.firstPickup)}.` : ''}\nQuestions? Reply to this email or write ${BUSINESS.email}.`,
          html: simpleHtml([message, `Box: ${info.box} (${info.frequency}).`, `Questions? Reply to this email or write ${BUSINESS.email}.`]),
          replyTo: BUSINESS.email
        });
      }
    }
    return res.status(200).json({ ok: true, message, membership: info, refunded: result.refunded });
  }

  throw bad('Unknown action.');
}

export default withErrors(handler);
