// Five teams play a full game over HTTP and SSE, including a disconnect and reconnect.

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { startServer } from '../server.js';
import { fakeDeck } from './helpers.js';
import { Stream } from './sse.js';

test('five teams play a full game over HTTP', async () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'oso-'));
  const app = await startServer({ ai: null, port: 0, dataDir, quiet: true, deck: fakeDeck(), bindHost: '127.0.0.1' });
  const base = `http://127.0.0.1:${app.port}`;
  const postJson = async (p, body) => {
    const r = await fetch(base + p, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    return { status: r.status, body: await r.json() };
  };
  const streams = [];
  try {
    // Pages and static files.
    for (const p of ['/', '/join', '/css/tv.css', '/js/lib.js', '/games/odd-sprout-out/tv.js', '/api/qr.svg']) {
      const r = await fetch(base + p);
      assert.equal(r.status, 200, p);
      await r.arrayBuffer();
    }
    for (const p of ['/../package.json', '/%2e%2e/server.js', '/games/odd-sprout-out/game.js', '/games/../server.js', '/games/%2e%2e/hub/room.js']) {
      const r = await fetch(base + p);
      assert.equal(r.status, 404, p);
      await r.arrayBuffer();
    }
    const big = await postJson('/api/join', { name: 'x'.repeat(5000) });
    assert.equal(big.status, 413);

    const tv = new Stream(base + '/api/events?tv=1');
    streams.push(tv);

    const names = ['Elves', 'Reindeer', 'Snowmen', 'Angels', 'Robins'];
    const tokens = [];
    const phones = [];
    for (const name of names) {
      const r = await postJson('/api/join', { name });
      assert.equal(r.status, 200, JSON.stringify(r.body));
      tokens.push(r.body.token);
      const s = new Stream(`${base}/api/events?token=${encodeURIComponent(r.body.token)}`);
      phones.push(s);
      streams.push(s);
    }
    assert.equal((await postJson('/api/join', { name: 'elves' })).body.error, "That name's taken. Try another.");
    await tv.until((s) => s.teams.length === 5 && s.teams.every((t) => t.connected));
    const ids = (await phones[0].until((s) => s.you)).teams.map((t) => t.id);
    assert.equal(phones[0].last().you.captain, true);

    const act = (i, type, data = {}) => postJson('/api/action', { token: tokens[i], type, ...data });
    assert.equal((await act(1, 'start')).status, 400, 'non-captain cannot start');
    assert.equal((await act(0, 'settings', { target: 5, answerTime: 0 })).status, 200);
    assert.equal((await act(0, 'start')).status, 200);

    // Odd rounds: Elves, Reindeer, Snowmen agree. Even rounds: Elves, Angels, Robins.
    let round = 0;
    let sawDisconnect = false;
    for (;;) {
      round += 1;
      await tv.until((s) => s.game.phase === 'question' && s.game.round === round);
      const team = round % 2 ? [0, 1, 2] : [0, 3, 4];
      const others = [0, 1, 2, 3, 4].filter((i) => !team.includes(i));

      if (round === 2 && !sawDisconnect) {
        // Robins' phone drops mid-question and comes back.
        sawDisconnect = true;
        phones[4].close();
        await tv.until((s) => s.teams.find((t) => t.id === ids[4]).connected === false);
        await act(4, 'draft', { text: 'christmas pudding' }); // posts still work while the stream is down
        const back = new Stream(`${base}/api/events?token=${encodeURIComponent(tokens[4])}`);
        streams.push(back);
        phones[4] = back;
        const st = await back.until((s) => s.game.phase === 'question');
        assert.equal(st.game.myAnswer.text, 'christmas pudding', 'draft kept after reconnect');
        assert.equal(st.you.name, 'Robins');
        await tv.until((s) => s.teams.find((t) => t.id === ids[4]).connected);
      }

      for (const i of team) await act(i, 'lock', { text: i === 0 ? 'Christmas Pudding' : 'christmas puddings' });
      // Privacy: while answering, the TV and other phones never see answers.
      const tvNow = JSON.stringify(tv.last());
      assert.ok(!/pudding/i.test(tvNow), 'TV must not see answers during the question');
      for (const i of others) assert.ok(!/pudding/i.test(JSON.stringify(phones[i].last())), 'other phones must not see answers');
      await act(others[0], 'lock', { text: 'Crackers ' + round });
      await act(others[1], 'lock', { text: 'Tinsel ' + round });

      const chk = await tv.until((s) => s.game.phase === 'check' && s.game.round === round);
      const sizes = chk.game.groups.map((g) => g.members.length).sort((a, b) => b - a);
      assert.deepEqual(sizes, [3, 1, 1]);
      assert.equal((await act(1, 'serve')).status, 400, 'non-captain cannot serve');
      assert.equal((await act(0, 'serve')).status, 200);
      const sc = await tv.until((s) => s.game.phase === 'scores' && s.game.round === round);
      assert.equal(sc.game.result.topAnswer, 'christmas puddings');
      assert.equal(sc.game.sprout, null, 'two lone answers: Sprout unchanged');
      if (sc.game.result.winner) {
        assert.equal(sc.game.result.winner, ids[0]);
        break;
      }
      assert.ok(round < 10, 'game should finish');
      await act(0, 'next');
    }
    assert.equal(round, 4, 'Elves reach 5 pies on question 4 with Second Helpings');
    assert.ok(fs.existsSync(path.join(dataDir, 'snapshot.json')), 'snapshot written after scored rounds');
    await act(0, 'next');
    const w = await tv.until((s) => s.game.phase === 'winner');
    assert.equal(w.game.winner, ids[0]);
    assert.equal(w.game.scores[ids[0]], 5);
    const ph = await phones[0].until((s) => s.game.phase === 'winner');
    assert.equal(ph.game.winner, ids[0]);

    // Captain removes a team: their phone is sent back to the join screen.
    assert.equal((await act(0, 'removeTeam', { teamId: ids[3] })).status, 200);
    await new Promise((r) => setTimeout(r, 50));
    assert.equal(phones[3].gone, 'removed');
    assert.equal((await act(3, 'draft', { text: 'x' })).status, 401);

    // Play again keeps teams and clears scores.
    assert.equal((await act(0, 'playAgain')).status, 200);
    const lob = await tv.until((s) => s.game.phase === 'lobby');
    assert.equal(lob.teams.length, 4);
    assert.ok(Object.values(lob.game.scores).every((p) => p === 0));

    // TV fallback: Enter/Space/Next posts advance.
    assert.equal((await postJson('/api/action', { tv: 1, type: 'advance' })).status, 200);
    await tv.until((s) => s.game.phase === 'question');

    // Unknown token gets a gone event.
    const stranger = new Stream(`${base}/api/events?token=nope`);
    streams.push(stranger);
    await stranger.done;
    assert.equal(stranger.gone, 'unknown');
  } finally {
    streams.forEach((s) => s.close());
    await app.close();
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
});

