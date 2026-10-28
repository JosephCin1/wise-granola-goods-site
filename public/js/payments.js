// =====================================================================
// payments.js — Square Web Payments SDK.
// Draws the payment-method tabs and turns the buyer's choice into a
// one-time "payment token" that our server sends to Square.
// Each method is set up separately, so one failing never breaks the others.
// =====================================================================

const SDK_URL = {
  sandbox: 'https://sandbox.web.squarecdn.com/v1/square.js',
  production: 'https://web.squarecdn.com/v1/square.js'
};

const LABELS = {
  card: 'Card',
  googlePay: 'Google Pay',
  applePay: 'Apple Pay',
  cashAppPay: 'Cash App Pay',
  ach: 'Bank account (ACH)',
  giftCard: 'Square gift card'
};

let sdkPromise = null;
function loadSdk(environment) {
  if (window.Square) return Promise.resolve();
  if (!sdkPromise) {
    sdkPromise = new Promise((resolve, reject) => {
      const s = document.createElement('script');
      s.src = SDK_URL[environment] || SDK_URL.sandbox;
      s.onload = resolve;
      s.onerror = () => { sdkPromise = null; reject(new Error('Could not load Square payments.')); };
      document.head.appendChild(s);
    });
  }
  return sdkPromise;
}

/**
 * @param {object} opts
 *  square: { applicationId, locationId, environment }
 *  methods: ['card', 'googlePay', ...]
 *  amountCents: number
 *  container: element to draw into
 *  canStart(): returns true if the rest of the form is filled in (checked before wallets open)
 *  onToken(token, method): called when a wallet / bank / Cash App finishes
 *  getBuyerName(): for bank (ACH) payments
 *  onMethodChange(method, needsMainButton)
 */
