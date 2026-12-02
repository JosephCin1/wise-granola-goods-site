// =====================================================================
// founder.js — builds the "Meet the Founder" section from founderCopy.
// The words live in founder-copy.js. Each [data-founder] slot in
// index.html is filled by its own renderer below; if its copy is
// missing (or the slot is deleted from the HTML), that block is skipped.
// =====================================================================

import { founderCopy as C } from './founder-copy.js';

function el(tag, className, text) {
  const n = document.createElement(tag);
  if (className) n.className = className;
  if (text != null) n.textContent = text;
  return n;
}

const has = (v) => Array.isArray(v) ? v.length > 0 : Boolean(v);

const RENDER = {
  heading(slot) {
    if (!has(C.heading)) return false;
    slot.textContent = C.heading;
  },

  tagline(slot) {
    if (!has(C.tagline)) return false;
    slot.textContent = C.tagline;
  },

  name(slot) {
    if (!has(C.name)) return false;
    slot.textContent = C.name;
  },

  role(slot) {
    if (!has(C.role)) return false;
    slot.textContent = C.role;
  },

  shortBio(slot) {
    if (!has(C.shortBio)) return false;
    slot.textContent = C.shortBio;
  },

  fullBio(slot) {
    if (!has(C.fullBio)) return false;
    const details = el('details', 'founder-full');
    details.append(el('summary', null, C.fullBioLabel || 'Read the full story'));
    const body = el('div', 'founder-full-body');
    for (const p of [].concat(C.fullBio)) body.append(el('p', null, p));
    details.append(body);
    slot.replaceChildren(details);
  },

  timeline(slot) {
    if (!has(C.timeline)) return false;
    if (C.timelineTitle) slot.append(el('h3', 'founder-subhead', C.timelineTitle));
    const ol = el('ol', 'founder-timeline');
    const items = [...C.timeline].sort((a, b) => Number(a.year) - Number(b.year));
    for (const item of items) {
      const li = el('li', 'founder-step');
      li.append(el('span', 'founder-year', String(item.year)));
      const body = el('div', 'founder-step-body');
      body.append(el('strong', null, item.title), el('p', null, item.text));
      li.append(body);
      ol.append(li);
    }
    slot.append(ol);
  },

  values(slot) {
    if (!has(C.values)) return false;
    if (C.valuesTitle) slot.append(el('h3', 'founder-subhead', C.valuesTitle));
    const grid = el('div', 'founder-values');
    for (const v of C.values) {
      const card = el('div', 'founder-value');
      card.append(el('strong', null, v.title), el('p', null, v.text));
      grid.append(card);
    }
    slot.append(grid);
  },

  quote(slot) {
    if (!C.quote || !has(C.quote.text)) return false;
    const fig = el('figure', 'founder-quote');
    fig.append(el('blockquote', 'ceo-quote', `“${C.quote.text}”`));
    if (C.quote.cite) fig.append(el('figcaption', 'ceo-name', `— ${C.quote.cite}`));
    slot.replaceChildren(fig);
  }
};

function renderFounder() {
  for (const slot of document.querySelectorAll('[data-founder]')) {
    const render = RENDER[slot.dataset.founder];
    if (!render) continue;
    try {
      if (render(slot) === false) slot.remove();
    } catch (err) {
      // One broken block never takes down the rest.
      console.error('founder block failed:', slot.dataset.founder, err);
      slot.remove();
    }
  }
}

renderFounder();
