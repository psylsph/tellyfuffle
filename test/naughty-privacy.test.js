// The Naughty List: privacy is the point of the game, so these are hard requirements.
// Every payload sent to the TV, the captain and each player is captured and checked.
// No real adult statements live in this repo: tests use harmless made-up lines.

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Room } from '../hub/room.js';
import naughty from '../games/naughty-list/index.js';
import oso from '../games/odd-sprout-out/index.js';
import { startServer } from '../server.js';
import { Stream } from './sse.js';
import { fakeDeck, stubAi } from './helpers.js';

export const NICE = Array.from({ length: 40 }, (_, i) => `worn odd socks on purpose number ${i}`);
export const NAUGHTY = Array.from({ length: 40 }, (_, i) => `misbehaved at a party number ${i}`);

/** Statement source for tests: records which versions were loaded. */
export function listSource({ adult = true } = {}) {
  const loads = [];
  const remembers = [];
  return {
    loads,
    remembers,
    versions: () => (adult ? ['nice', 'naughty'] : ['nice']),
    load(version, { remember = true } = {}) {
      loads.push(version);
      remembers.push(remember);
      const list = version === 'naughty' ? NAUGHTY : NICE;
      return { draw: (random, exclude) => list.find((x) => !exclude.has(x)) ?? null };
    },
  };
}

/** A sink that keeps every payload, as the JSON a client would receive. */
function recorder() {
  const r = { payloads: [] };
  r.send = (st) => r.payloads.push(JSON.stringify(st));
  r.gone = () => {};
  r.last = () => JSON.parse(r.payloads.at(-1));
  return r;
}

export function setup({ players = 5, minTeams, ai = null } = {}) {
  const clock = { t: 1_000_000 };
  const source = listSource();
  const room = new Room({
    games: [naughty, oso], game: naughty, dataDir: null, deck: fakeDeck(), ai,
    now: () => clock.t, random: () => 0.3, minTeams, config: { 'naughty-list': source },
  });
  const tv = recorder();
  room.connect('tv', tv);
  const toks = [];
  const sinks = [];
  const ids = [];
  const disconnects = [];
  const add = (name) => {
    const tok = room.join(name).token;
    const s = recorder();
    disconnects.push(room.connect(tok, s));
    toks.push(tok);
    sinks.push(s);
    ids.push(room.teamForToken(tok).id);
    return toks.length - 1;
  };
  for (let i = 0; i < players; i++) add(`Player ${i + 1}`);
  const act = (i, type, data) => room.action(i === 'tv' ? 'tv' : toks[i], type, data);
  const flush = () => new Promise((r) => setImmediate(r));
  return { room, clock, tv, toks, sinks, ids, add, act, source, flush, disconnects };
}

/** Every key anywhere in an object. */
function keysOf(obj, out = new Set()) {
  if (obj && typeof obj === 'object') {
    for (const [k, v] of Object.entries(obj)) { out.add(k); keysOf(v, out); }
  }
  return out;
}

/** Every string value anywhere in an object. */
function stringsOf(obj, out = []) {
  if (typeof obj === 'string') out.push(obj);
  else if (obj && typeof obj === 'object') for (const v of Object.values(obj)) stringsOf(v, out);
  return out;
}

/**
 * The checks every payload must pass: no team ID in the game view (so no answers and no list of
 * who has answered), no running totals while a statement is open, no choice values at all.
 */
function assertPrivate(json, ids, label) {
  const state = JSON.parse(json);
  const g = state.game;
  const gameJson = JSON.stringify(g);
  for (const id of ids) assert.ok(!gameJson.includes(id), `${label}: game view names a team (${g.phase})`);
  const keys = keysOf(g);
  for (const k of ['answers', 'answeredBy', 'lockedIn', 'players', 'choice', 'myAnswer']) {
    assert.ok(!keys.has(k), `${label}: has "${k}"`);
  }
  if (g.phase === 'statement') {
    for (const k of ['yes', 'no', 'totals']) assert.ok(!keys.has(k), `${label}: running total "${k}" while open`);
  }
  for (const v of stringsOf(g)) assert.ok(!['yes', 'no', 'pass'].includes(v.toLowerCase()), `${label}: choice value "${v}"`);
  assert.ok(!/"responded":true[^}]*"(yes|no|pass)"/.test(gameJson));
}

const answer = (s, i, choice) => s.act(i, 'answer', { choice });

// ---- privacy over a full game -------------------------------------------------------------

test('privacy: no TV, captain or player payload over a full game holds anyone\'s answer', async () => {
  const s = setup({ players: 6 });
  s.act(0, 'settings', { length: 10, seconds: 20 });
  assert.equal(s.act(0, 'start'), true);
  const choices = ['yes', 'no', 'pass'];
  for (let n = 0; n < 6; n++) {
    // Every player answers, some change their mind, one passes, one doesn't answer at all.
    for (let i = 0; i < 6; i++) {
      if (i === 5 && n % 2) continue;
      answer(s, i, choices[(i + n) % 3]);
      if (i === 2) answer(s, i, 'yes');
    }
    if (n % 2) { s.clock.t += 20_000; s.room.game.tick(); }
    await s.flush();
    assert.equal(s.room.game.viewFor('tv').phase, 'result');
    s.act(0, 'next');
    await s.flush();
  }
  s.act(0, 'end');
  await s.flush();
  const all = [['tv', s.tv], ...s.sinks.map((x, i) => [`player ${i}${i === 0 ? ' (captain)' : ''}`, x])];
  let count = 0;
  for (const [label, sink] of all) {
    for (const p of sink.payloads) { assertPrivate(p, s.ids, label); count++; }
  }
  assert.ok(count > 60, `checked ${count} payloads`);
  s.room.destroy();
});

