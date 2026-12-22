// One human team plays a full game of each type against two AI teams, over HTTP and SSE, with
// the real model connection talking to a fake model server (never a real model).

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { startServer } from '../server.js';
import { fakeDeck } from './helpers.js';
import { Stream } from './sse.js';
import { fakeModel } from './fake-model.js';

const KEY = 'sk-e2e-secret-789';

/**
 * Robo Rudolph (low temperature) always says Turkey, Tin Elf always says Crackers.
 * For Alphabet Stuffing both fill in "<L>ingo<n>", but Tin Elf leaves the second half blank.
 */
function reply(body) {
  const robo = body.temperature < 0.5;
  const user = body.messages.at(-1).content;
  if (body.max_tokens <= 1) return 'Hi';
  if (!user.startsWith('Letter: ')) return robo ? 'Turkey' : 'Crackers.';
  const L = user.slice(8, 9);
  const keys = Object.keys(JSON.parse(user.slice(user.indexOf('{'))));
  const answers = Object.fromEntries(keys.map((k, i) => [k, robo || i < 6 ? `${L}ingo${i}` : '']));
  return `<think>Let me think.</think>\n${JSON.stringify(answers)}`;
}

test('one human plays a full game of each type against two AI teams', async () => {
  const fm = await fakeModel({ kind: 'openwebui', models: ['gemma4', 'phi-4-mini'], key: KEY, reply });
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'bsg-ai-e2e-'));
  const app = await startServer({
    port: 0, dataDir, quiet: true, deck: fakeDeck(), bindHost: '127.0.0.1',
    aiBaseUrl: fm.url, aiApiKey: KEY, aiPlayer: { thinkMs: [5, 20] },
  });
  const base = `http://127.0.0.1:${app.port}`;
  const post = async (p, body) => {
    const r = await fetch(base + p, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    return { status: r.status, body: await r.json() };
  };
  const streams = [];
  try {
    const tv = new Stream(base + '/api/events?tv=1');
    streams.push(tv);
    const { body: { token } } = await post('/api/join', { name: 'Gran' });
    const me = new Stream(`${base}/api/events?token=${encodeURIComponent(token)}`);
    streams.push(me);
    const act = (type, data = {}) => post('/api/action', { token, type, ...data });

    // AI settings: switch on "Always use Phi4"; the offer appears for one human team.
    let s = await me.until((st) => st.ai?.status === 'ok');
    assert.equal(s.ai.kind, 'Open WebUI');
    assert.equal(s.aiOffer.disabled, 'No model chosen yet: pick one in AI Settings.');
    assert.equal((await act('addAiTeams')).status, 400, 'refused while no model is ready');
    assert.equal((await act('aiAlwaysPhi4', { on: true })).status, 200);
    s = await me.until((st) => st.ai.inUse === 'phi-4-mini');
    assert.equal(s.aiOffer.disabled, null);
    assert.equal((await act('addAiTeams')).status, 200);
    s = await tv.until((st) => st.teams.length === 3 && st.teams.every((t) => t.connected));
    const aiIds = s.teams.filter((t) => t.bot).map((t) => t.id);
    assert.equal(aiIds.length, 2);
    const robo = s.teams.find((t) => t.name === 'Robo Rudolph').id;
    const elf = s.teams.find((t) => t.name === 'Tin Elf').id;
    const gran = s.teams.find((t) => !t.bot).id;
    assert.equal(s.captainId, gran);

    // ---- Odd Sprout Out: Gran matches Robo on odd questions, Tin Elf on even ones.
    assert.equal((await act('settings', { target: 5, answerTime: 0 })).status, 200);
    assert.equal((await act('start')).status, 200);
    let round = 0;
    for (;;) {
      round += 1;
      await tv.until((st) => st.game.phase === 'question' && st.game.round === round);
      await tv.until((st) => st.game.lockedIn.length === 2, 5000);
      await act('lock', { text: round % 2 ? 'turkey' : 'crackers' });
      const chk = await tv.until((st) => st.game.phase === 'check' && st.game.round === round);
      assert.deepEqual(chk.game.groups.map((g) => g.members.length).sort(), [1, 2]);
      await act('serve');
      const sc = await tv.until((st) => st.game.phase === 'scores' && st.game.round === round);
      if (sc.game.result.winner) break;
      assert.ok(round < 8, 'the game should finish');
      await act('next');
    }
    await act('next');
    const w = await tv.until((st) => st.game.phase === 'winner');
    assert.equal(w.game.winner, gran);
    assert.deepEqual([gran, robo, elf].map((id) => w.game.scores[id]), [5, 2, 3]);

    // ---- Alphabet Stuffing, same teams.
    assert.equal((await act('playAgain')).status, 200);
    assert.equal((await act('pickGame', { gameId: 'alphabet-stuffing' })).status, 200);
    await tv.until((st) => st.gameId === 'alphabet-stuffing');
    assert.equal((await act('settings', { rounds: 1, minutes: 3 })).status, 200);
    assert.equal((await act('start')).status, 200);
    const lt = await tv.until((st) => st.game.phase === 'letter');
    const L = lt.game.letter;
    assert.equal((await act('startClock')).status, 200);
    await tv.until((st) => st.game.phase === 'answering' && st.game.done.length === 2, 5000);
    const mine = lt.game.categories.map((_, i) => `${L}umble${i}`);
    await act('done', { answers: mine });
    await tv.until((st) => st.game.phase === 'review');
    for (;;) {
      const before = tv.last().game;
      if (before.phase !== 'review') break;
      assert.equal((await post('/api/action', { tv: 1, type: 'advance' })).status, 200);
      await tv.until((st) => st.game.phase !== 'review' || st.game.review.index !== before.review.index);
    }
    const sc = await tv.until((st) => st.game.phase === 'scores');
    assert.deepEqual([gran, robo, elf].map((id) => sc.game.roundPoints[id]), [24, 18, 6]);
    await act('next');
    const win = await tv.until((st) => st.game.phase === 'winner');
    assert.deepEqual(win.game.winners, [gran]);

    // The key went to the model server on every request, and never to a client.
    assert.ok(fm.state.requests.filter((r) => r.url.startsWith('/api/')).every((r) => r.auth === `Bearer ${KEY}`));
    for (const st of [...tv.states, ...me.states]) assert.ok(!JSON.stringify(st).includes(KEY));
    // Every AI prompt held only the question or the letter: never Gran's answers.
    for (const r of fm.chats()) assert.ok(!/umble|turkey"|crackers"/i.test(JSON.stringify(r.body.messages)));
  } finally {
    streams.forEach((st) => st.close());
    await app.close();
    await fm.close();
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
});