test('resume last game from a snapshot', async () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'oso-'));
  try {
    let app = await startServer({ ai: null, port: 0, dataDir, quiet: true, deck: fakeDeck(), bindHost: '127.0.0.1', minTeams: 1 });
    const r = app.room;
    const toks = ['A', 'B', 'C'].map((n) => r.join(n).token);
    r.action(toks[0], 'start');
    r.action(toks[0], 'lock', { text: 'x' });
    r.action(toks[1], 'lock', { text: 'x' });
    r.action(toks[2], 'lock', { text: 'y' });
    assert.equal(r.action(toks[0], 'close'), true); // no phones connected, so close by hand
    assert.equal(r.action(toks[0], 'serve'), true);
    const before = r.game.viewFor('tv');
    await app.close();

    app = await startServer({ ai: null, port: 0, dataDir, quiet: true, deck: fakeDeck(), bindHost: '127.0.0.1', minTeams: 1 });
    const r2 = app.room;
    assert.ok(r2.viewFor('tv').resume, 'resume offered');
    assert.equal(r2.action('tv', 'resume'), true);
    const after = r2.game.viewFor('tv');
    assert.deepEqual(after.scores, before.scores);
    assert.equal(after.sprout, before.sprout);
    assert.equal(after.phase, 'scores');
    assert.ok(r2.teamForToken(toks[1]), 'old phone tokens work after resume');
    await app.close();
  } finally {
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
});

