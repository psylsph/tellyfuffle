import { Room } from '../hub/room.js';
import game from '../games/odd-sprout-out/index.js';

export function fakeDeck() {
  let n = 0;
  return { reload() {}, draw() { n += 1; return `Question ${n}?`; } };
}

/** A room with a fake clock, deck and no files. */
export function makeRoom(opts = {}) {
  const clock = { t: 1_000_000 };
  const room = new Room({
    game, dataDir: null, deck: fakeDeck(), now: () => clock.t, random: () => 0.5, ...opts,
  });
  return { room, clock };
}

/** A sink that records what it receives. */
export function sink() {
  const s = { states: [], goneReason: null };
  s.send = (st) => s.states.push(JSON.parse(JSON.stringify(st)));
  s.gone = (r) => { s.goneReason = r; };
  s.last = () => s.states.at(-1);
  return s;
}

export const flush = () => new Promise((r) => setImmediate(r));

/**
 * A stand-in for the model connection (hub/ai.js) that answers with reply(messages, opts).
 * Records every request. `available` can be switched off to test the disabled button.
 */
export function stubAi(reply = async () => 'OK') {
  const ai = {
    requests: [],
    ok: true,
    reason: 'No model chosen yet: pick one in AI Settings.',
    available: () => (ai.ok ? { ok: true, model: 'stub' } : { ok: false, reason: ai.reason }),
    view: () => ({ status: 'ok', models: ['stub'], inUse: ai.ok ? 'stub' : null }),
    onChange: () => () => {},
    async chat(messages, opts = {}) {
      ai.requests.push({ messages, opts });
      return reply(messages, opts);
    },
  };
  return ai;
}