test('privacy: the captain sees exactly what everyone else sees', async () => {
  const s = setup();
  s.act(0, 'start');
  answer(s, 0, 'yes');
  answer(s, 1, 'no');
  await s.flush();
  const strip = (p) => { const g = structuredClone(p.game); delete g.responded; return g; };
  assert.deepEqual(strip(s.sinks[0].last()), strip(s.sinks[1].last()));
  assert.deepEqual(strip(s.sinks[0].last()), strip(s.sinks[3].last()));
  const tvGame = s.tv.last().game;
  assert.deepEqual(strip(s.sinks[0].last()), { ...tvGame, eligible: true });
  for (const i of [0, 1, 2, 3, 4]) answer(s, i, 'yes');
  await s.flush();
  assert.deepEqual(strip(s.sinks[0].last()), strip(s.sinks[4].last()));
  s.room.destroy();
});

test('privacy: payloads after a Yes and after a No are identical and hold no choice', async () => {
  const s = setup();
  s.act(0, 'start');
  await s.flush();
  const before = s.sinks[1].payloads.length;
  const r1 = answer(s, 1, 'yes');
  await s.flush();
  const afterYes = s.sinks[1].last().game;
  const r2 = answer(s, 2, 'no');
  await s.flush();
  const afterNo = s.sinks[2].last().game;
  const r3 = answer(s, 3, 'pass');
  await s.flush();
  const afterPass = s.sinks[3].last().game;
  assert.deepEqual(r1, r2);
  assert.deepEqual(r2, r3);
  assert.ok(s.sinks[1].payloads.length > before);
  const shape = (g) => ({ ...g, answered: 0 });
  assert.deepEqual(shape(afterYes), shape(afterNo), 'same shape and values after Yes and No');
  assert.deepEqual(shape(afterNo), shape(afterPass), 'and after Pass');
  assert.equal(afterYes.responded, true);
  // Changing an answer sends nothing new to anyone: the count hasn't moved.
  const counts = [s.tv, ...s.sinks].map((x) => x.payloads.length);
  answer(s, 1, 'no');
  answer(s, 2, 'yes');
  await s.flush();
  assert.deepEqual([s.tv, ...s.sinks].map((x) => x.payloads.length), counts, 'a changed answer is not broadcast');
  s.room.destroy();
});

test('privacy: individual answers are gone once a statement closes, and never reach snapshots or logs', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bsg-naughty-'));
  const logged = [];
  const saved = {};
  for (const k of ['log', 'info', 'warn', 'error', 'debug']) {
    saved[k] = console[k];
    console[k] = (...a) => logged.push(a.map(String).join(' '));
  }
  try {
    const s = setup();
    s.room.dataDir = dir;
    s.act(0, 'start');
    for (let i = 0; i < 4; i++) answer(s, i, i % 2 ? 'no' : 'yes');
    assert.equal(s.room.game.heldAnswers(), 4, 'held in memory while open');
    const open = JSON.stringify(s.room.game.snapshot());
    for (const id of s.ids) assert.ok(!open.includes(id), 'snapshot holds no answers, even while open');
    answer(s, 4, 'yes');
    assert.equal(s.room.game.viewFor('tv').phase, 'result');
    assert.equal(s.room.game.heldAnswers(), 0, 'deleted when the statement closed');
    s.room.saveSnapshot();
    const files = fs.readdirSync(dir).map((f) => fs.readFileSync(path.join(dir, f), 'utf8')).join('\n');
    for (const id of s.ids) assert.ok(!files.includes(id) || !/"(yes|no|pass)"/.test(files), 'no answers on disk');
    assert.ok(!/"(yes|no|pass)"/i.test(files));
    s.room.destroy();
  } finally {
    Object.assign(console, saved);
    fs.rmSync(dir, { recursive: true, force: true });
  }
  assert.deepEqual(logged, [], 'nothing logged at all');
});

// ---- totals -----------------------------------------------------------------------------

test('totals: changed answers, passes, no answers and a dropped phone', async () => {
  const s = setup({ players: 7 });
  s.act(0, 'settings', { seconds: 20 });
  s.act(0, 'start');
  answer(s, 0, 'yes');
  answer(s, 1, 'no');
  answer(s, 2, 'yes');
  answer(s, 2, 'no'); // changed: counts as No
  answer(s, 3, 'pass'); // left out
  // 4: never answers
  answer(s, 5, 'yes');
  s.disconnects[5](); // answered, then the phone dropped: still counts
  answer(s, 6, 'no');
  s.disconnects[6]();
  answer(s, 6, 'yes'); // a change sent as the phone drops still counts
  let g = s.room.game.viewFor('tv');
  assert.equal(g.phase, 'statement', 'player 5 (connected) has not answered yet');
  assert.equal(g.answered, 6);
  assert.equal(g.of, 7);
  s.clock.t += 20_000;
  s.room.game.tick();
  g = s.room.game.viewFor('tv');
  assert.equal(g.phase, 'result');
  assert.deepEqual(g.totals, { yes: 3, no: 2 });
  assert.equal(g.tooFew, false);
  s.room.destroy();
});

