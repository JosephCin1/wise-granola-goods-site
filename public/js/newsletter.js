// =====================================================================
// newsletter.js — the newsletter signup card that slides up after a visitor
// has scrolled part of the way down, plus the "join" button on the
// thank-you screen. Settings: NEWSLETTER in config/business.js.
//
// Shown once per visitor: after "No thanks" or signing up it stays hidden
// (remembered in this browser). Never shown during checkout.
// =====================================================================

const SEEN_KEY = 'wgg.newsletter';
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

function remembered() {
  try { return localStorage.getItem(SEEN_KEY) || ''; } catch { return ''; }
}
export function rememberNewsletter(value) {
  try { localStorage.setItem(SEEN_KEY, value); } catch { /* private mode: fine */ }
}
export function alreadyJoined() {
  return remembered() === 'joined';
}

export async function joinNewsletter(email, source, name = '') {
  const res = await fetch('/api/newsletter', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, source, name })
  });
  const out = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(out.error || 'Could not sign you up. Please try again.');
  rememberNewsletter('joined');
  return out;
}

/**
 * @param {object} cfg  NEWSLETTER from /api/config: { enabled, scrollPercent, title, text }
 * @param {() => boolean} isBusy  returns true while checkout or the bag is open
 */
export function initNewsletterPrompt(cfg, isBusy = () => false) {
  if (!cfg || !cfg.enabled || remembered()) return;
  const pct = Math.min(90, Math.max(10, Number(cfg.scrollPercent) || 50));

  const card = document.createElement('aside');
  card.className = 'nl-card';
  card.setAttribute('aria-labelledby', 'nlTitle');
  card.hidden = true;
  card.innerHTML = `
    <button type="button" class="nl-close" aria-label="Close">✕</button>
    <h2 id="nlTitle">${esc(cfg.title)}</h2>
    <p>${esc(cfg.text)}</p>
    <form class="nl-form" novalidate>
      <label class="visually-hidden" for="nlEmail">Email</label>
      <input id="nlEmail" type="email" autocomplete="email" placeholder="you@example.com" required>
      <input type="text" name="company" tabindex="-1" autocomplete="off" class="nl-hp" aria-hidden="true">
      <button class="btn btn-primary" type="submit">Sign me up</button>
    </form>
    <button type="button" class="link-btn nl-no">No thanks</button>
    <p class="nl-msg" role="status"></p>`;
  document.body.appendChild(card);

  const hide = (why) => {
    card.classList.remove('show');
    setTimeout(() => { card.hidden = true; }, 250);
    if (why) rememberNewsletter(why);
    window.removeEventListener('scroll', onScroll);
  };

  const onScroll = () => {
    if (!card.hidden || isBusy()) return;
    const max = document.documentElement.scrollHeight - window.innerHeight;
    if (max <= 0) return;
    if ((window.scrollY / max) * 100 >= pct) {
      card.hidden = false;
      requestAnimationFrame(() => card.classList.add('show'));
    }
  };
  window.addEventListener('scroll', onScroll, { passive: true });

  card.querySelector('.nl-close').addEventListener('click', () => hide('dismissed'));
  card.querySelector('.nl-no').addEventListener('click', () => hide('dismissed'));
  card.addEventListener('keydown', (e) => { if (e.key === 'Escape') hide('dismissed'); });

  card.querySelector('.nl-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const msg = card.querySelector('.nl-msg');
    const email = card.querySelector('#nlEmail').value.trim();
    if (card.querySelector('.nl-hp').value) return hide('dismissed');
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) { msg.textContent = 'Please enter a valid email.'; return; }
    const btn = card.querySelector('.nl-form button');
    btn.disabled = true;
    try {
      await joinNewsletter(email, 'scroll');
      card.querySelector('.nl-form').hidden = true;
      card.querySelector('.nl-no').hidden = true;
      msg.textContent = 'You\'re on the list. Thanks!';
      setTimeout(() => hide('joined'), 2200);
    } catch (err) {
      msg.textContent = err.message;
      btn.disabled = false;
    }
  });

  // Hide it if checkout or the bag opens.
  return { hideForNow: () => { if (!card.hidden) { card.classList.remove('show'); card.hidden = true; } } };
}
