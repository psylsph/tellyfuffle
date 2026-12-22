// One More Present: art and wording shared by the TV and phone pages. Fixed markup only.

import { h, crown } from '/js/lib.js';

export function loadCss() {
  if (document.getElementById('omp-css')) return;
  document.head.append(h('link', { id: 'omp-css', rel: 'stylesheet', href: '/games/one-more-present/client.css' }));
}

function svg(markup) {
  const t = document.createElement('template');
  t.innerHTML = markup.trim();
  return t.content.firstChild;
}

/** The hat, upside down with slips poking out. */
export function hat(cls = 'hat') {
  return svg(`<svg class="${cls}" viewBox="0 0 200 170" aria-hidden="true">
    <g class="ink-line" stroke-width="4" stroke-linejoin="round">
      <path d="M62 44 L78 6 L102 14 L92 46 Z" fill="var(--paper)"/>
      <path d="M96 44 L112 2 L136 12 L124 46 Z" fill="var(--highlight)"/>
      <path d="M126 46 L150 16 L166 34 L146 54 Z" fill="var(--paper)"/>
      <path d="M38 50 L52 148 Q100 170 148 148 L162 50 Z" fill="var(--accent)"/>
      <path d="M42 78 Q100 98 158 78 L155 100 Q100 120 45 100 Z" fill="var(--highlight)"/>
      <path d="M8 50 Q100 22 192 50 Q100 82 8 50 Z" fill="var(--accent)"/>
      <path d="M38 50 Q100 36 162 50 Q100 66 38 50 Z" fill="var(--ink)"/>
    </g>
  </svg>`);
}

/** A wrapped present with its number on the tag. */
export function parcel(number, cls = 'parcel') {
  const el = h('div', { class: cls }, svg(`<svg viewBox="0 0 160 160" aria-hidden="true">
    <g class="ink-line" stroke-width="4" stroke-linejoin="round">
      <path d="M80 44 C52 4 22 18 34 38 C42 50 64 48 80 44 C96 48 118 50 126 38 C138 18 108 4 80 44 Z" fill="var(--highlight)"/>
      <rect x="14" y="44" width="132" height="106" rx="8" fill="var(--accent)"/>
      <rect x="68" y="44" width="24" height="106" fill="var(--highlight)"/>
    </g>
  </svg>`), number == null ? null : h('span', { class: 'parcel-number' }, String(number)));
  return el;
}

export const player = (g, id) => g.players.find((p) => p.id === id);
export const nameOf = (g, id) => player(g, id)?.name ?? 'Someone who left';
export const heldBy = (g, id) => g.presents.filter((p) => p.holder === id);
/** Once the names are all drawn, tape and steals left no longer matter. */
export const settled = (p) => ({ ...p, taped: false, lastSteal: false });
export const plural = (n, one, many = one + 's') => `${n} ${n === 1 ? one : many}`;

export function who(p) {
  if (!p) return h('span', { class: 'who' }, 'Someone who left');
  return h('span', { class: ['who', !p.connected && 'away'] }, crown(p.colour), h('span', { class: 'name' }, p.name));
}

/** A present's number, how often it's been stolen, and whether it can be again. */
export function chip(p, cls = '') {
  const label = [`Number ${p.number}`, p.steals ? `stolen ${plural(p.steals, 'time')}` : null,
    p.taped ? 'taped up' : p.lastSteal ? 'one steal left' : null].filter(Boolean).join(', ');
  return h('span', { class: ['present-chip', p.taped && 'taped', p.lastSteal && 'last-steal', cls], role: 'img', 'aria-label': label },
    h('b', null, String(p.number)),
    p.steals ? h('small', null, `×${p.steals}`) : null,
    p.taped ? h('small', null, '🔒') : p.lastSteal ? h('small', null, '⚠') : null);
}

/** What just happened, in one line. */
export function resultLine(g) {
  const r = g.last;
  if (!r) return 'Back to the hat.';
  const name = nameOf(g, r.playerId);
  switch (r.type) {
    case 'take': return r.timeUp ? `Time's up! ${name} gets number ${r.present}.` : `${name} took number ${r.present}.`;
    case 'steal': return `${name} stole number ${r.present} from ${nameOf(g, r.from)}!`;
    case 'skip': return r.timeUp ? `Time's up, and the pile is empty: nothing for ${name}.` : `There's nothing left for ${name} to take or steal.`;
    case 'undone': return `Undone. ${name}'s slip is back on top of the hat.`;
    case 'left': return `${r.name} has left. Any presents go back in the pile.`;
  }
  return '';
}

export function stealRule(limit) {
  return limit ? `Taped up after ${plural(limit, 'steal')}` : 'No limit on steals';
}