test('totals: three answers show "too few" and no totals; four show totals', async () => {
  const s = setup({ players: 5 });
  s.act(0, 'start');
  answer(s, 0, 'yes');
  answer(s, 1, 'no');
  answer(s, 2, 'yes');
  answer(s, 3, 'pass');
  answer(s, 4, 'pass');
  await s.flush();
  for (const p of [s.tv.last(), ...s.sinks.map((x) => x.last())]) {
    assert.equal(p.game.phase, 'result');
    assert.equal(p.game.tooFew, true);
    assert.ok(!keysOf(p.game).has('totals') && !keysOf(p.game).has('yes'), 'no numbers at all');
  }
  s.act(0, 'next');
  answer(s, 0, 'yes');
  answer(s, 1, 'no');
  answer(s, 2, 'yes');
  answer(s, 3, 'no');
  answer(s, 4, 'pass');
  await s.flush();
  assert.deepEqual(s.tv.last().game.totals, { yes: 2, no: 2 });
  assert.equal(s.tv.last().game.tooFew, false);
  s.room.destroy();
});

test('skipping reveals nothing and is left out of the summary', async () => {
  const s = setup();
  s.act(0, 'settings', { length: 10 });
  s.act(0, 'start');
  const skipped = s.room.game.viewFor('tv').statement;
  for (let i = 0; i < 4; i++) answer(s, i, 'yes');
  await s.flush();
  const before = [s.tv, ...s.sinks].map((x) => x.payloads.length);
  assert.ok(s.act(1, 'skip').error, 'captain only');
  assert.equal(s.act(0, 'skip'), true);
  await s.flush();
  assert.equal(s.room.game.heldAnswers(), 0);
  const after = [s.tv, ...s.sinks].flatMap((x, i) => x.payloads.slice(before[i])).map((p) => JSON.parse(p).game);
  assert.equal(after.length, 6, 'one update to each screen');
  assert.ok(after.every((g) => g.phase === 'statement' && !keysOf(g).has('totals')), 'straight on to the next statement');
  assert.notEqual(s.room.game.viewFor('tv').statement, skipped);
  assert.equal(s.room.game.viewFor('tv').number, 1, 'a skipped statement does not count');
  for (let i = 0; i < 5; i++) answer(s, i, 'yes');
  s.act(0, 'end');
  const end = s.room.game.viewFor('tv');
  assert.equal(end.phase, 'end');
  assert.ok(!JSON.stringify(end.summary).includes(skipped.replace(/^I have never /, '').replace(/\.$/, '')));
  s.room.destroy();
});

// ---- versions -----------------------------------------------------------------------------

test('a Nice game never loads or sends a Naughty statement', async () => {
  const s = setup();
  s.act(0, 'settings', { length: 0 });
  s.act(0, 'start');
  for (let n = 0; n < 30; n++) {
    for (let i = 0; i < 5; i++) answer(s, i, 'yes');
    s.act(0, 'next');
  }
  s.act(0, 'end');
  await s.flush();
  assert.deepEqual(s.source.loads, ['nice']);
  for (const sink of [s.tv, ...s.sinks]) {
    for (const p of sink.payloads) assert.ok(!p.includes('misbehaved'), 'no Naughty text');
  }
  s.room.destroy();
});

test('statement files: nice.txt has 80, and adult statements come only from ADULT_CONTENT_DIR', async () => {
  const { fileSource, parseStatements } = await import('../games/naughty-list/statements.js');
  const dir = path.resolve(import.meta.dirname, '../games/naughty-list');
  const nice = parseStatements(fs.readFileSync(path.join(dir, 'nice.txt'), 'utf8'));
  assert.equal(nice.length, 80);
  for (const x of nice) {
    assert.ok(!/^i have never/i.test(x), 'stored as the ending only');
    assert.ok(!/[.!?]$/.test(x), 'no full stop');
  }
  assert.ok(!fs.existsSync(path.join(dir, 'naughty.txt')), 'no adult statements in this repo');

  // Without the folder: family version only, and only nice.txt is ever read.
  const read = [];
  const readFile = (f, e) => { read.push(f); return fs.readFileSync(f, e); };
  const plain = fileSource({ dir, dataDir: null, readFile });
  assert.deepEqual(plain.versions(), ['nice']);
  assert.throws(() => plain.load('naughty'));
  plain.load('nice');
  assert.deepEqual(read.map((f) => path.basename(f)), ['nice.txt']);

  // A folder with no naughty.txt is the same as none.
  const empty = fs.mkdtempSync(path.join(os.tmpdir(), 'bsg-adult-empty-'));
  assert.deepEqual(fileSource({ dir, adultDir: empty, dataDir: null }).versions(), ['nice']);

  // With it: naughty.txt is read from that folder and nowhere else.
  const pack = fs.mkdtempSync(path.join(os.tmpdir(), 'bsg-adult-'));
  fs.writeFileSync(path.join(pack, 'naughty.txt'), '# test pack\nheld a made-up test line one\nheld a made-up test line two\n');
  read.length = 0;
  const withPack = fileSource({ dir, adultDir: pack, dataDir: null, readFile });
  assert.deepEqual(withPack.versions(), ['nice', 'naughty']);
  const deck = withPack.load('naughty');
  assert.deepEqual(read, [path.join(pack, 'naughty.txt')]);
  assert.match(deck.draw(() => 0, new Set()), /^held a made-up test line/);
  fs.rmSync(empty, { recursive: true, force: true });
  fs.rmSync(pack, { recursive: true, force: true });
});

/** Wording that only belongs to the adult version. "The Naughty List" itself is the game's name. */
const ADULT_WORDING = /18\+|adults? only|flirt|sit this one out|count me in|hide screen|naughty(?![\s-]*list)/i;

