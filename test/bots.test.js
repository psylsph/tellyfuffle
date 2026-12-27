// AI teams: the lobby offer, playing through the same actions as phones, privacy, timing,
// and late replies. Models are stubs or a fake server: never a real model.

import test from 'node:test';
import assert from 'node:assert/strict';
import { cleanReply, readList, turn as osoTurn } from '../games/odd-sprout-out/bot.js';
import { parseAnswers } from '../games/alphabet-stuffing/bot.js';
import { parseCategories } from '../games/alphabet-stuffing/checking.js';
import { createAiPlayer, pickFor, AI_PERSONAS } from '../hub/ai-player.js';
import { Room } from '../hub/room.js';
import oso from '../games/odd-sprout-out/index.js';
import alphabet from '../games/alphabet-stuffing/index.js';
import { makeRoom, sink, flush, stubAi, fakeDeck } from './helpers.js';

const wait = (ms) => new Promise((r) => setTimeout(r, ms));

async function until(pred, ms = 2000) {
  const end = Date.now() + ms;
  while (!pred()) {
    if (Date.now() > end) throw new Error('timed out');
    await wait(5);
  }
}

// ---- reading replies ---------------------------------------------------------------

test('song and film questions accept longer titles, but not sentences', () => {
  const ask = (question) => osoTurn({ phase: 'question', playing: true, round: 1, question }, {});
  const song = ask("What's the worst Christmas song?");
  for (const t of ['All I Want for Christmas Is You', 'Rockin Around the Christmas Tree', "Santa Claus Is Comin' to Town", 'Last Christmas']) {
    assert.equal(song.parse(t), t);
  }
  assert.equal(song.parse('Everyone pretends to like honesty a lot'), null);
  assert.equal(song.parse('The worst Christmas song is Last Christmas'), null);
  assert.ok(song.maxTokens > ask('Name a fruit.').maxTokens);
  assert.equal(ask('Name a fruit.').parse('All I Want for Christmas Is You'), null, 'only for titles');
});

test('the model gives a list, and each persona picks from it: the two AI teams rarely agree', () => {
  assert.deepEqual(readList('1. Tea\n2) Coffee\n- the tea\n\nIt depends\n* Hot chocolate'), ['Tea', 'Coffee', 'Hot chocolate'],
    'markers, repeats and hedges removed');
  assert.deepEqual(readList('10\n12\n7'), ['10', '12', '7'], 'a number is an answer, not a marker');

  const [rudolph, elf] = AI_PERSONAS;
  const list = ['Tea', 'Coffee', 'Cocoa', 'Mulled wine'];
  const pick = (persona, r) => osoTurn({ phase: 'question', playing: true, round: 1, question: 'Name a hot drink.' }, persona)
    .parse(list.join('\n'), () => r);
  let agree = 0;
  let obvious = 0;
  for (let i = 0; i < 100; i++) {
    if (pick(rudolph, (i + 0.5) / 100) === 'Tea') obvious += 1;
    for (let j = 0; j < 100; j++) if (pick(rudolph, (i + 0.5) / 100) === pick(elf, (j + 0.5) / 100)) agree += 1;
  }
  assert.equal(obvious, 50, 'Rudolph goes for the obvious one half the time');
  assert.ok(agree > 1000 && agree < 3500, `they agree sometimes, not usually: ${agree / 100}%`);
  assert.equal(pickFor(elf, ['Only'], () => 0.99), 'Only');
});

test('cleanReply tidies model output and rejects hedges', () => {
  assert.equal(cleanReply('Tinsel.'), 'Tinsel');
  assert.equal(cleanReply('"Mince pie"\nBecause...'), 'Mince pie');
  assert.equal(cleanReply('Answer: Turkey'), 'Turkey');
  assert.equal(cleanReply('<think>Most people say turkey.</think>\nTurkey'), 'Turkey');
  assert.equal(cleanReply('Turkey (it is traditional)'), 'Turkey');
  assert.equal(cleanReply('Depends on personal preference.'), null);
  assert.equal(cleanReply('Everyone pretends to like honesty a lot'), null);
  assert.equal(cleanReply(''), null);
  assert.equal(cleanReply('<think>never finished'), null);
  assert.ok(cleanReply('x'.repeat(60)).length <= 40);
});

