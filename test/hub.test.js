import test from 'node:test';
import assert from 'node:assert/strict';
import { makeRoom, sink, flush, stubAi } from './helpers.js';
import { cleanName } from '../hub/room.js';

test('name rules: trim, collapse, length, emoji, required', () => {
  const { room } = makeRoom();
  assert.equal(cleanName('  The   Elves  '), 'The Elves');
  assert.ok(room.join('').error);
  assert.ok(room.join('    ').error);
  assert.ok(room.join('x'.repeat(17)).error);
  assert.ok(room.join('x'.repeat(16)).token);
  assert.ok(room.join('🎄🎅👪‍👩 Elves').token, 'emoji count as one character each');
  const r = room.join('  Team   Turkey ');
  assert.ok(r.token);
  assert.equal(room.teamForToken(r.token).name, 'Team Turkey');
  room.destroy();
});

test('names are unique ignoring case while connected', () => {
  const { room } = makeRoom();
  const a = room.join('Elves');
  room.connect(a.token, sink());
  assert.equal(room.join('ELVES').error, "That name's taken. Try another.");
  room.destroy();
});

test('a new phone takes over a disconnected team and its score', async () => {
  const { room } = makeRoom();
  const a = room.join('Elves');
  const s1 = sink();
  const close = room.connect(a.token, s1);
  const id = room.teamForToken(a.token).id;
  room.game.snapshot(); // no-op touch
  close();
  const b = room.join('elves');
  assert.ok(b.token);
  assert.notEqual(b.token, a.token);
  assert.equal(room.teamForToken(b.token).id, id, 'same team');
  assert.equal(room.teamForToken(a.token), null, 'old token no longer works');
  assert.equal(room.teams.size, 1);
  const old = sink();
  assert.equal(room.connect(a.token, old), null);
  assert.equal(old.goneReason, 'unknown');
  await flush();
  room.destroy();
});

test('takeover keeps pies', async () => {
  const { room } = makeRoom({ minTeams: 1 });
  const toks = ['A', 'B', 'C'].map((n) => room.join(n).token);
  const closers = toks.map((t) => room.connect(t, sink()));
  const ids = toks.map((t) => room.teamForToken(t).id);
  assert.equal(room.action(toks[0], 'start'), true);
  room.action(toks[0], 'lock', { text: 'pud' });
  room.action(toks[1], 'lock', { text: 'pud' });
  room.action(toks[2], 'lock', { text: 'cake' });
  room.action(toks[0], 'serve');
  assert.equal(room.game.viewFor('tv').scores[ids[1]], 1);
  closers[1]();
  const t = room.join('b').token;
  assert.equal(room.teamForToken(t).id, ids[1]);
  assert.equal(room.game.viewFor('tv').scores[ids[1]], 1);
  room.destroy();
});

test('names can change in the lobby only', () => {
  const { room } = makeRoom({ minTeams: 1 });
  const a = room.join('Elves').token;
  room.join('Reindeer');
  assert.equal(room.action(a, 'rename', { name: 'reindeer' }).error, "That name's taken. Try another.");
  assert.equal(room.action(a, 'rename', { name: 'Snowmen' }), true);
  assert.equal(room.teamForToken(a).name, 'Snowmen');
  room.action(a, 'start');
  assert.ok(room.action(a, 'rename', { name: 'Yetis' }).error);
  room.destroy();
});

test('team limit of 12', () => {
  const { room } = makeRoom();
  for (let i = 0; i < 12; i++) assert.ok(room.join('Team ' + i).token);
  assert.ok(room.join('Team 13').error);
  room.destroy();
});

test('first team is captain; handover after 20 seconds to longest-joined connected team', () => {
  const { room, clock } = makeRoom();
  const toks = ['A', 'B', 'C', 'D'].map((n) => room.join(n).token);
  const ids = toks.map((t) => room.teamForToken(t).id);
  const closers = toks.map((t) => room.connect(t, sink()));
  assert.equal(room.captainId, ids[0]);
  closers[0]();
  closers[1](); // B is also away, so C should get it
  clock.t += 19_000;
  room.checkCaptain();
  assert.equal(room.captainId, ids[0], 'not yet');
  clock.t += 1_500;
  room.checkCaptain();
  assert.equal(room.captainId, ids[2]);
  // It does not pass back when A returns.
  room.connect(toks[0], sink());
  room.checkCaptain();
  assert.equal(room.captainId, ids[2]);
  room.destroy();
});

