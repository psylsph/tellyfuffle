// Pieces of the phone lobby that every game shares: the captain's game picker,
// renaming a team, and removing teams.

import { h, crown, aiTag } from './lib.js';

function busy(fn) {
  return async (e) => {
    const b = e.currentTarget;
    if (b.disabled) return;
    b.disabled = true;
    try { await fn(e); } finally { b.disabled = false; }
  };
}

/** The TV lobby's game switcher: a big row of game names, shown when there is more than one game. */
export function tvGamePicker(state, api) {
  if ((state.games?.length ?? 0) < 2) return null;
  return h('div', { class: 'tv-games', role: 'group', 'aria-label': 'Game' },
    state.games.map((g) => {
      const on = g.id === state.gameId;
      return h('button', {
        type: 'button',
        class: ['btn', 'tv-game', on && 'on'],
        'aria-pressed': String(on),
        onclick: async (e) => {
          e.currentTarget.blur();
          if (on) return;
          const r = await api.action('pickGame', { gameId: g.id });
          if (!r.ok) api.flash(r.error);
        },
      }, on ? '✓ ' + g.name : g.name);
    }));
}

/** Captain only, lobby only, and only when there is more than one game. */
export function gamePicker(state, api) {
  if (!state.you?.captain || (state.games?.length ?? 0) < 2) return null;
  return h('fieldset', { class: 'seg game-picker' },
    h('legend', null, 'Game'),
    state.games.map((g) => {
      const on = g.id === state.gameId;
      return h('button', {
        type: 'button',
        class: ['btn', 'seg-btn', on && 'on'],
        'aria-pressed': String(on),
        onclick: busy(() => (on ? null : api.action('pickGame', { gameId: g.id }))),
      }, on ? '✓ ' + g.name : g.name);
    }));
}

const THEME_CHOICES = [['auto', 'Auto'], ['festive', 'Festive'], ['all-year', 'All Year']];

/** Captain only, lobby only: the look of the TV and every phone. Auto follows the date. */
export function themePicker(state, api) {
  if (!state.you?.captain || !state.theme) return null;
  return h('fieldset', { class: 'seg' },
    h('legend', null, 'Theme'),
    THEME_CHOICES.map(([id, name]) => {
      const on = id === state.theme.setting;
      return h('button', {
        type: 'button',
        class: ['btn', 'seg-btn', on && 'on'],
        'aria-pressed': String(on),
        onclick: busy(() => (on ? null : api.action('theme', { theme: id }))),
      }, on ? '✓ ' + name : name);
    }));
}

/**
 * A rename form whose text box is never overwritten while it has focus.
 * Returns { el, update(state) }.
 */
export function renameForm(api) {
  const input = h('input', {
    id: 'rename', type: 'text', maxlength: 40, autocomplete: 'off', autocapitalize: 'words', enterkeyhint: 'done',
  });
  let editing = false;
  input.addEventListener('focus', () => { editing = true; });
  input.addEventListener('blur', () => { editing = false; });
  const el = h('form', {
    class: 'rename',
    async onsubmit(e) {
      e.preventDefault();
      const r = await api.action('rename', { name: input.value });
      if (r.ok) { input.blur(); api.toast('Name changed.'); }
    },
  }, h('label', { for: 'rename' }, 'Team Name'),
  h('div', { class: 'row' }, input, h('button', { type: 'submit', class: 'btn' }, 'Change')));
  return {
    el,
    update(state) { if (!editing) input.value = state.you?.name ?? ''; },
  };
}

const keptRemove = h('details', { class: 'remove-teams' }, h('summary', null, 'Remove A Team'));

/** The captain's "Remove A Team" list. The same element is reused so it stays open. */
export function removeTeams(state, api) {
  const others = state.teams.filter((t) => t.id !== state.you?.id);
  if (!state.you?.captain || !others.length) return null;
  keptRemove.replaceChildren(keptRemove.firstChild, h('ul', null, others.map((t) => h('li', null,
    h('span', { class: 'who' }, crown(t.colour), h('span', { class: 'labels' },
      h('span', { class: 'name' }, t.name),
      aiTag(t),
      t.connected ? null : h('span', { class: 'tag away' }, 'Away'))),
    h('button', {
      type: 'button',
      class: 'btn danger ghost small',
      'aria-label': `Remove ${t.name}`,
      onclick: busy(async () => {
        if (confirm(`Remove ${t.name} from the game?`)) await api.action('removeTeam', { teamId: t.id });
      }),
    }, 'Remove'),
  ))));
  return keptRemove;
}