test('American words are swapped for British ones', () => {
  assert.equal(cleanReply('Candy'), 'Sweets');
  assert.equal(cleanReply('Milk and cookies'), 'Milk and biscuits');
  assert.equal(cleanReply("Santa's sleigh"), "Father Christmas's sleigh");
  assert.equal(cleanReply('Candy cane'), 'Candy cane');
  assert.equal(cleanReply('Ornaments'), 'Decorations');
});

test('Alphabet Stuffing answers are read from JSON and checked on our side', () => {
  const cats = parseCategories("Boy's name\nColour\nMusic artist or band [first or last word]\nCountry");
  const reply = 'Sure!\n```json\n{"Boy\'s name": "Ben", "colour": "Blue.", "Music artist or band": "David Bowie", "Country": "France"}\n```';
  assert.deepEqual(parseAnswers(reply, cats, 'B'), ['Ben', 'Blue', 'David Bowie', ''], 'wrong letter dropped');
  assert.deepEqual(parseAnswers('{"Boy\'s name": "", "Colour": "None"}', cats, 'B'), ['', '', '', ''], 'blanks stay blank');
  assert.deepEqual(parseAnswers('{"1": "Bob", "2": 7}', cats, 'B'), ['Bob', '', '', ''], 'numbered keys, non-strings ignored');
  const two = '{"Boy\'s name": ["Ben", "Bill"], "Colour": ["Green", "Blue"], "Country": ["", "Belgium"]}';
  assert.deepEqual(parseAnswers(two, cats, 'B', () => 0), ['Ben', 'Blue', '', 'Belgium'], 'one of the usable ones');
  assert.deepEqual(parseAnswers(two, cats, 'B', () => 0.99), ['Bill', 'Blue', '', 'Belgium']);
  assert.deepEqual(parseAnswers('{"Boy\'s name": ["Ben", "Bill"], "Colour": ["Bl', cats, 'B', () => 0), ['Ben', '', '', ''], 'cut off in a list');
  assert.equal(parseAnswers('Ben, Blue, Bowie', cats, 'B'), null, 'not JSON: ask again');
  assert.deepEqual(parseAnswers('{"Boy\'s name": "Ben", "Colour": "Bl', cats, 'B'), ['Ben', '', '', ''], 'cut off by the token limit: complete pairs kept');
  assert.deepEqual(parseAnswers(`{"Boy's name": "B${'o'.repeat(50)}"}`, cats, 'B'), ['', '', '', ''], 'too long');
});

test('personas have distinct names that fit the name limit', () => {
  const names = AI_PERSONAS.map((p) => p.name.toLowerCase());
  assert.equal(new Set(names).size, names.length);
  assert.ok(AI_PERSONAS.every((p) => p.name.length <= 16));
});

// ---- the lobby offer -----------------------------------------------------------------

function lobby(o = {}) {
  const ai = o.ai ?? stubAi(async () => 'Turkey');
  const { room, clock } = makeRoom({ ai, aiPlayer: { thinkMs: [0, 0] }, ...o.room });
  return { room, ai, clock };
}

test('"Add 2 AI teams" is offered for exactly one human team, and refused otherwise', () => {
  const { room, ai } = lobby();
  const a = room.join('Alpha').token;
  const aid = room.teamForToken(a).id;
  room.connect(a, sink());
  assert.ok(room.viewFor(aid).aiOffer, 'one human: offered');
  assert.equal(room.viewFor(aid).aiOffer.disabled, null);

  const b = room.join('Bravo').token;
  const bid = room.teamForToken(b).id;
  const bs = sink();
  room.connect(b, bs);
  assert.equal(room.viewFor(aid).aiOffer, null, 'two humans: hidden');
  assert.match(room.action(a, 'addAiTeams').error, /on its own/);
  assert.equal(room.viewFor(bid).aiOffer, undefined, 'never shown to a non-captain');

  // Bravo's phone drops: one human connected again.
  room.removeTeam(bid);
  assert.ok(room.viewFor(aid).aiOffer);
  assert.ok(room.action(room.join('Charlie').token, 'addAiTeams').error, 'captain only');

  // No model: shown, but disabled with the reason; the server refuses too.
  ai.ok = false;
  assert.match(room.viewFor(aid).aiOffer.disabled, /pick one in AI Settings/);
  assert.match(room.action(a, 'addAiTeams').error, /pick one in AI Settings/);
  ai.ok = true;
  room.destroy();
});

