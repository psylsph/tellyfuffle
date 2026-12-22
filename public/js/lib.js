// Shared browser helpers for the TV and phone pages. No dependencies.

/**
 * Build an element. Text children become text nodes, so user text is never parsed as HTML.
 * attrs: class, style (object), on* handlers, dataset (object), any other attribute.
 */
export function h(tag, attrs, ...children) {
  const el = document.createElement(tag);
  if (attrs) {
    for (const [k, v] of Object.entries(attrs)) {
      if (v == null || v === false) continue;
      if (k === 'class') el.className = Array.isArray(v) ? v.filter(Boolean).join(' ') : v;
      else if (k === 'style' && typeof v === 'object') Object.assign(el.style, v);
      else if (k === 'dataset') Object.assign(el.dataset, v);
      else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2), v);
      else if (k === 'text') el.textContent = v;
      else if (k in el && typeof v !== 'string') el[k] = v;
      else el.setAttribute(k, v === true ? '' : String(v));
    }
  }
  append(el, children);
  return el;
}

function append(el, children) {
  for (const c of children) {
    if (c == null || c === false) continue;
    if (Array.isArray(c)) append(el, c);
    else if (c instanceof Node) el.appendChild(c);
    else el.appendChild(document.createTextNode(String(c)));
  }
}

/** Parse fixed, trusted SVG markup written in this codebase. Never pass user text. */
function svg(markup) {
  const t = document.createElement('template');
  t.innerHTML = markup.trim();
  return t.content.firstChild;
}

// ---- art ------------------------------------------------------------------

/** A paper crown in the team's colour. */
export function crown(colour, cls = 'crown') {
  const el = svg(`<svg class="${cls}" viewBox="0 0 64 44" aria-hidden="true">
    <path d="M4 40 L4 12 L18 24 L32 4 L46 24 L60 12 L60 40 Z" fill="currentColor" class="ink-line" stroke-width="3" stroke-linejoin="round"/>
    <path d="M4 33 L60 33" stroke="rgba(255,255,255,.55)" stroke-width="3" stroke-dasharray="5 4"/>
  </svg>`);
  el.style.color = colour;
  return el;
}

/** A round pie with a star on the lid. */
export function pie(cls = 'pie') {
  return svg(`<svg class="${cls}" viewBox="0 0 64 64" aria-hidden="true">
    <circle cx="32" cy="34" r="27" fill="#B86E25" class="ink-line" stroke-width="3"/>
    <circle cx="32" cy="32" r="23" fill="#E0A458"/>
    <path d="M32 16 L36.4 26.6 L47.8 27.4 L39.1 34.7 L41.8 45.8 L32 39.8 L22.2 45.8 L24.9 34.7 L16.2 27.4 L27.6 26.6 Z" fill="#F6D7A7" stroke="#B86E25" stroke-width="2" stroke-linejoin="round"/>
  </svg>`);
}

/** A plain round sprout with loose leaves. No face. */
export function sprout(cls = 'sprout') {
  return svg(`<svg class="${cls}" viewBox="0 0 64 64" aria-hidden="true">
    <circle cx="32" cy="34" r="24" fill="#6E9A2F" class="ink-line" stroke-width="3"/>
    <path d="M14 30 C20 18 30 14 34 12 C30 22 30 34 32 56" fill="none" stroke="#3F6B1E" stroke-width="3" stroke-linecap="round"/>
    <path d="M50 28 C44 20 38 16 34 12" fill="none" stroke="#3F6B1E" stroke-width="3" stroke-linecap="round"/>
    <path d="M20 44 C26 40 34 40 44 46" fill="none" stroke="#9CC25A" stroke-width="3" stroke-linecap="round"/>
    <path d="M8 22 C2 12 10 6 18 12 C16 18 12 22 8 22 Z" fill="#9CC25A" class="ink-line" stroke-width="2.5"/>
    <path d="M56 20 C64 12 58 4 50 10 C50 16 52 20 56 20 Z" fill="#9CC25A" class="ink-line" stroke-width="2.5"/>
  </svg>`);
}