test('Alphabet Stuffing: four teams play a full game over HTTP', async () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'as-'));
  const app = await startServer({ ai: null, port: 0, dataDir, quiet: true, deck: fakeDeck(), bindHost: '127.0.0.1' });
  const base = `http://127.0.0.1:${app.port}`;
  const postJson = async (p, body) => {
    const r = await fetch(base + p, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    return { status: r.status, body: await r.json() };
  };
  const streams = [];
  try {
    for (const p of ['/games/alphabet-stuffing/tv.js', '/games/alphabet-stuffing/phone.js', '/games/alphabet-stuffing/client.css', '/games/alphabet-stuffing/checking.js', '/games/shared/text.js', '/js/hub-ui.js']) {
      const r = await fetch(base + p);
      assert.equal(r.status, 200, p);
      await r.arrayBuffer();
    }
    for (const p of ['/games/alphabet-stuffing/game.js', '/games/alphabet-stuffing/bot.js', '/games/alphabet-stuffing/categories.txt']) {
      const r = await fetch(base + p);
      assert.equal(r.status, 404, p);
      await r.arrayBuffer();
    }
    const tv = new Stream(base + '/api/events?tv=1');
    streams.push(tv);
    const names = ['Holly', 'Ivy', 'Mistletoe', 'Pine'];
    const tokens = [];
    const phones = [];
    for (const name of names) {
      const r = await postJson('/api/join', { name });
      tokens.push(r.body.token);
      const st = new Stream(`${base}/api/events?token=${encodeURIComponent(r.body.token)}`);
      phones.push(st);
      streams.push(st);
    }
    await tv.until((s) => s.teams.length === 4 && s.teams.every((t) => t.connected));
    const ids = tv.last().teams.map((t) => t.id);
    const act = (i, type, data = {}) => postJson('/api/action', { token: tokens[i], type, ...data });

    assert.equal((await act(1, 'pickGame', { gameId: 'alphabet-stuffing' })).status, 400, 'captain only');
    assert.equal((await act(0, 'pickGame', { gameId: 'alphabet-stuffing' })).status, 200);
    await tv.until((s) => s.gameId === 'alphabet-stuffing');
    assert.equal((await act(0, 'settings', { rounds: 3, minutes: 3 })).status, 200);
    assert.equal((await act(0, 'start')).status, 200);

    const letters = [];
    for (let round = 1; round <= 3; round++) {
      let st = await tv.until((s) => s.game.phase === 'letter' && s.game.round === round);
      if (round === 1) {
        assert.equal((await act(0, 'redraw')).status, 200);
        st = await tv.until((s) => s.game.phase === 'letter' && s.game.letter !== letters.at(-1) && s.game.letter !== st.game.letter);
      }
      const L = st.game.letter;
      assert.ok(!letters.includes(L), 'no repeated letters');
      letters.push(L);
      const cats = st.game.categories;
      assert.equal(cats.length, 12);
      assert.equal(cats[0].name, "Boy's name");
      assert.equal(cats[11].name, 'Item of food');
      assert.equal((await act(0, 'startClock')).status, 200);
      await tv.until((s) => s.game.phase === 'answering' && s.game.round === round);

      // Holly and Ivy give the same answers; Mistletoe's are unique; Pine has one wrong letter.
      const a = cats.map((_, c) => `${L}oo${c}`);
      const m = cats.map((_, c) => `${L}qq${c}`);
      const p = cats.map((_, c) => (c === 0 ? 'Xylo' : ''));
      if (round === 2) {
        // Pine's phone drops mid-letter, then comes back with every draft restored.
        await act(3, 'draft', { answers: p });
        phones[3].close();
        await tv.until((s) => s.teams.find((t) => t.id === ids[3]).connected === false);
        const back = new Stream(`${base}/api/events?token=${encodeURIComponent(tokens[3])}`);
        streams.push(back);
        phones[3] = back;
        const got = await back.until((s) => s.game.phase === 'answering');
        assert.deepEqual(got.game.myAnswers, [...p], 'drafts restored after reconnect');
        await tv.until((s) => s.teams.find((t) => t.id === ids[3]).connected);
      }
      await act(0, 'done', { answers: a });
      await act(1, 'done', { answers: [...a] });
      await act(2, 'draft', { answers: m });
      const mid = JSON.stringify(tv.last()) + JSON.stringify(phones[1].last());
      assert.ok(!mid.includes(`${L}qq`), 'nobody else sees answers while answering');
      await act(2, 'done');
      await act(3, 'done', { answers: p });

      let rv = await tv.until((s) => s.game.phase === 'review' && s.game.round === round);
      assert.equal(rv.game.review.rows.find((r) => r.teamId === ids[3]).reason, 'wrong-letter');
      if (round === 1) {
        assert.equal((await act(0, 'restore', { teamId: ids[3] })).status, 200); // the room allows Xylo
        await tv.until((s) => s.game.review.rows.find((r) => r.teamId === ids[3]).points === 2);
        assert.equal((await act(0, 'reviewNext')).status, 200);
        assert.equal((await act(0, 'reject', { teamId: ids[2] })).status, 200); // category 1: Mistletoe rejected
        assert.equal((await act(0, 'reviewBack')).status, 200);
        await tv.until((s) => s.game.review.index === 0);
      }
      // The TV's Next walks the remaining categories and confirms at the end.
      for (;;) {
        const before = tv.last().game;
        if (before.phase !== 'review') break;
        assert.equal((await postJson('/api/action', { tv: 1, type: 'advance' })).status, 200);
        await tv.until((s) => s.game.phase !== 'review' || s.game.review.index !== before.review.index);
      }
      const sc = await tv.until((s) => s.game.phase === 'scores' && s.game.round === round);
      const roundPts = round === 1 ? [12, 12, 22, 2] : [12, 12, 24, 0];
      assert.deepEqual(ids.map((id) => sc.game.roundPoints[id]), roundPts, 'round ' + round);
      assert.equal((await act(0, 'next')).status, 200);
    }
    const w = await tv.until((s) => s.game.phase === 'winner');
    assert.deepEqual(ids.map((id) => w.game.totals[id]), [36, 36, 70, 2]);
    assert.deepEqual(w.game.winners, [ids[2]]);
    const ph = await phones[2].until((s) => s.game.phase === 'winner');
    assert.deepEqual(ph.game.winners, [ids[2]]);
    assert.ok(fs.existsSync(path.join(dataDir, 'snapshot.json')), 'snapshot after confirmed rounds');

    // Play again, then back to the other game with the same teams.
    assert.equal((await act(0, 'playAgain')).status, 200);
    assert.equal((await act(0, 'pickGame', { gameId: 'odd-sprout-out' })).status, 200);
    const lob = await tv.until((s) => s.gameId === 'odd-sprout-out');
    assert.deepEqual(lob.teams.map((t) => t.name), names);
  } finally {
    streams.forEach((st) => st.close());
    await app.close();
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
});