test('any human team can take over as captain at any time, and AI teams and the TV cannot', async () => {
  const { room } = makeRoom({ minTeams: 1, ai: stubAi() });
  const [a, b] = ['A', 'B'].map((n) => room.join(n).token);
  const id = (t) => room.teamForToken(t).id;
  const phone = sink();
  room.connect(a, sink());
  assert.equal(room.action(a, 'takeCaptain').error, "You're already the captain.");
  room.action(a, 'addAiTeams');
  room.connect(b, phone);
  assert.equal(room.action(a, 'start'), true);
  room.action(b, 'draft', { text: 'half an ans' });
  assert.equal(room.action(b, 'takeCaptain'), true, 'mid-question too');
  assert.equal(room.captainId, id(b));
  assert.equal(room.viewFor(id(a)).ai, undefined, 'the old captain loses the captain-only settings');
  assert.equal(room.viewFor(id(b)).game.myAnswer.text, 'half an ans', 'nothing typed is lost');
  assert.equal(room.action(a, 'close').error, 'Only the captain can do that.');
  await flush();
  assert.equal(phone.last().you.captain, true);
  assert.ok(room.bots.length, 'AI teams are seated');
  assert.ok(room.action(room.bots[0].token, 'takeCaptain').error);
  assert.ok(room.action('tv', 'takeCaptain').error);
  assert.equal(room.captainId, id(b));
  assert.equal(room.action(a, 'takeCaptain'), true, 'and it can be taken back');
  room.destroy();
});

test('non-captains are refused captain actions', () => {
  const { room } = makeRoom({ minTeams: 1 });
  const toks = ['A', 'B', 'C'].map((n) => room.join(n).token);
  const ids = toks.map((t) => room.teamForToken(t).id);
  for (const type of ['start', 'settings', 'advance', 'skip', 'serve', 'next', 'end', 'merge', 'reset', 'split']) {
    assert.equal(room.action(toks[1], type, {}).error, 'Only the captain can do that.', type);
  }
  assert.equal(room.action(toks[1], 'removeTeam', { teamId: ids[2] }).error, 'Only the captain can do that.');
  assert.equal(room.action(toks[0], 'removeTeam', { teamId: ids[2] }), true);
  assert.equal(room.teams.size, 2);
  assert.equal(room.action('nonsense', 'start').gone, true);
  room.destroy();
});

test('TV may advance, stop the game and switch Christmas mode, nothing else', () => {
  const { room } = makeRoom({ minTeams: 1 });
  room.join('A');
  assert.equal(room.action('tv', 'settings', { target: 5, answerTime: 30, christmas: true }), true);
  const st = room.game.viewFor('tv').settings;
  assert.equal(st.christmas, true);
  assert.equal(st.target, 8, 'TV cannot change the target');
  assert.equal(st.answerTime, 0, 'TV cannot change the timer');
  assert.ok(room.action('tv', 'serve').error);
  assert.ok(room.action('tv', 'removeTeam', { teamId: 'x' }).error);
  assert.equal(room.action('tv', 'advance'), true);
  assert.equal(room.game.viewFor('tv').phase, 'question');
  assert.equal(room.action('tv', 'end'), true);
  assert.equal(room.game.viewFor('tv').phase, 'winner');
  assert.equal(room.action('tv', 'advance'), true);
  assert.equal(room.game.viewFor('tv').phase, 'lobby');
  room.destroy();
});

test('removing the Sprout holder returns it to the table', () => {
  const { room } = makeRoom({ minTeams: 1 });
  const toks = ['A', 'B', 'C', 'D'].map((n) => room.join(n).token);
  toks.forEach((t) => room.connect(t, sink()));
  const ids = toks.map((t) => room.teamForToken(t).id);
  room.action(toks[0], 'start');
  room.action(toks[0], 'lock', { text: 'x' });
  room.action(toks[1], 'lock', { text: 'x' });
  room.action(toks[2], 'lock', { text: 'x' });
  room.action(toks[3], 'lock', { text: 'y' });
  room.action(toks[0], 'serve');
  assert.equal(room.game.viewFor('tv').sprout, ids[3]);
  room.action(toks[0], 'removeTeam', { teamId: ids[3] });
  assert.equal(room.game.viewFor('tv').sprout, null);
  room.destroy();
});

test('a disconnected team does not hold up the question', () => {
  const { room } = makeRoom({ minTeams: 1 });
  const toks = ['A', 'B', 'C'].map((n) => room.join(n).token);
  const closers = toks.map((t) => room.connect(t, sink()));
  room.action(toks[0], 'start');
  room.action(toks[0], 'lock', { text: 'x' });
  room.action(toks[1], 'lock', { text: 'x' });
  assert.equal(room.game.viewFor('tv').phase, 'question');
  closers[2]();
  assert.equal(room.game.viewFor('tv').phase, 'check');
  room.destroy();
});