// ---- theme ------------------------------------------------------------------

/** Match the page's colours, browser bar and tab icon to the room's theme. */
export function applyTheme(theme) {
  if (!theme || document.documentElement.dataset.theme === theme.id) return;
  document.documentElement.dataset.theme = theme.id;
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', theme.colour);
  document.querySelector('link[rel="icon"]')?.setAttribute('href', theme.icon);
}

// ---- storage ----------------------------------------------------------------

export const store = {
  get(key) { try { return localStorage.getItem(key); } catch { return null; } },
  set(key, value) { try { localStorage.setItem(key, value); } catch { /* private mode */ } },
  remove(key) { try { localStorage.removeItem(key); } catch { /* private mode */ } },
};

// ---- network ----------------------------------------------------------------

export async function post(url, body) {
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    const data = await res.json().catch(() => ({}));
    return res.ok ? { ok: true, ...data } : { ok: false, error: data.error ?? 'Something went wrong.', gone: data.gone };
  } catch {
    return { ok: false, error: "Can't reach the game. Check you're on the same Wi-Fi." };
  }
}

/**
 * Open a state stream that survives phones locking and Wi-Fi blips.
 * onState(state) gets every full state; onGone(reason) when the server says the token is dead;
 * onStatus(connected) when the link goes up or down.
 */
export function stream(url, { onState, onGone, onStatus }) {
  let es = null;
  let stopped = false;
  let retry = null;

  function open() {
    if (stopped) return;
    clearTimeout(retry);
    es?.close();
    es = new EventSource(url);
    es.onopen = () => onStatus?.(true);
    es.onmessage = (e) => {
      try { onState(JSON.parse(e.data)); } catch (err) { console.error(err); }
    };
    es.addEventListener('gone', (e) => {
      stop();
      let reason = 'unknown';
      try { reason = JSON.parse(e.data).reason; } catch { /* keep default */ }
      onGone?.(reason);
    });
    es.onerror = () => {
      onStatus?.(false);
      // EventSource retries by itself unless the connection is CLOSED.
      if (es.readyState === EventSource.CLOSED) retry = setTimeout(open, 2000);
    };
  }

  function onVisible() {
    if (document.visibilityState === 'visible' && (!es || es.readyState === EventSource.CLOSED)) open();
  }
  function onOnline() { if (!es || es.readyState !== EventSource.OPEN) open(); }

  function stop() {
    stopped = true;
    clearTimeout(retry);
    es?.close();
    document.removeEventListener('visibilitychange', onVisible);
    window.removeEventListener('online', onOnline);
    window.removeEventListener('pageshow', onVisible);
  }

  document.addEventListener('visibilitychange', onVisible);
  window.addEventListener('online', onOnline);
  window.addEventListener('pageshow', onVisible);
  open();
  return { stop, reopen: open };
}

// ---- time ---------------------------------------------------------------------

/** Turn the server's remaining milliseconds into a local deadline, since phone clocks differ. */
export function localDeadline(remainingMs) {
  return remainingMs == null ? null : performance.now() + remainingMs;
}

export function secondsLeft(deadline) {
  return deadline == null ? null : Math.max(0, Math.ceil((deadline - performance.now()) / 1000));
}

export function ordinal(n) {
  const s = ['th', 'st', 'nd', 'rd'];
  const v = n % 100;
  return n + (s[(v - 20) % 10] || s[v] || s[0]);
}

export const reducedMotion = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

// ---- AI teams --------------------------------------------------------------

/** The "AI" label shown next to an AI team's name on every screen. */
export function aiTag(team) {
  return team?.bot ? h('span', { class: 'tag ai', title: 'AI team' }, 'AI') : null;
}

/** A team's name as plain text, marked "(AI)" for an AI team. */
export function teamLabel(team) {
  if (!team) return '';
  return team.bot ? `${team.name} (AI)` : team.name;
}