test('a server started without ADULT_CONTENT_DIR sends no adult wording to any client', async () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'bsg-family-'));
  const app = await startServer({
    ai: null, port: 0, dataDir, quiet: true, bindHost: '127.0.0.1', deck: fakeDeck(),
    game: naughty, adultContentDir: null,
  });
  const base = `http://127.0.0.1:${app.port}`;
  const post = async (body) => (await fetch(base + '/api/action', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  })).json();
  const streams = [];
  const texts = []; // every response body any client could get
  try {
    // Every page, script and stylesheet a browser could load.
    const root = path.resolve(import.meta.dirname, '..');
    const urls = ['/', '/join'];
    for (const dirName of ['js', 'css']) {
      for (const f of fs.readdirSync(path.join(root, 'public', dirName))) urls.push(`/${dirName}/${f}`);
    }
    for (const g of fs.readdirSync(path.join(root, 'games'))) {
      const gdir = path.join(root, 'games', g);
      if (!fs.statSync(gdir).isDirectory()) continue;
      for (const f of fs.readdirSync(gdir)) urls.push(`/games/${g}/${f}`);
    }
    let served = 0;
    for (const u of urls) {
      const r = await fetch(base + u);
      const body = await r.text();
      if (r.ok) { served++; texts.push([u, body]); }
    }
    assert.ok(served >= 15, `served ${served} files`);
    assert.equal((await fetch(base + '/games/naughty-list/client-adult.js')).status, 404);
    assert.equal((await fetch(base + '/games/naughty-list/client-adult.css')).status, 404);

    // A full family game with five phones; the captain also tries to pick the other version.
    const tv = new Stream(base + '/api/events?tv=1');
    streams.push(tv);
    const toks = [];
    for (let i = 0; i < 5; i++) {
      const r = await (await fetch(base + '/api/join', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: `Phone ${i}` }) })).json();
      toks.push(r.token);
      streams.push(new Stream(`${base}/api/events?token=${r.token}`));
    }
    await tv.until((st) => st.teams.length === 5 && st.teams.every((t) => t.connected));
    const act = (i, type, data = {}) => post({ token: toks[i], type, ...data });
    const refused = await act(0, 'settings', { version: 'naughty' });
    assert.ok(refused.error);
    texts.push(['error', JSON.stringify(refused)]);
    await act(0, 'settings', { length: 10 });
    assert.deepEqual(await act(0, 'start', { adults: true }), { ok: true });
    for (let n = 1; n <= 10; n++) {
      await tv.until((st) => st.game.phase === 'statement' && st.game.number === n);
      for (let i = 0; i < 5; i++) await act(i, 'answer', { choice: (i + n) % 2 ? 'yes' : 'no' });
      await tv.until((st) => st.game.phase === 'result' && st.game.number === n);
      await act(0, 'next');
    }
    await tv.until((st) => st.game.phase === 'end');
    await act(0, 'backToLobby');
    await tv.until((st) => st.game.phase === 'lobby');
    for (const st of streams) {
      for (const p of st.states) {
        texts.push(['sse', JSON.stringify(p)]);
        const keys = keysOf(p.game);
        for (const k of ['adult', 'adultsOnly', 'version', 'consent', 'hidden', 'optedIn']) assert.ok(!keys.has(k), `no ${k} in the game view`);
      }
    }
    assert.ok(texts.length > 100);
    for (const [where, body] of texts) {
      const m = body.match(ADULT_WORDING);
      assert.equal(m, null, `adult wording in ${where}: ${m?.[0]}`);
    }
  } finally {
    streams.forEach((x) => x.close());
    await app.close();
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
});

test('with ADULT_CONTENT_DIR set, the adult client files are served and Naughty can be picked', async () => {
  const pack = fs.mkdtempSync(path.join(os.tmpdir(), 'bsg-adult-'));
  fs.writeFileSync(path.join(pack, 'naughty.txt'), 'held a made-up test line\n');
  const app = await startServer({
    ai: null, port: 0, dataDir: null, quiet: true, bindHost: '127.0.0.1', deck: fakeDeck(),
    game: naughty, adultContentDir: pack,
  });
  const base = `http://127.0.0.1:${app.port}`;
  try {
    assert.equal((await fetch(base + '/games/naughty-list/client-adult.js')).status, 200);
    const r = await (await fetch(base + '/api/join', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: 'Cap' }) })).json();
    const res = await (await fetch(base + '/api/action', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ token: r.token, type: 'settings', version: 'naughty' }),
    })).json();
    assert.deepEqual(res, { ok: true });
    const view = app.room.game.viewFor('tv');
    assert.equal(view.adult, true);
    assert.equal(view.adultsOnly, true);
  } finally {
    await app.close();
    fs.rmSync(pack, { recursive: true, force: true });
  }
});

