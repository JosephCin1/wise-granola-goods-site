/*!
 * WISE GRANOLA GOODS — Preorder add-on
 * Drop into your existing site with ONE line, right before </body>:
 *     <script src="/js/preorder-addon.js" defer></script>
 * Remove that line and your site goes back to normal (buy buttons included).
 * NOTE: index.html's Content-Security-Policy must allow script.google.com and
 * script.googleusercontent.com in connect-src, or signups will be blocked.
 *
 * What it does:
 *   1. Turns "Buy now / Order now / Add to cart"-style buttons into a disabled "Coming soon"
 *      (clicking one opens the preorder popup instead of checkout)
 *   2. Shows a one-time preorder popup to new visitors
 *   3. Adds a "Reserve your batch" preorder section to the page
 *   4. Sends signups to your Google Sheet (same backend + admin.html tracker)
 */
(function () {
  'use strict';

  /* ==========================================================================
     CONFIG — the only block you should need to edit
     ========================================================================== */
  var CONFIG = {
    appsScriptUrl: 'https://script.google.com/macros/s/AKfycbymv6aXdSu7wZFhzvSJoLlqHoTWz3HPyAH36Z0QAbLqpyYcMdCWK8Pl4lOrlpF7eyBP/exec',
    launchLabel: 'January 2027',

    // --- 1. Buy buttons ---------------------------------------------------
    disableBuyButtons: true,
    comingSoonText: 'Coming soon',
    // A button/link is swapped if its text matches this (case-insensitive, whole text)
    buyTextPattern: /^(buy|buy now|order|order now|add to cart|add to bag|shop now|checkout|check out|purchase|pre-?order|subscribe ?(&|and) ?save)$/i,
    // …or if it matches any of these selectors (add your own classes here if some get missed)
    buySelectors: [
      'a[href*="square.link"]', 'a[href*="checkout.square.site"]', 'a[href*="squareup.com/checkout"]',
      '[data-buy]', '.buy-button', '.btn-buy', '.add-to-cart',
      // Wise Granola Goods shop (rendered by js/app.js)
      '.add-btn',            // "Add to bag" on each product
      '[data-build]',        // "Build this box" + member box price buttons
      '[data-add-missing]',  // "Add" in the member-box helper
      '[data-addon]',        // "+ $X" add-ons in the bag drawer
      '#toCheckout',         // "Checkout" / "Continue to member sign-up"
      '#placeBtn'            // "Place order"
    ],
    // Never touch these (e.g. your nav "Shop" link). Selectors.
    ignoreSelectors: ['.wgg-root *', '[data-wgg-ignore]'],
    clickOpensPopup: true,

    // --- 2. Popup ---------------------------------------------------------
    showPopup: true,
    popupDelayMs: 5000,          // show after 5s on page…
    popupOnExitIntent: true,     // …or when the mouse heads for the tab bar (desktop)
    popupSnoozeDays: 7,          // if closed, don't show again for this long

    // --- 3. Section -------------------------------------------------------
    showSection: true,
    // Where the section goes. If your page has <div id="wgg-preorder"></div>, it goes there.
    // Otherwise it's inserted before the first of these that exists:
    sectionInsertBefore: ['footer', '.footer', '#footer'],

    showCounterMin: 10,          // hide "X on the list" until it's at least this many

    // --- Look: matches your site's fonts automatically; colors here ----------
    colors: { bg: '#3A2A1D', text: '#F5ECDD', accent: '#D99A2B', card: '#FFFDF8', ink: '#3A2A1D', muted: '#6B5644', line: '#d8c9b1' }
  };

  /* ==========================================================================
     STORAGE (safe) + SOURCE TRACKING + ANALYTICS
     ========================================================================== */
  var store = {
    get: function (k) { try { return localStorage.getItem(k); } catch (e) { return null; } },
    set: function (k, v) { try { localStorage.setItem(k, v); } catch (e) {} }
  };
  var K_SIGNED = 'wgg_preorder_signed', K_SNOOZE = 'wgg_popup_snooze_until';

  function getSource() {
    var p = new URLSearchParams(location.search), ref = '';
    try { ref = document.referrer && new URL(document.referrer).host !== location.host ? document.referrer : ''; } catch (e) {}
    return {
      utm_source: p.get('utm_source') || '', utm_medium: p.get('utm_medium') || '',
      utm_campaign: p.get('utm_campaign') || '', referrer: ref, page: location.origin + location.pathname
    };
  }
  function track(event, props) {
    try {
      if (window.gtag) window.gtag('event', event, props || {});
      if (window.plausible) window.plausible(event, { props: props || {} });
      if (window.fbq && event === 'preorder_signup') window.fbq('track', 'Lead');
    } catch (e) {}
  }

  /* ==========================================================================
     BACKEND (swap here if you ever leave Google Sheets)
     ========================================================================== */
  var api = {
    submit: function (data) {
      return fetch(CONFIG.appsScriptUrl, {
        method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: JSON.stringify(data)
      }).then(function (r) { return r.json(); });
    },
    count: function () {
      return fetch(CONFIG.appsScriptUrl + '?action=count')
        .then(function (r) { return r.json(); })
        .then(function (j) { return j.ok ? j.count : null; });
    }
  };

  /* ==========================================================================
     STYLES (all scoped under .wgg-)
     ========================================================================== */
  function injectStyles() {
    var c = CONFIG.colors;
    var css = '' +
      '.wgg-root,.wgg-root *{box-sizing:border-box}' +
      '.wgg-root{font:inherit;line-height:1.55}' +
      '.wgg-soon{opacity:.75!important;cursor:not-allowed!important;filter:grayscale(.3)}' +
      '.wgg-soon.wgg-clickable{cursor:pointer!important}' +
      // section
      '.wgg-section{background:' + c.bg + ';color:' + c.text + ';padding:80px 24px}' +
      '.wgg-section-inner{max-width:1080px;margin:0 auto;display:grid;grid-template-columns:.9fr 1.1fr;gap:48px;align-items:start}' +
      '@media(max-width:860px){.wgg-section-inner{grid-template-columns:1fr}}' +
      '.wgg-eyebrow{font-size:.78rem;letter-spacing:.16em;text-transform:uppercase;font-weight:600;color:' + c.accent + '}' +
      '.wgg-section h2{font-size:clamp(1.9rem,4vw,2.7rem);line-height:1.1;margin:.5rem 0 1rem;color:inherit}' +
      '.wgg-section p.wgg-lead{opacity:.85;margin:0 0 1rem}' +
      '.wgg-list{list-style:none;padding:0;margin:1.2rem 0 0}' +
      '.wgg-list li{padding:.4rem 0 .4rem 1.7rem;position:relative;opacity:.92}' +
      '.wgg-list li:before{content:"\\2713";position:absolute;left:0;color:' + c.accent + ';font-weight:700}' +
      '.wgg-counter{display:none;margin-top:1.2rem;font-size:.95rem;align-items:center;gap:.55rem}' +
      '.wgg-counter.wgg-show{display:flex}' +
      '.wgg-dot{width:9px;height:9px;border-radius:50%;background:#8fa36b}' +
      // card + form
      '.wgg-card{background:' + c.card + ';color:' + c.ink + ';border-radius:18px;padding:28px}' +
      '.wgg-field{margin-bottom:16px}' +
      '.wgg-row{display:grid;grid-template-columns:1fr 1fr;gap:12px}' +
      '@media(max-width:520px){.wgg-row{grid-template-columns:1fr}}' +
      '.wgg-label{display:block;font-weight:600;font-size:.9rem;margin-bottom:6px}' +
      '.wgg-opt{font-weight:400;color:' + c.muted + '}' +
      '.wgg-input{width:100%;font:inherit;padding:.75rem .9rem;border:1.5px solid ' + c.line + ';border-radius:10px;background:#fff;color:' + c.ink + '}' +
      '.wgg-input:focus{outline:none;border-color:' + c.accent + ';box-shadow:0 0 0 3px rgba(217,154,43,.25)}' +
      'textarea.wgg-input{min-height:68px;resize:vertical}' +
      '.wgg-chips{display:flex;flex-wrap:wrap;gap:8px}' +
      '.wgg-chip{position:relative}' +
      '.wgg-chip input{position:absolute;opacity:0;pointer-events:none}' +
      '.wgg-chip span{display:inline-block;padding:.5rem .95rem;border:1.5px solid ' + c.line + ';border-radius:999px;font-size:.9rem;cursor:pointer}' +
      '.wgg-chip input:checked+span{background:' + c.ink + ';border-color:' + c.ink + ';color:' + c.card + '}' +
      '.wgg-chip input:focus-visible+span{outline:3px solid ' + c.accent + ';outline-offset:2px}' +
      '.wgg-check{display:flex;gap:.65rem;align-items:flex-start;font-size:.9rem;cursor:pointer;background:rgba(0,0,0,.04);padding:12px;border-radius:12px}' +
      '.wgg-check input{margin-top:.2rem;width:18px;height:18px;flex:none;accent-color:' + c.ink + '}' +
      '.wgg-hp{position:absolute!important;left:-9999px!important;width:1px;height:1px;overflow:hidden}' +
      '.wgg-btn{display:flex;width:100%;justify-content:center;background:' + c.ink + ';color:' + c.card + ';border:0;border-radius:999px;padding:.9rem 1.4rem;font:inherit;font-weight:600;cursor:pointer}' +
      '.wgg-btn:hover{filter:brightness(1.15)}' +
      '.wgg-btn:disabled{opacity:.6;cursor:wait}' +
      '.wgg-error{color:#a8321a;font-size:.86rem;margin-top:8px;min-height:1.1em}' +
      '.wgg-fine{font-size:.78rem;color:' + c.muted + ';margin-top:10px}' +
      '.wgg-success{text-align:center;padding:10px 0}' +
      '.wgg-success .wgg-big{font-size:2.6rem}' +
      '.wgg-success h3{font-size:1.5rem;margin:.3rem 0 .5rem;color:' + c.ink + '}' +
      '.wgg-success p{color:' + c.muted + ';margin:0 0 1rem}' +
      // popup
      '.wgg-overlay{position:fixed;inset:0;background:rgba(30,20,12,.55);display:flex;align-items:center;justify-content:center;padding:16px;z-index:2147483000;opacity:0;transition:opacity .2s}' +
      '.wgg-overlay[hidden]{display:none!important}' +
      '.wgg-overlay.wgg-open{opacity:1}' +
      '.wgg-modal{position:relative;width:100%;max-width:440px;max-height:92vh;overflow:auto;transform:translateY(12px);transition:transform .2s}' +
      '.wgg-overlay.wgg-open .wgg-modal{transform:none}' +
      '.wgg-modal-head{background:' + c.bg + ';color:' + c.text + ';border-radius:18px 18px 0 0;padding:26px 28px 22px}' +
      '.wgg-modal-head h2{margin:.35rem 0 .4rem;font-size:1.7rem;line-height:1.15;color:inherit}' +
      '.wgg-modal-head p{margin:0;opacity:.85;font-size:.95rem}' +
      '.wgg-modal .wgg-card{border-radius:0 0 18px 18px}' +
      '.wgg-close{position:absolute;top:12px;right:12px;width:34px;height:34px;border-radius:50%;border:0;background:rgba(255,255,255,.15);color:' + c.text + ';font-size:1.2rem;cursor:pointer;line-height:1}' +
      '.wgg-close:hover{background:rgba(255,255,255,.28)}' +
      '@media (prefers-reduced-motion:reduce){.wgg-overlay,.wgg-modal{transition:none}}';
    var s = document.createElement('style');
    s.id = 'wgg-preorder-styles';
    s.textContent = css;
    document.head.appendChild(s);
  }

  /* ==========================================================================
     FORM (shared by popup + section). compact=true → fewer fields for the popup
     ========================================================================== */
  var uid = 0;
  function formHTML(compact) {
    var id = 'wgg' + (++uid);
    var chips = function (name, opts) {
      return '<div class="wgg-chips">' + opts.map(function (o, i) {
        return '<label class="wgg-chip"><input type="radio" name="' + name + '" value="' + o[0] + '"' + (i === 0 ? ' checked' : '') + '><span>' + o[1] + '</span></label>';
      }).join('') + '</div>';
    };
    return '' +
      '<form class="wgg-form" novalidate>' +
        (compact ? '' :
        '<div class="wgg-row">' +
          '<div class="wgg-field"><label class="wgg-label" for="' + id + 'n">First name <span class="wgg-opt">(optional)</span></label><input class="wgg-input" id="' + id + 'n" name="firstName" type="text" autocomplete="given-name" maxlength="60"></div>' +
          '<div class="wgg-field"><label class="wgg-label" for="' + id + 'z">ZIP <span class="wgg-opt">(for delivery)</span></label><input class="wgg-input" id="' + id + 'z" name="zip" type="text" inputmode="numeric" autocomplete="postal-code" maxlength="10"></div>' +
        '</div>') +
        '<div class="wgg-field"><label class="wgg-label" for="' + id + 'e">Email address</label><input class="wgg-input" id="' + id + 'e" name="email" type="email" autocomplete="email" required placeholder="you@example.com"></div>' +
        '<div class="wgg-field" role="group" aria-label="How many bags might you want?"><span class="wgg-label">How many bags might you want?</span>' +
          chips('bags', [['1', '1'], ['2', '2'], ['3-4', '3–4'], ['5+', '5+']]) + '</div>' +
        (compact ? '' :
        '<div class="wgg-field" role="group" aria-label="How would you get it?"><span class="wgg-label">How would you get it?</span>' +
          chips('pickup', [['market', 'Farmers market'], ['delivery', 'Local delivery'], ['either', 'Either']]) + '</div>' +
        '<div class="wgg-field"><label class="wgg-label" for="' + id + 't">Anything you\'d love to see? <span class="wgg-opt">(optional)</span></label><textarea class="wgg-input" id="' + id + 't" name="note" maxlength="280" placeholder="Flavors, sizes, nut-free options…"></textarea></div>') +
        '<div class="wgg-field"><label class="wgg-check"><input type="checkbox" name="newsletter"><span><b>Also send me the newsletter:</b> market days, new batches and the occasional recipe.</span></label></div>' +
        '<div class="wgg-hp" aria-hidden="true"><input name="company" type="text" tabindex="-1" autocomplete="off"></div>' +
        '<button class="wgg-btn" type="submit">Reserve my spot →</button>' +
        '<div class="wgg-error" role="alert"></div>' +
        '<p class="wgg-fine">Free to reserve, no card needed. We\'ll email you about this release. Unsubscribe anytime.</p>' +
      '</form>';
  }

  var EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
  function wireForm(container, origin) {
    var form = container.querySelector('.wgg-form');
    var err = form.querySelector('.wgg-error');
    var btn = form.querySelector('.wgg-btn');
    form.addEventListener('submit', function (e) {
      e.preventDefault();
      err.textContent = '';
      var fd = new FormData(form);
      var email = String(fd.get('email') || '').trim().toLowerCase();
      if (!EMAIL_RE.test(email)) { err.textContent = 'Please enter a valid email address.'; form.email.focus(); return; }
      var data = {
        email: email,
        firstName: String(fd.get('firstName') || '').trim(),
        zip: String(fd.get('zip') || '').trim(),
        bags: fd.get('bags') || '',
        pickup: fd.get('pickup') || '',
        note: String(fd.get('note') || '').trim(),
        newsletter: fd.get('newsletter') === 'on',
        company: fd.get('company') || ''
      };
      var src = getSource(); for (var k in src) data[k] = src[k];
      if (!data.utm_medium) data.utm_medium = origin; // "popup" vs "section" shows up in your tracker

      btn.disabled = true; btn.textContent = 'Reserving…';
      api.submit(data).then(function (res) {
        if (!res || !res.ok) throw new Error('failed');
        store.set(K_SIGNED, '1');
        track('preorder_signup', { origin: origin, newsletter: data.newsletter, bags: data.bags });
        showSuccess(container, data, res);
        updateCounter(res.count);
      }).catch(function () {
        err.textContent = 'Something went wrong. Please try again in a moment.';
        btn.disabled = false; btn.textContent = 'Reserve my spot →';
      });
    });
  }

  function showSuccess(container, data, res) {
    var name = data.firstName ? ', ' + esc(data.firstName) : '';
    var card = container.querySelector('.wgg-card');
    card.innerHTML =
      '<div class="wgg-success" tabindex="-1">' +
        '<div class="wgg-big">🥣</div>' +
        '<h3>' + (res.duplicate ? 'Updated' : 'You\'re on the list') + name + '!</h3>' +
        '<p>' + (res.duplicate ? 'We already had you, so we\'ve updated your details.' : 'We\'ll email you the full unveil in ' + esc(CONFIG.launchLabel) + '.') +
        (data.newsletter ? ' You\'re also subscribed to the newsletter.' : '') + '</p>' +
        '<button class="wgg-btn" type="button" data-wgg-share>Copy link for a friend</button>' +
      '</div>';
    card.querySelector('.wgg-success').focus();
    card.querySelector('[data-wgg-share]').addEventListener('click', function (ev) {
      var url = location.origin + location.pathname + '?utm_source=friend&utm_medium=share';
      var b = ev.currentTarget;
      if (navigator.clipboard) navigator.clipboard.writeText(url).then(function () { b.textContent = 'Copied ✓'; }, function () { b.textContent = url; });
      else b.textContent = url;
      track('share_click');
    });
  }

  /* ==========================================================================
     1. BUY BUTTONS → "COMING SOON"
     ========================================================================== */
  function isIgnored(el) {
    return CONFIG.ignoreSelectors.some(function (s) { try { return el.matches(s); } catch (e) { return false; } });
  }
  function isBuy(el) {
    if (el.hasAttribute('data-wgg-soon') || isIgnored(el)) return false;
    var text = (el.textContent || el.value || '').replace(/\s+/g, ' ').trim();
    if (text && text.length < 40 && CONFIG.buyTextPattern.test(text)) return true;
    return CONFIG.buySelectors.some(function (s) { try { return el.matches(s); } catch (e) { return false; } });
  }
  function makeComingSoon(el) {
    el.setAttribute('data-wgg-soon', '');
    el.setAttribute('data-wgg-original-text', el.tagName === 'INPUT' ? el.value : el.innerHTML);
    if (el.hasAttribute('href')) { el.setAttribute('data-wgg-original-href', el.getAttribute('href')); el.removeAttribute('href'); }
    if (el.tagName === 'INPUT') el.value = CONFIG.comingSoonText; else el.textContent = CONFIG.comingSoonText;
    el.classList.add('wgg-soon');
    el.setAttribute('title', 'Launching ' + CONFIG.launchLabel + '. Join the preorder list!');
    if (CONFIG.clickOpensPopup) {
      el.classList.add('wgg-clickable');
      el.setAttribute('role', 'button'); el.setAttribute('tabindex', '0'); el.setAttribute('aria-haspopup', 'dialog');
    } else {
      el.setAttribute('aria-disabled', 'true');
      if ('disabled' in el) el.disabled = true;
    }
  }
  function scanButtons(root) {
    if (!CONFIG.disableBuyButtons) return;
    var nodes = (root || document).querySelectorAll('a, button, input[type=submit], input[type=button], [role=button]');
    Array.prototype.forEach.call(nodes, function (el) { if (isBuy(el)) makeComingSoon(el); });
  }
  // Capture-phase guard: blocks checkout even if the site's own JS is listening on the button
  function guardClicks() {
    var handler = function (e) {
      if (e.type === 'keydown' && e.key !== 'Enter' && e.key !== ' ') return;
      var el = e.target.closest && e.target.closest('[data-wgg-soon]');
      if (!el) return;
      e.preventDefault(); e.stopImmediatePropagation();
      track('coming_soon_click');
      if (CONFIG.clickOpensPopup) openPopup('button');
    };
    document.addEventListener('click', handler, true);
    document.addEventListener('submit', function (e) {
      // block forms whose submit button was swapped (e.g. add-to-cart forms)
      if (e.target.querySelector && e.target.querySelector('[data-wgg-soon]') && !e.target.classList.contains('wgg-form')) {
        e.preventDefault(); e.stopImmediatePropagation();
        if (CONFIG.clickOpensPopup) openPopup('button');
      }
    }, true);
    document.addEventListener('keydown', handler, true);
  }

  /* ==========================================================================
     2. POPUP
     ========================================================================== */
  var overlay = null, lastFocus = null;
  function buildPopup() {
    overlay = document.createElement('div');
    overlay.className = 'wgg-root wgg-overlay';
    overlay.hidden = true;
    overlay.innerHTML =
      '<div class="wgg-modal" role="dialog" aria-modal="true" aria-labelledby="wgg-pop-title">' +
        '<button class="wgg-close" type="button" aria-label="Close">×</button>' +
        '<div class="wgg-modal-head">' +
          '<div class="wgg-eyebrow">Coming ' + esc(CONFIG.launchLabel) + '</div>' +
          '<h2 id="wgg-pop-title">Something new is in the oven.</h2>' +
          '<p>Reserve a spot to get first dibs when we unveil our new release. No payment needed.</p>' +
        '</div>' +
        '<div class="wgg-card">' + formHTML(true) + '</div>' +
      '</div>';
    document.body.appendChild(overlay);
    wireForm(overlay, 'popup');
    overlay.addEventListener('mousedown', function (e) { if (e.target === overlay) closePopup(); });
    overlay.querySelector('.wgg-close').addEventListener('click', closePopup);
    overlay.addEventListener('keydown', function (e) {
      if (e.key === 'Escape') closePopup();
      if (e.key === 'Tab') { // simple focus trap
        var f = overlay.querySelectorAll('button, input, textarea, [tabindex]:not([tabindex="-1"])');
        f = Array.prototype.filter.call(f, function (x) { return x.offsetParent !== null; });
        if (!f.length) return;
        if (e.shiftKey && document.activeElement === f[0]) { e.preventDefault(); f[f.length - 1].focus(); }
        else if (!e.shiftKey && document.activeElement === f[f.length - 1]) { e.preventDefault(); f[0].focus(); }
      }
    });
  }
  function openPopup(trigger) {
    if (!overlay) buildPopup();
    if (!overlay.hidden) return;
    lastFocus = document.activeElement;
    overlay.hidden = false;
    requestAnimationFrame(function () { overlay.classList.add('wgg-open'); });
    var first = overlay.querySelector('input[type=email]') || overlay.querySelector('.wgg-btn');
    if (first) setTimeout(function () { first.focus(); }, 50);
    track('preorder_popup_open', { trigger: trigger || 'manual' });
  }
  function closePopup() {
    if (!overlay || overlay.hidden) return;
    overlay.classList.remove('wgg-open');
    setTimeout(function () { overlay.hidden = true; }, 200);
    store.set(K_SNOOZE, String(Date.now() + CONFIG.popupSnoozeDays * 864e5));
    if (lastFocus && lastFocus.focus) lastFocus.focus();
  }
  function autoPopup() {
    if (!CONFIG.showPopup || store.get(K_SIGNED)) return;
    if (Number(store.get(K_SNOOZE) || 0) > Date.now()) return;
    var fired = false;
    var fire = function (why) { if (fired || store.get(K_SIGNED)) return; fired = true; openPopup(why); };
    setTimeout(function () { fire('timer'); }, CONFIG.popupDelayMs);
    if (CONFIG.popupOnExitIntent) {
      document.addEventListener('mouseout', function (e) { if (!e.relatedTarget && e.clientY <= 0) fire('exit'); });
    }
  }

  /* ==========================================================================
     3. PREORDER SECTION
     ========================================================================== */
  function buildSection() {
    if (!CONFIG.showSection) return;
    var sec = document.createElement('section');
    sec.className = 'wgg-root wgg-section';
    sec.id = 'preorder';
    sec.innerHTML =
      '<div class="wgg-section-inner">' +
        '<div>' +
          '<div class="wgg-eyebrow">Preorders · ' + esc(CONFIG.launchLabel) + '</div>' +
          '<h2>Reserve your batch.</h2>' +
          '<p class="wgg-lead">We\'re unveiling something new in ' + esc(CONFIG.launchLabel) + '. Ordering is paused until then, but you can reserve a spot now and get first dibs.</p>' +
          '<ul class="wgg-list"><li>Free to reserve, no card needed</li><li>First access before public release</li><li>Pick up at the farmers market or get local delivery</li></ul>' +
          '<div class="wgg-counter" aria-live="polite"><span class="wgg-dot"></span><span><b class="wgg-count-num">0</b> neighbors already on the list</span></div>' +
        '</div>' +
        '<div class="wgg-card">' + formHTML(false) + '</div>' +
      '</div>';
    var slot = document.getElementById('wgg-preorder');
    if (slot) { slot.appendChild(sec); }
    else {
      var before = null;
      for (var i = 0; i < CONFIG.sectionInsertBefore.length && !before; i++) before = document.querySelector(CONFIG.sectionInsertBefore[i]);
      if (before && before.parentNode) before.parentNode.insertBefore(sec, before);
      else document.body.appendChild(sec);
    }
    wireForm(sec, 'section');
  }
  function updateCounter(n) {
    if (typeof n !== 'number' || n < CONFIG.showCounterMin) return;
    Array.prototype.forEach.call(document.querySelectorAll('.wgg-counter'), function (c) {
      c.querySelector('.wgg-count-num').textContent = n.toLocaleString();
      c.classList.add('wgg-show');
    });
  }

  function esc(s) { return String(s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }

  /* ==========================================================================
     START
     ========================================================================== */
  function start() {
    injectStyles();
    guardClicks();
    scanButtons();
    buildSection();
    autoPopup();
    api.count().then(updateCounter).catch(function () {});
    // Catch buttons your site/Square renders later
    if (window.MutationObserver && CONFIG.disableBuyButtons) {
      var pending = false;
      new MutationObserver(function () {
        if (pending) return; pending = true;
        setTimeout(function () { pending = false; scanButtons(); }, 150);
      }).observe(document.body, { childList: true, subtree: true });
    }
  }

  // Public hooks: add onclick="WGGPreorder.open()" to any button of your own
  window.WGGPreorder = { open: function () { openPopup('manual'); }, close: closePopup, config: CONFIG };

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start);
  else start();
})();
