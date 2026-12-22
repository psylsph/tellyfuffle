import test from 'node:test';
import assert from 'node:assert/strict';
import { makeRoom, sink, flush } from './helpers.js';

test('no payload contains another team\'s answer during question', async () => {
  const { room } = makeRoom({ minTeams: 1 });
  const names = ['A', 'B', 'C', 'D'];
  const toks = names.map((n) => room.join(n).token);
  const sinks = toks.map((t) => { const s = sink(); room.connect(t, s); return s; });
  const tv = sink();
  room.connect('tv', tv);
  room.action(toks[0], 'start');
  const secrets = ['ZEBRAONE', 'ZEBRATWO', 'ZEBRATHREE'];
  room.action(toks[0], 'lock', { text: secrets[0] });
  room.action(toks[1], 'draft', { text: secrets[1] });
  room.action(toks[2], 'lock', { text: secrets[2] });
  await flush();
  assert.equal(tv.last().game.phase, 'question');
  const tvText = JSON.stringify(tv.states);
  for (const s of secrets) assert.ok(!tvText.includes(s), 'TV must not see ' + s);
  sinks.forEach((sk, i) => {
    const text = JSON.stringify(sk.states);
    secrets.forEach((sec, j) => {
      if (i !== j) assert.ok(!text.includes(sec), `team ${i} must not see answer ${j}`);
    });
  });
  // Snapshot of views via viewFor too.
  for (let i = 0; i < 4; i++) {
    const v = JSON.stringify(room.viewFor(room.teamForToken(toks[i]).id));
    secrets.forEach((sec, j) => { if (i !== j) assert.ok(!v.includes(sec)); });
  }
  assert.equal(tv.last().game.lockedIn.length, 2, 'TV sees who has locked in');
  assert.equal(sinks[0].last().game.myAnswer.text, secrets[0], 'a team sees its own answer');
  room.destroy();
});
