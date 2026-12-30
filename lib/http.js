// Turns errors into friendly JSON replies (works locally and on Vercel).
import { SquareError, squareEnv } from './square.js';
import { applyPriceOverrides } from './prices.js';

// owner: true -> owner-only endpoints show Square's real error message (the owner
// needs it to fix things); customer pages get friendly payment messages instead.
// Every request first applies prices changed from the Orders page (lib/prices.js).
export function withErrors(handler, { owner = false } = {}) {
  return async function wrapped(req, res) {
    try {
      await applyPriceOverrides();
      await handler(req, res);
    } catch (err) {
      const status = err.status && err.status >= 400 && err.status < 600 ? err.status : 500;
      let message = 'Something went wrong. Please try again.';
      if (err.expose) message = err.message;
      else if (err instanceof SquareError) {
        message = owner ? `Square says: ${err.message}` : friendlySquareMessage(err);
      }
      console.error('[api]', err.code || '', err.message);
      // (Square's own 401 = bad access token; send 502 so it isn't mistaken for a wrong admin password.)
      const sqStatus = owner ? (err.status >= 400 && err.status < 500 && err.status !== 401 ? err.status : 502) : 402;
      res.status(err instanceof SquareError ? sqStatus : status).json({
        error: message,
        // Extra detail only while testing in the sandbox.
        detail: squareEnv() === 'sandbox' && err instanceof SquareError ? err.message : undefined
      });
    }
  };
}

// The site's own address, for links in emails (e.g. the cancel page).
// Set SITE_URL in Vercel once you have your own domain.
export function siteOrigin(req) {
  if (process.env.SITE_URL) return process.env.SITE_URL.replace(/\/$/, '');
  const host = req.headers['x-forwarded-host'] || req.headers.host || 'localhost:3000';
  const proto = String(req.headers['x-forwarded-proto'] || (String(host).startsWith('localhost') ? 'http' : 'https')).split(',')[0];
  return `${proto}://${host}`;
}

function friendlySquareMessage(err) {
  switch (err.code) {
    case 'CARD_DECLINED':
    case 'GENERIC_DECLINE':
      return 'Your card was declined. Please try another card.';
    case 'CVV_FAILURE':
      return 'The security code (CVV) didn\'t match. Please check it.';
    case 'ADDRESS_VERIFICATION_FAILURE':
    case 'INVALID_POSTAL_CODE':
      return 'The ZIP code didn\'t match your card. Please check it.';
    case 'INVALID_EXPIRATION':
    case 'CARD_EXPIRED':
      return 'Your card looks expired. Please check the date.';
    case 'INSUFFICIENT_FUNDS':
      return 'The payment was declined for insufficient funds.';
    default:
      return 'The payment couldn\'t be completed. Please try again or use another method.';
  }
}
