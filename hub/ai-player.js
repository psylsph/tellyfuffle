// Plays for one AI team. It is fed exactly the state that team's phone would get, and acts
// through the same room actions a phone uses. The game supplies only bots.turn(view, persona):
// what to ask the model, how to read its reply, and how to submit it.
//
// Timing: the request starts as soon as the question appears; the answer is submitted after a
// random 5 to 20 seconds (or when the reply arrives, if later). A team gives up and submits a
// blank shortly before the timer ends, or after 60 seconds (or the turn's own limitMs) with no timer. A reply for an earlier
// question is never used.

/**
 * The AI teams' personas. Names are fun; an "AI" label is added on every screen. The model has a
 * favourite answer to most questions, whoever asks, so it is asked for several and `picks` says
 * how likely this persona is to choose the first, second and so on.
 */
export const AI_PERSONAS = [
  { name: 'Robo Rudolph', temperature: 0.4, picks: [5, 3, 1, 1], flavour: 'You go for the most obvious, popular answer.' },
  { name: 'Tin Elf', temperature: 1.0, picks: [2, 3, 3, 2], flavour: 'You are a little cheeky, but you still want to match most people.' },
  { name: 'Clockwork Carol', temperature: 0.7, picks: [4, 3, 2, 1], flavour: 'You think like a typical grandparent.' },
  { name: 'Bauble Bot', temperature: 0.8, picks: [2, 3, 3, 2], flavour: 'You think like a typical ten-year-old.' },
];

/** Choose from a list, best first, by the persona's `picks` (evenly if it has none). */
export function pickFor(persona, list, random) {
  const weights = list.map((_, i) => (persona?.picks ? persona.picks[i] ?? 0 : 1));
  let at = random() * weights.reduce((a, b) => a + b, 0);
  return list.find((_, i) => (at -= weights[i]) < 0) ?? list[0];
}

/**
 * @param {object} o
 * @param {object} o.persona one of AI_PERSONAS
 * @param {number} o.seed this team's seed; each request uses the next one
 * @param {{chat: Function}|null} o.ai the model connection (hub/ai.js)
 * @param {() => object|undefined} o.kit the current game's bot kit ({ turn })
 * @param {(type: string, data?: object) => any} o.act send an action as this team
 * @param {() => number} [o.random]
 * @param {[number, number]} [o.thinkMs] when to show "locked in", after the question appears
 * @param {number} [o.limitMs] the most an AI team takes when there is no timer, unless the turn sets its own
 * @param {number} [o.marginMs] how long before the timer ends to give up
 * @param {(msg: string) => void} [o.log]
 */
export function createAiPlayer({
  persona, seed, ai, kit, act, random = Math.random,
  thinkMs = [5000, 20_000], limitMs = 60_000, marginMs = 1500, log = () => {},
}) {
  let current = null; // { key, ctrl, timers, submitted }
  let stopped = false;
  let nextSeed = seed;
  let warned = false;

  function cancel() {
    if (!current) return;
    current.ctrl.abort();
    current.timers.forEach(clearTimeout);
    current = null;
  }

  function later(task, ms, fn) {
    const t = setTimeout(fn, Math.max(0, ms));
    t.unref?.();
    task.timers.push(t);
  }

  function submit(task, turn, value) {
    if (stopped || current !== task || task.submitted) return;
    task.submitted = true;
    task.ctrl.abort();
    task.timers.forEach(clearTimeout);
    try {
      turn.submit(act, value);
    } catch (e) {
      log(`  ${persona.name}: could not submit (${e.message}).`);
    }
  }

  async function ask(task, turn, timeoutMs) {
    for (let attempt = 0; attempt < 2; attempt++) {
      if (current !== task || task.ctrl.signal.aborted) return undefined;
      try {
        const text = await ai.chat(turn.messages, {
          maxTokens: turn.maxTokens, temperature: persona.temperature,
          seed: nextSeed++, signal: task.ctrl.signal, timeoutMs,
        });
        if (current !== task) return undefined; // a late reply: the question has moved on
        const value = turn.parse(text, random);
        if (value != null) return value;
      } catch (e) {
        if (current !== task || e?.aborted) return undefined;
        if (!warned) { warned = true; log(`  ${persona.name}: ${e.message}`); }
      }
    }
    return null; // twice invalid or failed: submit a blank
  }

  function start(turn) {
    const task = { key: turn.key, ctrl: new AbortController(), timers: [], submitted: false };
    current = task;
    const started = Date.now();
    const limit = turn.remainingMs != null ? Math.max(0, turn.remainingMs - marginMs) : turn.limitMs ?? limitMs;
    const [lo, hi] = thinkMs;
    const showAt = Math.min(lo + random() * (hi - lo), limit);
    later(task, limit, () => submit(task, turn, null)); // give up: blank
    if (!ai) { later(task, showAt, () => submit(task, turn, null)); return; }
    ask(task, turn, Math.max(1000, limit)).then((value) => {
      if (value === undefined || current !== task) return;
      later(task, started + showAt - Date.now(), () => submit(task, turn, value));
    });
  }

  return {
    /** Called with every state this team's phone would get. */
    onState(state) {
      if (stopped) return;
      const turn = kit()?.turn?.(state.game, persona) ?? null;
      if (!turn) { cancel(); return; } // nothing to do, or the phase has ended
      if (current?.key === turn.key) return;
      cancel();
      start(turn);
    },
    /** Drop whatever is in progress (a new game). */
    reset: cancel,
    stop() {
      stopped = true;
      cancel();
    },
  };
}