export async function createPaymentForm(opts) {
  const { square, methods, amountCents, container, onToken, canStart, getBuyerName, onMethodChange } = opts;
  container.innerHTML = '<p class="hint">Loading secure payment form…</p>';

  await loadSdk(square.environment);
  const payments = window.Square.payments(square.applicationId, square.locationId);
  // The amount can change after the form loads (setAmount below), so wallets
  // read it from here instead of the form being rebuilt.
  let amount = (amountCents / 100).toFixed(2);
  const requests = [];
  const makeRequest = () => {
    const req = payments.paymentRequest({
      countryCode: 'US',
      currencyCode: 'USD',
      total: { amount, label: 'Wise Granola Goods' }
    });
    requests.push(req);
    return req;
  };

  container.innerHTML = `
    <div class="pay-tabs" role="tablist" aria-label="Payment method"></div>
    <div class="pay-panels"></div>`;
  const tabs = container.querySelector('.pay-tabs');
  const panels = container.querySelector('.pay-panels');

  const instances = {};
  let active = null;

  function addPanel(method, html) {
    const tab = document.createElement('button');
    tab.type = 'button';
    tab.className = 'pay-tab';
    tab.setAttribute('role', 'tab');
    tab.dataset.method = method;
    tab.textContent = LABELS[method];
    tabs.appendChild(tab);

    const panel = document.createElement('div');
    panel.className = 'pay-panel';
    panel.dataset.method = method;
    panel.hidden = true;
    panel.innerHTML = html;
    panels.appendChild(panel);
    tab.addEventListener('click', () => select(method));
    return panel;
  }

  function select(method) {
    active = method;
    tabs.querySelectorAll('.pay-tab').forEach((t) => t.setAttribute('aria-selected', String(t.dataset.method === method)));
    panels.querySelectorAll('.pay-panel').forEach((p) => { p.hidden = p.dataset.method !== method; });
    // Card and gift card use our "Place order" button; the others have their own button.
    onMethodChange && onMethodChange(method, method === 'card' || method === 'giftCard');
  }

  function unavailable(panel, why) {
    panel.innerHTML = `<p class="pay-unavailable">${why}</p>`;
    panel.dataset.unavailable = 'true';
  }

  // ---- set up each method ----
  for (const method of methods) {
    try {
      if (method === 'card') {
        const panel = addPanel(method, '<div id="sq-card"></div>');
        instances.card = await payments.card();
        await instances.card.attach(panel.querySelector('#sq-card'));
      }

      if (method === 'giftCard') {
        const panel = addPanel(method, '<div id="sq-gift-card"></div><p class="hint">Sandbox test gift card: see README.</p>');
        instances.giftCard = await payments.giftCard();
        await instances.giftCard.attach(panel.querySelector('#sq-gift-card'));
      }

      if (method === 'googlePay') {
        const panel = addPanel(method, '<div id="sq-google-pay"></div>');
        instances.googlePay = await payments.googlePay(makeRequest());
        await instances.googlePay.attach(panel.querySelector('#sq-google-pay'));
        panel.querySelector('#sq-google-pay').addEventListener('click', async (e) => {
          e.preventDefault();
          if (canStart && !canStart()) return;
          const r = await instances.googlePay.tokenize();
          if (r.status === 'OK') onToken(r.token, 'googlePay');
        });
      }

      if (method === 'applePay') {
        const panel = addPanel(method, '<button type="button" id="sq-apple-pay" aria-label="Pay with Apple Pay"></button>');
        try {
          instances.applePay = await payments.applePay(makeRequest());
          panel.querySelector('#sq-apple-pay').addEventListener('click', async () => {
            if (canStart && !canStart()) return;
            const r = await instances.applePay.tokenize();
            if (r.status === 'OK') onToken(r.token, 'applePay');
          });
        } catch {
          unavailable(panel, 'Apple Pay works in Safari on Apple devices once the website domain is verified with Square.');
        }
      }

      if (method === 'cashAppPay') {
        const panel = addPanel(method, '<div id="sq-cash-app"></div><p class="hint">Scan the code with your phone, or tap the button on mobile.</p>');
        instances.cashAppPay = await payments.cashAppPay(makeRequest(), {
          redirectURL: window.location.origin + window.location.pathname,
          referenceId: 'wgg-' + Date.now()
        });
        await instances.cashAppPay.attach(panel.querySelector('#sq-cash-app'));
        instances.cashAppPay.addEventListener('ontokenization', (event) => {
          const { tokenResult, error } = event.detail;
          if (!error && tokenResult.status === 'OK') onToken(tokenResult.token, 'cashAppPay');
        });
      }

      if (method === 'ach') {
        const panel = addPanel(method, `
          <button type="button" class="btn btn-dark btn-wide" id="sq-ach">Connect your bank and pay</button>
          <p class="hint">Bank payments take 2–3 business days to clear. Your order is still baked.</p>`);
        instances.ach = await payments.ach({
          redirectURI: window.location.origin + window.location.pathname,
          transactionId: 'wgg-' + Date.now()
        });
        instances.ach.addEventListener('ontokenization', (event) => {
          const { tokenResult, error } = event.detail;
          if (!error && tokenResult.status === 'OK') onToken(tokenResult.token, 'ach');
        });
        panel.querySelector('#sq-ach').addEventListener('click', async () => {
          if (canStart && !canStart()) return;
          await instances.ach.tokenize({
            accountHolderName: getBuyerName(),
            intent: 'CHARGE',
            amount,
            currency: 'USD'
          });
        });
      }
    } catch (err) {
      const panel = panels.querySelector(`.pay-panel[data-method="${method}"]`);
      if (panel) unavailable(panel, `${LABELS[method]} isn't available on this device or browser.`);
      console.warn(`[payments] ${method} not available:`, err.message);
    }
  }

  // Default to the first method that loaded.
  const first = [...panels.querySelectorAll('.pay-panel')].find((p) => !p.dataset.unavailable);
  if (first) select(first.dataset.method);

  return {
    get activeMethod() { return active; },
    // New order total (e.g. a bag was added). Nothing is charged here.
    setAmount(cents) {
      amount = (cents / 100).toFixed(2);
      for (const req of requests) {
        try { req.update({ total: { amount, label: 'Wise Granola Goods' } }); } catch { /* wallet not shown */ }
      }
    },
    // For card / gift card: called by our "Place order" button.
    async tokenize() {
      const inst = instances[active];
      if (!inst || (active !== 'card' && active !== 'giftCard')) throw new Error('Use the button for this payment method.');
      const r = await inst.tokenize();
      if (r.status !== 'OK') {
        const msg = (r.errors && r.errors[0] && r.errors[0].message) || 'Please check your payment details.';
        throw new Error(msg);
      }
      return { token: r.token, method: active };
    },
    async destroy() {
      for (const inst of Object.values(instances)) {
        try { await inst.destroy(); } catch { /* already gone */ }
      }
    }
  };
}
