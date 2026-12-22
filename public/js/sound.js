// Short Web Audio effects for the TV. Sound is on by default, but browsers only allow audio
// after a tap or key press, so it starts on the first one anywhere on the page.
// Safari can suspend the context (screen lock, AirPlay changes): the next tap resumes it.

let ctx = null;
let master = null;
let enabled = (() => { try { return localStorage.getItem('oso-sound') !== '0'; } catch { return true; } })();
const listeners = new Set();

function notify() { for (const fn of listeners) fn(enabled); }

function resumeOnTap() {
  if (enabled && !ctx) sound.enable();
  else if (ctx && ctx.state !== 'running') ctx.resume().catch(() => {});
}
document.addEventListener('pointerdown', resumeOnTap, true);
document.addEventListener('keydown', resumeOnTap, true);

export const sound = {
  get enabled() { return enabled; },
  /** True once the browser has let audio start (after the first tap or key press). */
  get ready() { return !!ctx; },
  onChange(fn) { listeners.add(fn); return () => listeners.delete(fn); },

  /** Must be called from a tap or key press. */
  enable() {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return false;
    if (!ctx) {
      ctx = new AC();
      master = ctx.createGain();
      master.gain.value = 0.5;
      master.connect(ctx.destination);
    }
    ctx.resume().catch(() => {});
    // A silent buffer unlocks iOS output.
    const b = ctx.createBuffer(1, 1, 22050);
    const src = ctx.createBufferSource();
    src.buffer = b;
    src.connect(master);
    src.start(0);
    enabled = true;
    notify();
    try { localStorage.removeItem('oso-sound'); } catch { /* ignore */ }
    return true;
  },

  disable() {
    enabled = false;
    notify();
    try { localStorage.setItem('oso-sound', '0'); } catch { /* ignore */ }
  },

  play(name) {
    if (!enabled || !ctx) return;
    if (ctx.state !== 'running') { ctx.resume().catch(() => {}); return; }
    const fx = EFFECTS[name];
    if (fx) fx(ctx.currentTime + 0.01);
  },
};

function tone(t, freq, dur, { type = 'sine', gain = 0.3, slideTo = null } = {}) {
  const o = ctx.createOscillator();
  const g = ctx.createGain();
  o.type = type;
  o.frequency.setValueAtTime(freq, t);
  if (slideTo) o.frequency.exponentialRampToValueAtTime(slideTo, t + dur);
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(gain, t + 0.015);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  o.connect(g).connect(master);
  o.start(t);
  o.stop(t + dur + 0.05);
}

const NOTE = (n) => 440 * 2 ** ((n - 69) / 12);

const EFFECTS = {
  join: (t) => {
    tone(t, NOTE(76), 0.18, { type: 'triangle' });
    tone(t + 0.1, NOTE(83), 0.3, { type: 'triangle' });
  },
  locked: (t) => tone(t, NOTE(84), 0.12, { type: 'sine', gain: 0.25 }),
  tick: (t) => tone(t, NOTE(96), 0.06, { type: 'square', gain: 0.08 }),
  pies: (t) => {
    [72, 76, 79, 84].forEach((n, i) => tone(t + i * 0.09, NOTE(n), 0.25, { type: 'triangle' }));
    [88].forEach((n) => tone(t + 0.4, NOTE(n), 0.5, { type: 'sine', gain: 0.2 }));
  },
  sprout: (t) => {
    tone(t, NOTE(60), 0.35, { type: 'sawtooth', gain: 0.12, slideTo: NOTE(55) });
    tone(t + 0.38, NOTE(55), 0.6, { type: 'sawtooth', gain: 0.12, slideTo: NOTE(48) });
  },
  eaten: (t) => {
    tone(t, NOTE(67), 0.12, { type: 'square', gain: 0.1 });
    tone(t + 0.12, NOTE(72), 0.12, { type: 'square', gain: 0.1 });
    tone(t + 0.24, NOTE(79), 0.3, { type: 'triangle', gain: 0.2 });
  },
  // Noisy Yes, on phones: three rising squeals, loud enough for a phone speaker.
  squeal: (t) => {
    [0, 0.45, 0.9].forEach((at, i) => {
      const top = 1500 + i * 350;
      tone(t + at, 650, 0.4, { type: 'sawtooth', gain: 0.8, slideTo: top });
      tone(t + at, 660, 0.4, { type: 'square', gain: 0.4, slideTo: top * 1.01 });
    });
  },
  // One More Present: a drum roll while the hat shakes, then a hit as the name comes out.
  drumroll: (t) => {
    for (let i = 0; i < 38; i++) tone(t + i * 0.05, i % 2 ? 118 : 104, 0.07, { type: 'triangle', gain: 0.1 + i * 0.006, slideTo: 70 });
  },
  reveal: (t) => {
    tone(t, 150, 0.35, { type: 'triangle', gain: 0.5, slideTo: 50 });
    [79, 84, 91].forEach((n) => tone(t + 0.04, NOTE(n), 0.6, { type: 'triangle', gain: 0.16 }));
  },
  // A sneaky tiptoe down, then a whoosh up.
  steal: (t) => {
    [70, 69, 68, 67].forEach((n, i) => tone(t + i * 0.13, NOTE(n), 0.1, { type: 'square', gain: 0.12 }));
    tone(t + 0.56, 220, 0.4, { type: 'sawtooth', gain: 0.2, slideTo: 1500 });
  },
  // Two rips of sticky tape.
  taped: (t) => {
    tone(t + 1, 900, 0.16, { type: 'sawtooth', gain: 0.14, slideTo: 2600 });
    tone(t + 1.22, 1000, 0.2, { type: 'sawtooth', gain: 0.14, slideTo: 3000 });
  },
  winner: (t) => {
    const seq = [[67, 0.15], [72, 0.15], [76, 0.15], [79, 0.3], [76, 0.15], [79, 0.7]];
    let at = t;
    for (const [n, d] of seq) {
      tone(at, NOTE(n), d + 0.05, { type: 'triangle', gain: 0.3 });
      tone(at, NOTE(n - 12), d + 0.05, { type: 'sine', gain: 0.15 });
      at += d;
    }
  },
};