test('AI teams join, count towards the minimum, are never captain, and can be removed', async () => {
  const { room, ai } = lobby();
  const a = room.join('Alpha').token;
  const aid = room.teamForToken(a).id;
  room.connect(a, sink());
  assert.equal(room.viewFor('tv').teams.length < room.minTeams, true);
  assert.equal(room.action(a, 'addAiTeams'), true);
  const teams = room.viewFor('tv').teams;
  assert.equal(teams.length, 3, 'three teams: the minimum is met');
  assert.deepEqual(teams.filter((t) => t.bot).map((t) => t.name), ['Robo Rudolph', 'Tin Elf']);
  assert.ok(teams.filter((t) => t.bot).every((t) => t.connected && !t.captain));
  assert.equal(room.viewFor(aid).aiOffer, null, 'offer gone once they are here');
  assert.ok(room.action(a, 'addAiTeams').error, 'not twice');
  await until(() => ai.requests.length >= 1);
  assert.equal(ai.requests[0].opts.maxTokens, 1, 'warm-up request');

  // The captain leaves for good: the captaincy never goes to an AI team.
  room.removeTeam(aid);
  assert.equal(room.captainId, null);
  const b = room.join('Bravo').token;
  room.connect(b, sink());
  assert.equal(room.captainId, room.teamForToken(b).id);

  // More people join: the AI teams stay, and the captain can remove them in the lobby.
  room.connect(room.join('Charlie').token, sink());
  assert.equal(room.viewFor('tv').teams.filter((t) => t.bot).length, 2);
  assert.equal(room.action(b, 'removeAiTeams'), true);
  assert.equal(room.viewFor('tv').teams.filter((t) => t.bot).length, 0);
  assert.equal(room.bots.length, 0);
  room.destroy();
});

// ---- playing ----------------------------------------------------------------------------

test('AI prompts contain only the question: no other team\'s answers or drafts', async () => {
  const ai = stubAi(async (messages, o) => (o.temperature < 0.5 ? 'Zanzibarnacle' : 'Quixotical Kipper'));
  const { room } = lobby({ ai, room: { minTeams: 1 } });
  const a = room.join('Alpha').token;
  room.connect(a, sink());
  room.action(a, 'addAiTeams');
  room.action(a, 'settings', { answerTime: 0 });
  room.action(a, 'draft', { text: 'nothing yet' });
  assert.equal(room.action(a, 'start'), true);
  for (let q = 1; q <= 3; q++) {
    await until(() => room.game.viewFor('tv').phase === 'question' && room.game.viewFor('tv').round === q);
    room.action(a, 'draft', { text: 'Pterodactyl pudding' });
    await until(() => room.game.viewFor('tv').lockedIn.length === 2);
    room.action(a, 'lock', { text: 'Pterodactyl pudding' });
    room.action(a, 'serve');
    room.action(a, 'next');
  }
  const chats = ai.requests.filter((r) => r.opts.maxTokens !== 1);
  assert.ok(chats.length >= 6, 'each AI asked separately for each question');
  for (const r of chats) {
    const text = JSON.stringify(r.messages);
    assert.ok(!/Pterodactyl|Zanzibarnacle|Quixotical/.test(text), 'no human draft, no other AI answer');
    assert.match(r.messages.at(-1).content, /\nQuestion \d+\?$/);
    assert.equal(JSON.stringify(r.messages.slice(0, -1)), JSON.stringify(chats[0].messages.slice(0, -1)), 'same prefix every time');
  }
  // Separate requests with different personas and seeds.
  const firstQ = chats.filter((r) => r.messages.at(-1).content.endsWith('Question 1?'));
  assert.equal(firstQ.length, 2);
  assert.notEqual(firstQ[0].opts.temperature, firstQ[1].opts.temperature);
  assert.notEqual(firstQ[0].opts.seed, firstQ[1].opts.seed);
  room.destroy();
});