test('Naughty: needs the captain\'s 18+ confirmation; phones that haven\'t opted in get no statements', async () => {
  const s = setup({ players: 6 });
  assert.equal(s.act(0, 'settings', { version: 'naughty' }), true);
  assert.ok(s.act(0, 'start').error, 'not without confirming everyone is 18 or over');
  assert.ok(s.act(0, 'start', { adults: 'yes' }).error);
  assert.equal(s.act(0, 'start', { adults: true }), true);
  let tv = s.room.game.viewFor('tv');
  assert.equal(tv.phase, 'consent');
  assert.equal(tv.adultsOnly, true);
  assert.ok(!tv.statement, 'cover screen: no statement yet');
  for (const i of [0, 1, 2, 3]) assert.equal(s.act(i, 'optIn'), true);
  assert.equal(s.act(4, 'sitOut'), true);
  // Player 5 hasn't chosen.
  assert.ok(s.act(1, 'begin').error, 'captain only');
  assert.equal(s.act('tv', 'advance').error !== undefined, true, 'the TV cannot start it');
  assert.equal(s.act(0, 'begin'), true);
  tv = s.room.game.viewFor('tv');
  assert.equal(tv.phase, 'statement');
  assert.equal(tv.of, 4, 'only opted-in players count');
  assert.ok(s.act(4, 'answer', { choice: 'yes' }).error, 'sitting out: cannot answer');
  assert.ok(s.act(5, 'answer', { choice: 'yes' }).error, 'not opted in: cannot answer');
  // A late joiner.
  const late = s.add('Late Arrival');
  await s.flush();
  for (let i = 0; i < 4; i++) answer(s, i, 'yes');
  s.act(0, 'next');
  answer(s, 0, 'no');
  s.act(0, 'hide');
  s.act(0, 'hide');
  for (let i = 0; i < 4; i++) answer(s, i, 'no');
  s.act(0, 'end');
  await s.flush();
  for (const i of [4, 5, late]) {
    for (const p of s.sinks[i].payloads) {
      assert.ok(!p.includes('misbehaved'), `player ${i} saw a statement`);
      const g = JSON.parse(p).game;
      assert.ok(!g.statement && !g.summary && !g.totals, `player ${i} got statement data`);
    }
  }
  const lateView = s.sinks[late].last().game;
  assert.equal(lateView.consent, null, 'the late joiner is asked to opt in');
  assert.equal(lateView.eligible, false);
  // Opting in later shows what's on now.
  assert.equal(s.act(late, 'optIn'), true);
  await s.flush();
  assert.ok(s.sinks[late].last().game.summary, 'after opting in, they see the summary');
  s.room.destroy();
});

test('the version returns to Nice for each new game', () => {
  const s = setup();
  s.act(0, 'settings', { version: 'naughty', length: 10, seconds: 40 });
  s.act(0, 'start', { adults: true });
  for (let i = 0; i < 5; i++) s.act(i, 'optIn');
  s.act(0, 'begin');
  s.act(0, 'end');
  assert.equal(s.act(0, 'playAgain'), true);
  let g = s.room.game.viewFor('tv');
  assert.equal(g.settings.version, 'nice');
  assert.equal(g.settings.length, 10, 'other settings kept');
  s.act(0, 'settings', { version: 'naughty' });
  s.act(0, 'start', { adults: true });
  s.act(0, 'end');
  s.act(0, 'backToLobby');
  g = s.room.game.viewFor('tv');
  assert.equal(g.phase, 'lobby');
  assert.equal(g.settings.version, 'nice');
  // Switching away and back starts fresh too.
  s.act(0, 'settings', { version: 'naughty' });
  s.act(0, 'pickGame', { gameId: 'odd-sprout-out' });
  s.act(0, 'pickGame', { gameId: 'naughty-list' });
  assert.equal(s.room.game.viewFor('tv').settings.version, 'nice');
  s.room.destroy();
});

test('Hide screen removes the statement from the TV payload, not just from view', async () => {
  const s = setup();
  s.act(0, 'settings', { version: 'naughty' });
  s.act(0, 'start', { adults: true });
  for (let i = 0; i < 5; i++) s.act(i, 'optIn');
  s.act(0, 'begin');
  await s.flush();
  const text = s.tv.last().game.statement;
  assert.ok(text.includes('misbehaved'));
  assert.ok(s.act(1, 'hide').error, 'captain only');
  assert.equal(s.act(0, 'hide'), true);
  await s.flush();
  const hidden = s.tv.last();
  assert.equal(hidden.game.hidden, true);
  assert.ok(!JSON.stringify(hidden).includes('misbehaved'), 'nothing to show on the TV');
  for (let i = 0; i < 5; i++) answer(s, i, 'yes');
  await s.flush();
  assert.ok(!JSON.stringify(s.tv.last()).includes('misbehaved'), 'still hidden through the result');
  assert.ok(!keysOf(s.tv.last().game).has('totals'));
  assert.ok(s.sinks[1].last().game.statement, 'phones carry on');
  assert.equal(s.act(0, 'hide'), true);
  await s.flush();
  assert.ok(s.tv.last().game.statement.includes('misbehaved'), 'back again');
  s.room.destroy();
});