// ---- AI settings (captain only, opened from the lobby) -----------------------------------

/**
 * The captain's lobby buttons for AI: "Add 2 AI Teams" when the server offers it (exactly one
 * human team), disabled with the reason if no model is ready; "Remove AI Teams"; "AI Settings".
 */
export function aiLobbyButtons(state, api) {
  if (!state.you?.captain) return null;
  const items = [];
  const offer = state.aiOffer;
  if (offer) {
    items.push(h('button', {
      type: 'button', class: 'btn big add-ai', disabled: !!offer.disabled,
      onclick: busy(() => api.action('addAiTeams')),
    }, '🤖 Add 2 AI Teams'));
    if (offer.disabled) items.push(h('p', { class: 'ai-warning' }, offer.disabled));
    else items.push(h('p', { class: 'small' }, 'Playing on your own? Two AI teams can join you.'));
    if (offer.note) items.push(h('p', { class: 'small' }, offer.note));
  }
  if (state.teams.some((t) => t.bot)) {
    items.push(h('button', {
      type: 'button', class: 'btn small',
      onclick: busy(() => api.action('removeAiTeams')),
    }, 'Remove AI Teams'));
  }
  if (state.ai) {
    items.push(h('button', { type: 'button', class: 'btn ghost small', onclick: () => api.openAiSettings?.() }, '⚙ AI Settings'));
  }
  return items.length ? h('div', { class: 'ai-lobby' }, items) : null;
}

/**
 * The AI settings screen. Built once and updated in place, so the drop-down and switch keep
 * focus and position while states arrive. Returns { el, update(state) }.
 */