test('matching AI answers are kept: both AIs and the human score together', async () => {
  const { room } = lobby({ ai: stubAi(async () => 'Turkey'), room: { minTeams: 1 } });
  const a = room.join('Alpha').token;
  const aid = room.teamForToken(a).id;
  room.connect(a, sink());
  room.action(a, 'addAiTeams');
  room.action(a, 'start');
  await until(() => room.game.viewFor('tv').lockedIn.length === 2);
  room.action(a, 'lock', { text: 'turkeys' });
  assert.equal(room.game.viewFor('tv').phase, 'check');
  assert.deepEqual(room.game.viewFor('tv').groups.map((g) => g.members.length), [3]);
  room.action(a, 'serve');
  const scores = room.game.viewFor('tv').scores;
  assert.equal(scores[aid], 1);
  assert.ok(room.bots.every((b) => scores[b.teamId] === 1));
  room.destroy();
});

test('invalid output is retried once, then the team submits a blank', async () => {
  const replies = ['It depends on personal preference', 'I would say it varies', 'Turkey'];
  const ai = stubAi(async () => replies.shift() ?? 'Turkey');
  const acts = [];
  const view = (round) => ({ phase: 'question', round, question: 'Q' + round, playing: true, remainingMs: null, myAnswer: { locked: false } });
  const player = createAiPlayer({
    persona: AI_PERSONAS[0], seed: 1, ai, kit: () => oso.bots, thinkMs: [0, 0],
    act: (type, data) => acts.push([type, data]),
  });
  player.onState({ game: view(1) });
  player.onState({ game: view(1) }); // the same question twice: one answer
  await until(() => acts.length === 1);
  assert.deepEqual(acts[0], ['lock', { text: '' }], 'blank after two bad replies');
  assert.equal(ai.requests.length, 2);

  // A broken model: also blank, never a crash.
  const broken = createAiPlayer({
    persona: AI_PERSONAS[1], seed: 2, ai: { chat: async () => { throw new Error('down'); } }, kit: () => oso.bots,
    thinkMs: [0, 0], act: (type, data) => acts.push([type, data]),
  });
  broken.onState({ game: view(2) });
  await until(() => acts.length === 2);
  assert.deepEqual(acts[1], ['lock', { text: '' }]);
  player.stop();
  broken.stop();
});

test('"locked in" shows after the think time, not before', async () => {
  const acts = [];
  const player = createAiPlayer({
    persona: AI_PERSONAS[0], seed: 1, ai: stubAi(async () => 'Tea'), kit: () => oso.bots,
    thinkMs: [120, 120], act: (type, data) => acts.push([type, data, Date.now()]),
  });
  const t0 = Date.now();
  player.onState({ game: { phase: 'question', round: 1, question: 'Q', playing: true, remainingMs: null, myAnswer: { locked: false } } });
  await wait(60);
  assert.equal(acts.length, 0, 'reply is in, but not shown yet');
  await until(() => acts.length === 1);
  assert.ok(acts[0][2] - t0 >= 110);
  assert.deepEqual(acts[0].slice(0, 2), ['lock', { text: 'Tea' }]);
  player.stop();
});

test('a slow model never holds the game up: blank at the limit, before the timer ends', async () => {
  const never = { chat: (m, o) => new Promise((_, reject) => o.signal.addEventListener('abort', () => reject(Object.assign(new Error('x'), { aborted: true })))) };
  const acts = [];
  const mk = (limitMs) => createAiPlayer({
    persona: AI_PERSONAS[0], seed: 1, ai: never, kit: () => oso.bots, thinkMs: [0, 0], limitMs, marginMs: 50,
    act: (type, data) => acts.push([type, data]),
  });
  // No timer: the AI's own limit (60 s in play; 80 ms here).
  const p1 = mk(80);
  p1.onState({ game: { phase: 'question', round: 1, question: 'Q', playing: true, remainingMs: null, myAnswer: { locked: false } } });
  await wait(40);
  assert.equal(acts.length, 0);
  await until(() => acts.length === 1);
  assert.deepEqual(acts[0], ['lock', { text: '' }]);
  // With a timer: gives up just before it ends.
  const p2 = mk(60_000);
  const t0 = Date.now();
  p2.onState({ game: { phase: 'question', round: 2, question: 'Q2', playing: true, remainingMs: 150, myAnswer: { locked: false } } });
  await until(() => acts.length === 2);
  assert.ok(Date.now() - t0 < 150, 'before the timer ends');
  p1.stop();
  p2.stop();
});