test('AI teams cannot play: no offer, and seated AI teams are benched', async () => {
  const ai = stubAi(async () => 'yes');
  const s = setup({ players: 1, minTeams: 1, ai });
  assert.equal(s.room.viewFor(s.ids[0]).aiOffer, null, 'no "Add 2 AI teams" for this game');
  assert.match(s.act(0, 'addAiTeams').error, /can't play/);
  // AI teams seated in another game sit this one out.
  s.act(0, 'pickGame', { gameId: 'odd-sprout-out' });
  assert.equal(s.act(0, 'addAiTeams'), true);
  s.act(0, 'pickGame', { gameId: 'naughty-list' });
  for (let i = 0; i < 3; i++) s.add(`Guest ${i}`);
  s.act(0, 'start');
  await s.flush();
  await new Promise((r) => setTimeout(r, 30));
  const g = s.room.game.viewFor('tv');
  assert.equal(g.of, 4, 'the two AI teams are not counted');
  assert.equal(g.answered, 0, 'and never answer');
  s.room.destroy();
});

// ---- full games ---------------------------------------------------------------------------

test('a scripted full Nice game with five players', async () => {
  const s = setup();
  s.act(0, 'settings', { length: 10, seconds: 20 });
  assert.equal(s.act(0, 'start'), true);
  const shares = [];
  for (let n = 0; n < 10; n++) {
    const g = s.room.game.viewFor('tv');
    assert.equal(g.number, n + 1);
    assert.match(g.statement, /^I have never .+\.$/);
    const yes = n % 6; // 0..5 Yes
    for (let i = 0; i < 5; i++) answer(s, i, i < yes ? 'yes' : 'no');
    const r = s.room.game.viewFor('tv');
    assert.deepEqual(r.totals, { yes: Math.min(yes, 5), no: 5 - Math.min(yes, 5) });
    shares.push(Math.min(yes, 5) / 5);
    assert.equal(s.act('tv', 'advance'), true, 'the TV Next moves on too');
  }
  const end = s.room.game.viewFor('tv');
  assert.equal(end.phase, 'end');
  assert.equal(end.summary.guiltiest.share, 1);
  assert.equal(end.summary.purest.share, 0);
  assert.ok(Math.abs(end.summary.divider.share - 0.5) <= 0.1);
  const overall = shares.reduce((a, b) => a + b, 0) / shares.length;
  assert.ok(Math.abs(end.summary.verdict.share - overall) < 1e-9);
  assert.equal(s.act(0, 'playAgain'), true);
  s.room.destroy();
});

test('a scripted full Naughty game with five phones over HTTP, every SSE payload checked', async () => {
  const source = listSource();
  const app = await startServer({
    ai: null, port: 0, dataDir: null, quiet: true, bindHost: '127.0.0.1', deck: fakeDeck(),
    game: naughty, config: { 'naughty-list': source },
  });
  const base = `http://127.0.0.1:${app.port}`;
  const post = async (body) => (await fetch(base + '/api/action', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  })).json();
  const streams = [];
  try {
    const tv = new Stream(base + '/api/events?tv=1');
    streams.push(tv);
    const toks = [];
    for (let i = 0; i < 5; i++) {
      const r = await (await fetch(base + '/api/join', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: `Phone ${i}` }) })).json();
      toks.push(r.token);
      streams.push(new Stream(`${base}/api/events?token=${r.token}`));
    }
    const ids = (await tv.until((st) => st.teams.length === 5 && st.teams.every((t) => t.connected))).teams.map((t) => t.id);
    const act = (i, type, data = {}) => post({ token: toks[i], type, ...data });
    await act(0, 'settings', { version: 'naughty', length: 10 });
    assert.equal((await act(0, 'start')).error !== undefined, true);
    assert.deepEqual(await act(0, 'start', { adults: true }), { ok: true });
    await tv.until((st) => st.game.phase === 'consent');
    for (let i = 0; i < 5; i++) await act(i, 'optIn');
    await act(0, 'begin');
    for (let n = 1; n <= 10; n++) {
      await tv.until((st) => st.game.phase === 'statement' && st.game.number === n);
      for (let i = 0; i < 5; i++) await act(i, 'answer', { choice: (i + n) % 3 === 0 ? 'yes' : (i + n) % 3 === 1 ? 'no' : 'pass' });
      if (n === 3) await act(0, 'hide');
      if (n === 4) await act(0, 'hide');
      const res = await tv.until((st) => st.game.phase === 'result' || st.game.hidden);
      if (!res.game.hidden) assert.ok(res.game.tooFew || res.game.totals);
      await act(0, 'next');
    }
    const end = await tv.until((st) => st.game.phase === 'end');
    assert.ok(end.game.summary);
    assert.equal(end.game.adultsOnly, true);
    await act(0, 'playAgain');
    await tv.until((st) => st.game.phase === 'lobby' && st.game.settings.version === 'nice');
    let checked = 0;
    for (const st of streams) {
      for (const p of st.states) { assertPrivate(JSON.stringify(p), ids, 'sse'); checked++; }
    }
    assert.ok(checked > 100, `checked ${checked} payloads`);
    assert.deepEqual(source.loads, ['naughty']);
  } finally {
    streams.forEach((x) => x.close());
    await app.close();
  }
});

test('two players are enough; Force play lets the captain start alone to read the statements', async () => {
  assert.equal(naughty.minTeams, 2);
  // Two players start normally.
  const two = setup({ players: 2 });
  assert.equal(two.act(0, 'start'), true);
  assert.equal(two.room.game.viewFor('tv').phase, 'statement');
  two.room.destroy();

  // One player: only with Force play, only the captain, never the TV.
  const s = setup({ players: 1 });
  assert.ok(s.act(0, 'start').error, 'one player needs Force play');
  assert.ok(s.act('tv', 'start', { force: true }).error, 'the TV cannot force play');
  assert.equal(s.act(0, 'start', { force: true }), true);
  let v = s.room.game.viewFor(s.ids[0]);
  assert.equal(v.phase, 'statement');
  assert.match(v.statement, /^I have never /);
  // Stepping through: close, read, next. Totals stay hidden (too few to keep it secret).
  assert.equal(s.act(0, 'answer', { choice: 'yes' }), true);
  v = s.room.game.viewFor('tv');
  assert.equal(v.phase, 'result');
  assert.equal(v.tooFew, true);
  assert.ok(!v.totals);
  assert.match(v.statement, /^I have never /);
  assert.equal(s.act(0, 'next'), true);
  assert.equal(s.act(0, 'skip'), true, 'skip works for reading too');
  assert.equal(s.room.game.viewFor('tv').number, 2);
  s.room.destroy();

  // Naughty: Force play still needs the 18+ confirmation and opting in.
  const n = setup({ players: 1 });
  n.act(0, 'settings', { version: 'naughty' });
  assert.ok(n.act(0, 'start', { force: true }).error, 'still needs the 18+ confirmation');
  assert.equal(n.act(0, 'start', { adults: true, force: true }), true);
  assert.ok(n.act(0, 'begin', { force: true }).error, 'nobody has opted in yet');
  n.act(0, 'optIn');
  assert.ok(n.act(0, 'begin').error, 'one opted in needs Force play');
  assert.equal(n.act(0, 'begin', { force: true }), true);
  assert.equal(n.room.game.viewFor('tv').phase, 'statement');
  assert.deepEqual(n.source.loads, ['naughty']);
  n.room.destroy();
});