export function aiSettingsPanel(api, onClose) {
  const status = h('p', { class: 'ai-status', role: 'status' });
  const select = h('select', {
    id: 'ai-model',
    onchange: async () => {
      if (!select.value) return;
      await api.action('aiModel', { model: select.value });
    },
  });
  const refresh = h('button', {
    type: 'button', class: 'btn small',
    onclick: busy(() => api.action('aiRefresh')),
  }, '↻ Refresh');
  const phiSwitch = h('input', {
    type: 'checkbox', id: 'ai-phi4', role: 'switch',
    onchange: async () => {
      const r = await api.action('aiAlwaysPhi4', { on: phiSwitch.checked });
      if (!r.ok) phiSwitch.checked = !phiSwitch.checked;
    },
  });
  const phiInfo = h('div', { class: 'ai-phi4' });
  const warning = h('p', { class: 'ai-warning', role: 'alert' });
  const inUse = h('div', { class: 'ai-in-use' });
  const builtinInfo = h('p', { class: 'small', role: 'status' });
  const testResult = h('p', { class: 'ai-test-result', role: 'status' });
  const testBtn = h('button', { type: 'button', class: 'btn', onclick: busy(() => api.action('aiTest')) }, 'Test');
  const footnote = h('p', { class: 'small' });
  let optionsKey = '';

  const el = h('section', { class: 'ai-panel', 'aria-labelledby': 'ai-title' },
    h('div', { class: 'ai-head' },
      h('h1', { id: 'ai-title' }, 'AI Settings'),
      h('button', { type: 'button', class: 'btn primary small', onclick: () => onClose() }, 'Done')),
    status,
    h('label', { for: 'ai-model', class: 'field-label' }, 'Model'),
    h('div', { class: 'row' }, select, refresh),
    h('label', { class: 'switch', for: 'ai-phi4' }, phiSwitch, h('span', { class: 'track', 'aria-hidden': 'true' }), h('span', null, 'Always Use Phi4')),
    phiInfo,
    warning,
    inUse,
    builtinInfo,
    h('div', { class: 'row test-row' }, testBtn, testResult),
    footnote);

  function fillOptions(ai) {
    const own = ai.builtin?.installed ? ai.builtin : null;
    const missing = ai.model && ai.model !== ai.builtin?.id && !ai.models.includes(ai.model) ? ai.model : null;
    const key = JSON.stringify([ai.models, ai.model, own?.name]);
    if (key === optionsKey || document.activeElement === select) return;
    optionsKey = key;
    const opts = [h('option', { value: '', disabled: true }, ai.models.length || own ? 'Pick a model…' : 'No models found')];
    if (missing) opts.push(h('option', { value: missing, disabled: true }, `${missing} (gone)`));
    if (own) opts.push(h('option', { value: own.id }, `Built-in (${own.name})`));
    for (const id of ai.models) opts.push(h('option', { value: id }, id));
    select.replaceChildren(...opts);
    select.value = ai.model ?? '';
  }

  return {
    el,
    update(state) {
      const ai = state.ai;
      if (!ai) return;
      if (ai.status === 'ok') status.textContent = `● Connected: ${ai.kind} at ${ai.baseUrl}`;
      else if (ai.status === 'checking') status.textContent = `… Checking ${ai.baseUrl}`;
      else if (ai.status === 'error' && ai.fallback) status.textContent = `No model server, so the built-in model is ready to play. (${ai.error})`;
      else if (ai.status === 'error') status.textContent = `⚠ Not connected. ${ai.error}`;
      else status.textContent = `Model server: ${ai.baseUrl}`;
      status.className = ['ai-status', ai.status === 'error' && ai.fallback ? 'fallback' : ai.status].join(' ');

      fillOptions(ai);
      select.disabled = ai.alwaysPhi4 || !(ai.models.length || ai.builtin?.installed);
      refresh.disabled = ai.status === 'checking';
      phiSwitch.checked = !!ai.alwaysPhi4;

      // Phi4: which model it means, or a choice to make, or why there isn't one.
      const p = ai.phi4;
      const bits = [];
      if (ai.alwaysPhi4) {
        if (p.needsChoice) {
          bits.push(h('p', null, 'There are several Phi-4 models. Which one?'),
            h('div', { class: 'seg' }, p.matches.map((id) => h('button', {
              type: 'button', class: ['btn', 'seg-btn', id === p.choice && 'on'],
              onclick: busy(() => api.action('aiPhi4Choice', { model: id })),
            }, id))));
        } else if (p.model) {
          bits.push(h('p', { class: 'small' }, p.fromEnv ? `Phi4 is ${p.model} (from PHI4_MODEL).` : `Phi4 is ${p.model}.`));
          if (p.matches.length > 1 && !p.fromEnv) {
            bits.push(h('div', { class: 'seg' }, p.matches.map((id) => h('button', {
              type: 'button', class: ['btn', 'seg-btn', id === p.model && 'on'],
              onclick: busy(() => api.action('aiPhi4Choice', { model: id })),
            }, id))));
          }
        } else if (p.error) bits.push(h('p', { class: 'ai-warning' }, p.error));
      }
      phiInfo.replaceChildren(...bits);

      warning.textContent = ai.warning ?? '';
      inUse.replaceChildren(ai.inUse
        ? h('p', null, 'In use: ', h('strong', null, ai.inUse), ai.fallback && ai.status !== 'error' ? `. ${ai.fallback}` : '')
        : h('p', { class: 'ai-warning' }, 'No model in use. ', ai.reason ?? ''));

      const t = ai.test;
      testBtn.disabled = t?.state === 'running' || ai.status === 'checking';
      if (!t) testResult.textContent = '';
      else if (t.state === 'running') testResult.textContent = 'Asking the model…';
      else if (t.state === 'ok') testResult.textContent = `✓ Replied in ${(t.ms / 1000).toFixed(1)} s${t.reply ? `: “${t.reply}”` : ''}`;
      else testResult.textContent = `✗ ${t.error}`;
      testResult.className = ['ai-test-result', t?.state].filter(Boolean).join(' ');

      const b = ai.builtin;
      builtinInfo.textContent = !b ? ''
        : !b.installed ? 'To have a built-in model as a backup, run "npm run get-model" on this computer.'
          : b.state === 'starting' ? 'The built-in model is starting…'
            : b.state === 'error' ? `⚠ ${b.error}` : '';

      footnote.textContent = `The model server is set on the server with AI_BASE_URL. API key: ${ai.keySet ? 'set' : 'not set'}.`;
    },
  };
}
