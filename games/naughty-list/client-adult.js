// The Naughty List: the adults-only parts of the TV and phone views. The server only serves this
// file (and client-adult.css) when the adult content pack is set up, and the views only load it
// when the game says so. Without the pack, no client ever sees this wording.

import { h } from '/js/lib.js';

if (!document.getElementById('nl-adult-css')) {
  document.head.append(h('link', { id: 'nl-adult-css', rel: 'stylesheet', href: '/games/naughty-list/client-adult.css' }));
}

const badge = (text = 'Adults Only', cls = '') => h('span', { class: 'badge adults ' + cls }, text);

// ---- TV ------------------------------------------------------------------------------

export const tv = {
  /** In the top bar, all through a Naughty game. */
  badge: (g) => (g.adultsOnly ? badge() : null),

  /** The lobby's version line. */
  version: (g) => (g.settings.version === 'naughty'
    ? badge('Naughty · Adults Only')
    : h('span', { class: 'badge nice' }, 'Nice · For Everyone')),

  /** The cover shown while phones choose to join in or sit out. */
  consent: (g) => h('div', { class: 'cover' },
    h('p', { class: 'badge adults huge' }, 'Adults Only'),
    h('p', { class: 'cover-msg' }, 'Everyone choose on your phone: count me in, or sit this one out.'),
    g.noisy ? h('p', { class: 'secret-note' }, '📣 Noisy Yes is on. If you answer yes, the captain can make your phone give you away.') : null,
    h('p', { class: 'count' }, `${g.optedIn} in so far`),
    h('p', { class: 'hint' }, 'The captain starts once everyone has chosen.')),
};

// ---- phone ---------------------------------------------------------------------------

let confirming = false; // the captain's 18+ check before a Naughty game
let forcing = false; // ...started with Force play

/**
 * Phone pieces. `ui` holds the phone view's helpers: { button, busy, seg, rerender }.
 */
export const phone = {
  badge: (g) => (g.adultsOnly ? badge() : null),

  /** Version picker for the captain's lobby box. */
  version(s, api, ui) {
    const naughty = s.game.settings.version === 'naughty';
    if (!naughty) confirming = false;
    return [
      ui.seg('Version', 'version', ['nice', 'naughty'], (v) => (v === 'nice' ? 'Nice' : 'Naughty (18+)')),
      naughty ? h('p', { class: 'small' }, 'Adults only: grown-up secrets, drink and flirting. Nothing explicit.') : null,
    ];
  },

  /** The Start button, or for Naughty the 18+ check that replaces it. Null: use the usual one. */
  start(s, api, ui, need) {
    if (s.game.settings.version !== 'naughty') return null;
    if (!confirming) {
      return [
        ui.button(need ? `Need ${need} More ${need === 1 ? 'Person' : 'People'}` : 'Start The Game',
          () => { confirming = true; forcing = false; ui.rerender(); }, 'big primary', { disabled: need > 0 }),
        need ? ui.button('Force Play Anyway', () => { confirming = true; forcing = true; ui.rerender(); }, 'ghost force') : null,
      ];
    }
    return h('div', { class: 'adult-check', role: 'group', 'aria-label': 'Adults Only Check' },
      h('p', null, h('strong', null, 'Is everyone playing 18 or over?')),
      h('p', { class: 'small' }, 'Each phone will still choose to join in or sit out.'),
      ui.button("Yes, Everyone's 18+", ui.busy(async () => {
        const r = await api.action('start', forcing ? { adults: true, force: true } : { adults: true });
        if (r.ok) confirming = false;
      }), 'big primary'),
      ui.button('Cancel', () => { confirming = false; ui.rerender(); }, 'ghost'));
  },

  /** Captain's Hide screen button: one tap, never inside the closed menu. */
  hide(g, api, ui) {
    if (!g.adultsOnly || g.phase === 'end') return null;
    return ui.button(g.hidden ? 'Show The Game On The TV Again' : 'Hide Screen', ui.busy(() => api.action('hide')),
      'big ' + (g.hidden ? 'primary' : 'hide'));
  },

  consentScreen(state, api, ui) {
    const el = h('div', { class: 'consent' },
      h('p', { class: 'badge adults big' }, 'Adults Only'),
      h('p', { class: 'big-msg' }, 'This round is for grown-ups.'),
      h('p', null, 'Statements are about drink, flirting and parties. Nothing explicit, but not for children.'),
      ui.noisyNotice(state.game),
      h('div', { class: 'consent-buttons' },
        ui.button("I'm 18+, Count Me In", ui.busy(() => { ui.unlockSound(state.game); return api.action('optIn'); }), 'big primary'),
        ui.button('Sit This One Out', ui.busy(() => api.action('sitOut')), 'big')));
    return { el, update() {} };
  },

  sittingOutScreen(state, api, ui) {
    const body = h('div', { class: 'sitting-out' });
    return {
      el: body,
      update(s) {
        const g = s.game;
        ui.set(body,
          h('p', { class: 'big-msg' }, 'Sitting This One Out'),
          h('p', null, 'Have a mince pie. The game will be back to everyone soon.'),
          g.consent === 'out' ? ui.noisyNotice(g) : null,
          g.consent === 'out' ? ui.button("I'm 18+, Count Me In After All", ui.busy(() => api.action('optIn')), 'ghost') : null);
      },
    };
  },

  waitingToBeginScreen(state, api, ui) {
    const body = h('div', { class: 'waiting' });
    return {
      el: body,
      update(s) {
        const g = s.game;
        const short = g.optedIn < s.minTeams;
        ui.set(body,
          h('p', { class: 'big-msg' }, "You're In"),
          h('p', null, `${g.optedIn} ${g.optedIn === 1 ? 'person has' : 'people have'} said count me in.`),
          ui.noisyNotice(g),
          s.you?.captain
            ? [
              ui.button(short ? `Need ${s.minTeams - g.optedIn} More` : 'Start', ui.busy(() => api.action('begin')), 'big primary', { disabled: short }),
              short && g.optedIn > 0 ? ui.button('Force Play Anyway', ui.busy(() => api.action('begin', { force: true })), 'ghost force') : null,
            ]
            : h('p', { class: 'small wait' }, 'The captain starts once everyone has chosen.'),
          ui.button('Sit This One Out', ui.busy(() => api.action('sitOut')), 'ghost'));
      },
    };
  },
};