test('Force play leaves the used-statements record alone, so checking doesn\'t use them up', async () => {
  const s = setup({ players: 1 });
  s.act(0, 'start', { force: true });
  s.act(0, 'end');
  s.act(0, 'backToLobby');
  s.add('Player 2');
  s.act(0, 'start');
  assert.deepEqual(s.source.remembers, [false, true]);
  s.room.destroy();

  const { fileSource } = await import('../games/naughty-list/statements.js');
  const dir = path.resolve(import.meta.dirname, '../games/naughty-list');
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'bsg-used-'));
  const deck = fileSource({ dir, dataDir }).load('nice', { remember: false });
  for (let i = 0; i < 5; i++) assert.ok(deck.draw(Math.random, new Set()));
  assert.ok(!fs.existsSync(path.join(dataDir, 'used-nice.json')), 'nothing recorded');
  fileSource({ dir, dataDir }).load('nice').draw(Math.random, new Set());
  assert.ok(fs.existsSync(path.join(dataDir, 'used-nice.json')), 'a real game records');
  fs.rmSync(dataDir, { recursive: true, force: true });
});

// ---- Noisy Yes ----------------------------------------------------------------------------
// The one mode where answers are given away, so only as far as players were told.

/** A Nice game with Noisy Yes on, at the first statement. */
function noisyGame(opts) {
  const s = setup(opts);
  assert.equal(s.act(0, 'settings', { noisy: true }), true);
  assert.equal(s.act(0, 'start'), true);
  assert.equal(s.act(0, 'begin'), true);
  return s;
}
const squealers = (s) => s.sinks.map((x, i) => (x.last().game.squeal ? i : -1)).filter((i) => i >= 0);

test('Noisy Yes off: the action is refused, nobody is remembered, and no payload mentions it', async () => {
  const s = setup();
  s.act(0, 'start');
  assert.equal(s.room.game.viewFor('tv').phase, 'statement', 'no notice');
  for (let i = 0; i < 5; i++) answer(s, i, 'yes');
  assert.equal(s.room.game.heldYes(), 0);
  assert.ok(s.act(0, 'squeal').error);
  await s.flush();
  for (const x of [s.tv, ...s.sinks]) {
    for (const p of x.payloads) {
      const keys = keysOf(JSON.parse(p).game);
      for (const k of ['squeal', 'needsNotice']) assert.ok(!keys.has(k), k);
      assert.ok(!JSON.parse(p).game.noisy);
    }
  }
  s.room.destroy();
});

test('Noisy Yes: everyone is told first, and it is fixed once the game starts', async () => {
  const s = setup();
  assert.ok(s.act(1, 'settings', { noisy: true }).error, 'captain only');
  s.act(0, 'settings', { noisy: true });
  await s.flush();
  for (const x of [s.tv, ...s.sinks]) assert.equal(x.last().game.noisy, true, 'shown in the lobby');
  s.act(0, 'start');
  await s.flush();
  for (const x of [s.tv, ...s.sinks]) {
    assert.equal(x.last().game.phase, 'notice');
    assert.ok(!x.last().game.statement);
  }
  assert.ok(answer(s, 1, 'yes').error, 'no answers before the notice');
  assert.ok(s.act(1, 'begin').error, 'captain only');
  s.act(0, 'begin');
  assert.ok(s.act(0, 'settings', { noisy: false }).error, 'fixed mid-game');
  assert.equal(s.room.game.viewFor(s.ids[1]).noisy, true);
  s.room.destroy();
});

test('Noisy Yes: only the Yes phones get the signal, a changed answer counts as the last one', async () => {
  const s = noisyGame({ players: 7 });
  answer(s, 0, 'no'); // the captain
  answer(s, 1, 'yes');
  answer(s, 2, 'yes');
  answer(s, 2, 'no'); // changed to No
  answer(s, 3, 'no');
  answer(s, 3, 'yes'); // changed to Yes
  answer(s, 4, 'pass');
  answer(s, 5, 'no');
  // 6 never answers
  assert.ok(s.act(0, 'squeal').error, 'not while the statement is open');
  assert.equal(s.act(0, 'close'), true);
  await s.flush();
  assert.deepEqual(squealers(s), [], 'nothing until the captain presses');
  const strip = (g) => { const c = structuredClone(g); delete c.squeal; return c; };
  assert.deepEqual(s.sinks[1].last().game, s.sinks[5].last().game, 'a Yes phone and a No phone look the same until then');
  assert.ok(s.act(1, 'squeal').error, 'captain only');
  assert.ok(s.act('tv', 'squeal').error, 'not from the TV');
  assert.equal(s.act(0, 'squeal'), true);
  await s.flush();
  assert.deepEqual(squealers(s), [1, 3]);
  assert.ok(!keysOf(s.tv.last().game).has('squeal'), 'not to the TV');
  assert.deepEqual(strip(s.sinks[1].last().game), s.sinks[0].last().game, 'the captain is told nothing more');
  for (const [i, x] of [s.tv, ...s.sinks].entries()) for (const p of x.payloads) assertPrivate(p, s.ids, `noisy ${i}`);
  assert.ok(s.act(0, 'squeal').error, 'one at a time');
  s.clock.t += 3000;
  assert.equal(s.act(0, 'squeal'), true);
  await s.flush();
  assert.equal(s.sinks[1].last().game.squeal, 2, 'each press has its own number, so a phone plays it once');
  s.room.destroy();
});