test('time up uses drafts; late joiners wait for the next question', () => {
  const { room, clock } = makeRoom({ minTeams: 1 });
  const toks = ['A', 'B', 'C'].map((n) => room.join(n).token);
  toks.forEach((t) => room.connect(t, sink()));
  room.action(toks[0], 'settings', { answerTime: 30, target: 5 });
  room.action(toks[0], 'start');
  const late = room.join('Late').token;
  room.connect(late, sink());
  assert.ok(room.action(late, 'draft', { text: 'x' }).error);
  room.action(toks[0], 'draft', { text: 'Turkey' });
  room.action(toks[1], 'draft', { text: 'turkeys' });
  clock.t += 29_000;
  room.game.tick();
  assert.equal(room.game.viewFor('tv').phase, 'question');
  clock.t += 1_000;
  room.game.tick();
  const v = room.game.viewFor('tv');
  assert.equal(v.phase, 'check');
  assert.equal(v.groups.length, 1);
  assert.equal(v.groups[0].members.length, 2);
  assert.equal(v.blanks.length, 1);
  room.destroy();
});

test('"Same?": only the captain is asked, and an answer sticks for the question', () => {
  const { room } = makeRoom({ minTeams: 1 });
  const toks = ['A', 'B', 'C', 'D'].map((n) => room.join(n).token);
  toks.forEach((t) => room.connect(t, sink()));
  const ids = toks.map((t) => room.teamForToken(t).id);
  const asked = (i = 0) => room.game.viewFor(ids[i]).maybeSame;
  room.action(toks[0], 'start');
  assert.equal(asked(), undefined, 'nothing while answers are open');
  ['Turkey', 'Roast turkey', 'telly', 'TV'].forEach((text, i) => room.action(toks[i], 'lock', { text }));
  let g = room.game.viewFor(ids[0]).groups;
  assert.deepEqual(g.map((x) => x.members.length), [1, 1, 2], 'telly and TV joined by themselves');
  assert.deepEqual(asked(), [{ a: g[0].id, b: g[1].id }]);
  assert.equal(asked(1), undefined, 'other phones are not asked');
  assert.equal(room.game.viewFor('tv').maybeSame, undefined, 'nor is the TV');
  const pair = asked()[0];
  assert.equal(room.action(toks[1], 'notSame', pair).error, 'Only the captain can do that.');
  assert.ok(room.action('tv', 'notSame', pair).error);
  assert.ok(room.action(toks[0], 'notSame', { a: pair.a, b: 'nope' }).error);
  assert.equal(room.action(toks[0], 'notSame', pair), true);
  assert.deepEqual(asked(), [], 'no means no');
  assert.equal(room.action(toks[0], 'reset'), true);
  assert.equal(asked().length, 1, 'Reset asks again');
  assert.equal(room.action(toks[0], 'merge', { from: asked()[0].b, to: asked()[0].a }), true);
  g = room.game.viewFor(ids[0]).groups;
  assert.deepEqual(g.map((x) => x.members.length), [2, 2]);
  room.action(toks[0], 'split', { teamId: ids[1] });
  assert.deepEqual(asked(), [], 'pulling an answer out counts as a no');
  room.destroy();
});

test('captain regrouping: merge, split, reset', () => {
  const { room } = makeRoom({ minTeams: 1 });
  const toks = ['A', 'B', 'C', 'D'].map((n) => room.join(n).token);
  toks.forEach((t) => room.connect(t, sink()));
  const ids = toks.map((t) => room.teamForToken(t).id);
  room.action(toks[0], 'start');
  ['wireless', 'Radio', 'radio', 'kettle'].forEach((a, i) => room.action(toks[i], 'lock', { text: a }));
  let g = room.game.viewFor('tv').groups;
  assert.equal(g.length, 3);
  assert.equal(room.action(toks[0], 'merge', { from: g[0].id, to: g[1].id }), true);
  g = room.game.viewFor('tv').groups;
  assert.equal(g.length, 2);
  assert.equal(g[0].members.length, 3);
  assert.equal(room.action(toks[0], 'split', { teamId: ids[0] }), true);
  assert.equal(room.game.viewFor('tv').groups.length, 3);
  assert.equal(room.action(toks[0], 'reset'), true);
  assert.equal(room.game.viewFor('tv').groups.length, 3);
  room.destroy();
});

test('states are full, not diffs, and broadcasts are coalesced', async () => {
  const { room } = makeRoom();
  const tv = sink();
  room.connect('tv', tv);
  room.join('A');
  room.join('B');
  await flush();
  assert.equal(tv.states.length, 2, 'initial + one coalesced update');
  assert.equal(tv.last().teams.length, 2);
  assert.equal(tv.last().game.phase, 'lobby');
  room.destroy();
});

test('drafts do not broadcast', async () => {
  const { room } = makeRoom({ minTeams: 1 });
  const a = room.join('A').token;
  room.join('B');
  const tv = sink();
  room.connect('tv', tv);
  room.connect(a, sink());
  room.action(a, 'start');
  await flush();
  const n = tv.states.length;
  room.action(a, 'draft', { text: 'hello' });
  await flush();
  assert.equal(tv.states.length, n);
  room.destroy();
});