test('a late reply never lands in the next question', async () => {
  // A model that ignores cancelling and answers each question late, naming the question.
  const ai = stubAi((messages) => new Promise((r) => {
    const q = messages.at(-1).content.split('\n').at(-1);
    setTimeout(() => r(`Late for ${q}`), q === 'Question 1?' ? 150 : 10);
  }));
  const { room } = lobby({ ai, room: { minTeams: 1 } });
  const a = room.join('Alpha').token;
  room.connect(a, sink());
  room.action(a, 'addAiTeams');
  room.action(a, 'settings', { answerTime: 0 });
  room.action(a, 'start');
  await flush();
  // The game moves on before the AI teams reply to question 1: stop and start again.
  assert.equal(room.action('tv', 'end'), true);
  await flush();
  room.action(a, 'playAgain');
  room.action(a, 'start');
  await until(() => room.game.viewFor('tv').lockedIn.length === 2, 1000);
  await wait(200); // question 1's replies have now arrived, late
  const q = room.game.viewFor('tv').question;
  assert.notEqual(q, 'Question 1?');
  const answers = room.bots.map((b) => room.game.snapshot().answers[b.teamId]?.text);
  const want = `Late for ${q.replace(/\?$/, '')}`;
  assert.deepEqual(answers, [want, want], 'each AI answered this question, nothing from question 1');
  room.destroy();
});

test('the phase ending cancels queued requests', async () => {
  const ai = stubAi((m, o) => new Promise((resolve, reject) => {
    o.signal?.addEventListener('abort', () => reject(Object.assign(new Error('Cancelled.'), { aborted: true })));
  }));
  const acts = [];
  const player = createAiPlayer({
    persona: AI_PERSONAS[0], seed: 1, ai, kit: () => oso.bots, thinkMs: [0, 0], act: (t, d) => acts.push([t, d]),
  });
  player.onState({ game: { phase: 'question', round: 1, question: 'Q', playing: true, remainingMs: null, myAnswer: { locked: false } } });
  await flush();
  assert.equal(ai.requests.length, 1);
  const signal = ai.requests[0].opts.signal;
  player.onState({ game: { phase: 'check', round: 1 } });
  assert.equal(signal.aborted, true, 'request cancelled when the phase ended');
  await wait(20);
  assert.equal(acts.length, 0, 'nothing submitted for a finished question');
  player.stop();
});

test('AI teams play Alphabet Stuffing: one JSON request each, answers checked', async () => {
  const cats = parseCategories("Boy's name\nColour\nMusic artist or band [first or last word]");
  const config = { categories: () => cats, letters: () => ['B'] };
  const ai = stubAi(async (messages, o) => (o.maxTokens === 1 ? 'Hi'
    : JSON.stringify({ "Boy's name": o.temperature < 0.5 ? 'Ben' : 'Bill', Colour: 'Green', 'Music artist or band': 'David Bowie' })));
  const room = new Room({
    games: [oso, alphabet], game: alphabet, dataDir: null, deck: fakeDeck(), random: () => 0.5,
    config: { 'alphabet-stuffing': config }, ai, aiPlayer: { thinkMs: [0, 0] },
  });
  const a = room.join('Alpha').token;
  room.connect(a, sink());
  room.action(a, 'addAiTeams');
  room.action(a, 'settings', { rounds: 1 });
  room.action(a, 'start');
  room.action(a, 'startClock');
  await until(() => room.game.viewFor('tv').done?.length === 2);
  const asks = ai.requests.filter((r) => r.opts.maxTokens !== 1);
  assert.equal(asks.length, 2, 'one request per AI team');
  assert.ok(asks.every((r) => r.opts.maxTokens <= 640));
  assert.match(asks[0].messages[0].content, /never invent/);
  assert.match(asks[0].messages[1].content, /Letter: B/);
  room.action(a, 'done', { answers: ['Bob', 'Blue', ''] });
  const rows = (i) => { room.game.action(room.teamForToken(a).id, 'reviewNext'); return room.game.viewFor('tv').review?.rows; };
  const first = room.game.viewFor('tv').review.rows;
  assert.deepEqual(first.map((r) => r.text).sort(), ['Ben', 'Bill', 'Bob']);
  const colour = rows(1);
  assert.deepEqual(colour.filter((r) => r.text === '').length, 2, '"Green" dropped: wrong letter');
  const music = rows(2);
  assert.ok(music.filter((r) => r.text === 'David Bowie').every((r) => r.points === 1), 'shared answers kept and shared');
  room.destroy();
});