test('Noisy Yes: a captain who said yes squeals too', async () => {
  const s = noisyGame();
  for (let i = 0; i < 5; i++) answer(s, i, i < 2 ? 'yes' : 'no');
  s.act(0, 'squeal');
  await s.flush();
  assert.deepEqual(squealers(s), [0, 1]);
  s.room.destroy();
});

test('Noisy Yes: the Yes list goes with the next statement, is never saved, and needs enough answers', async () => {
  const s = noisyGame();
  for (let i = 0; i < 5; i++) answer(s, i, 'yes');
  assert.equal(s.room.game.heldYes(), 5);
  assert.equal(s.room.game.heldAnswers(), 0, 'the answers themselves are still deleted');
  const snap = JSON.stringify(s.room.game.snapshot());
  for (const id of s.ids) assert.ok(!snap.includes(id));
  assert.ok(!snap.includes('noisy'));
  s.act(0, 'squeal');
  s.act(0, 'next');
  assert.equal(s.room.game.heldYes(), 0);
  await s.flush();
  assert.deepEqual(squealers(s), []);
  // Three answers: too few for totals, so too few to give anyone away.
  for (let i = 0; i < 5; i++) answer(s, i, i < 3 ? 'yes' : 'pass');
  assert.equal(s.room.game.viewFor('tv').tooFew, true);
  assert.equal(s.room.game.heldYes(), 0);
  assert.ok(s.act(0, 'squeal').error);
  // Ending the game forgets them too.
  s.act(0, 'next');
  for (let i = 0; i < 5; i++) answer(s, i, 'yes');
  assert.equal(s.room.game.heldYes(), 5);
  s.act(0, 'end');
  assert.equal(s.room.game.heldYes(), 0);
  s.room.destroy();
});

test('Noisy Yes: late joiners see the notice, and no statement, before they can answer', async () => {
  const s = noisyGame();
  const late = s.add('Late Arrival');
  await s.flush();
  let g = s.sinks[late].last().game;
  assert.equal(g.needsNotice, true);
  assert.ok(!g.statement);
  assert.ok(answer(s, late, 'yes').error);
  assert.equal(s.room.game.viewFor('tv').of, 5, 'nobody waits for them yet');
  assert.equal(s.act(late, 'gotIt'), true);
  await s.flush();
  g = s.sinks[late].last().game;
  assert.ok(g.statement && !g.needsNotice);
  assert.equal(answer(s, late, 'yes'), true);
  // Someone who joins and never taps Got It still sees the ending.
  const later = s.add('Later Still');
  s.act(0, 'end');
  await s.flush();
  assert.equal(s.sinks[later].last().game.phase, 'end');
  assert.ok(!s.sinks[later].last().game.needsNotice);
  s.room.destroy();
});

test('Noisy Yes goes back to off for each new game, including Play Again', () => {
  const s = noisyGame();
  s.act(0, 'end');
  s.act(0, 'playAgain');
  let g = s.room.game.viewFor('tv');
  assert.equal(g.phase, 'statement', 'straight in, with no notice');
  assert.ok(!g.noisy);
  for (let i = 0; i < 5; i++) answer(s, i, 'yes');
  assert.equal(s.room.game.heldYes(), 0);
  s.act(0, 'end');
  s.act(0, 'backToLobby');
  s.act(0, 'settings', { noisy: true });
  s.act(0, 'start');
  s.act(0, 'end');
  s.act(0, 'backToLobby');
  g = s.room.game.viewFor('tv');
  assert.equal(g.settings.noisy, false);
  s.room.destroy();
});

test('Noisy Yes in Naughty: told on the opt-in screen, and phones sitting out never get the signal', async () => {
  const s = setup({ players: 7 });
  s.act(0, 'settings', { version: 'naughty', noisy: true });
  s.act(0, 'start', { adults: true });
  await s.flush();
  assert.equal(s.sinks[3].last().game.phase, 'consent');
  assert.equal(s.sinks[3].last().game.noisy, true, 'known before opting in');
  for (let i = 0; i < 6; i++) s.act(i, 'optIn');
  s.act(6, 'sitOut');
  s.act(0, 'begin');
  assert.equal(s.room.game.viewFor('tv').phase, 'statement', 'no second notice');
  for (let i = 0; i < 6; i++) answer(s, i, i < 4 ? 'yes' : 'no');
  s.act(3, 'sitOut'); // said yes, then sat out before the captain pressed
  s.act(0, 'squeal');
  await s.flush();
  assert.deepEqual(squealers(s), [0, 1, 2]);
  s.room.destroy();
});
