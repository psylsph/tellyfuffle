import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { AiService, BUILTIN_ID } from '../hub/ai.js';
import { BuiltinModel, ENGINE, MODEL, findEngine, findModel, threadCount } from '../hub/llm.js';
import { download } from '../scripts/download.js';
import { deadUrl, fakeModel } from './fake-model.js';
import { makeRoom } from './helpers.js';

const ENGINE_JS = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fake-engine.js');
const ASK = [{ role: 'user', content: 'hi' }];
const wait = async (ok) => { for (let i = 0; i < 200 && !ok(); i++) await new Promise((r) => setTimeout(r, 10)); assert.ok(ok()); };

function builtinModel(o = {}) {
  return new BuiltinModel({ model: () => ENGINE_JS, engine: () => process.execPath, engineArgs: [ENGINE_JS], ...o });
}

/** An AI service with a built-in model, and an environment variable for the fake engine. */
async function setup(t, { baseUrl, mode, builtin, ...o } = {}) {
  if (mode) { process.env.FAKE_ENGINE = mode; t.after(() => { delete process.env.FAKE_ENGINE; }); }
  const b = builtinModel(builtin);
  const ai = new AiService({ baseUrl: baseUrl ?? await deadUrl(), builtin: b, dataDir: null, probeTimeoutMs: 1000, ...o });
  t.after(() => ai.close());
  await ai.refresh();
  return { ai, b };
}

test('no model server: the built-in model is used, the captain is told why, and it starts only when needed', async (t) => {
  const { ai, b } = await setup(t, { apiKey: 'sk-secret' });
  assert.equal(ai.available().ok, true);
  assert.match(ai.available().note, /built-in model, Gemma/);
  const v = ai.view();
  assert.equal(v.inUse, `Built-in (${MODEL.name})`);
  assert.match(v.fallback, /Can't reach/);
  assert.equal(b.state, 'off', 'not started yet');
  assert.equal(await ai.chat(ASK), 'auth:none', 'and the API key is not sent to it');
  assert.equal(b.state, 'ready');
  const { child } = b;
  ai.close();
  await wait(() => child.exitCode != null || child.signalCode != null);
});

test('not installed: nothing changes, and the captain is told how to get it', async (t) => {
  const { ai } = await setup(t, { builtin: { model: () => null } });
  assert.equal(ai.available().ok, false);
  assert.equal(ai.view().builtin.installed, false);
  assert.ok(ai.setModel(BUILTIN_ID).error);
  ai.settings.model = BUILTIN_ID; // picked earlier, then deleted
  assert.match(ai.available().reason, /get-model/);
});

test('a working model server is used, not the built-in model', async (t) => {
  const fm = await fakeModel({ models: ['m'] });
  t.after(() => fm.close());
  const { ai, b } = await setup(t, { baseUrl: fm.url });
  assert.match(ai.view().fallback, /No model chosen/, 'until one is picked');
  ai.setModel('m');
  assert.equal(ai.view().inUse, 'm');
  assert.equal(ai.view().fallback, null);
  assert.equal(await ai.chat(ASK), 'OK');
  assert.equal(b.state, 'off');
});

test('the saved model has gone, or there is no Phi-4: the built-in model fills in and says so', async (t) => {
  const fm = await fakeModel({ models: ['m'] });
  t.after(() => fm.close());
  const { ai } = await setup(t, { baseUrl: fm.url });
  ai.settings.model = 'gone';
  assert.match(ai.view().fallback, /"gone" isn't on the model server/);
  ai.setAlwaysPhi4(true);
  assert.match(ai.view().fallback, /no Phi-4 model/);
});

test('the model server breaks mid-game: the next request uses the built-in model, until a refresh', async (t) => {
  const fm = await fakeModel({ models: ['m'] });
  t.after(() => fm.close());
  const { ai } = await setup(t, { baseUrl: fm.url });
  ai.setModel('m');
  fm.state.badJson = true;
  await assert.rejects(ai.chat(ASK), /wasn't the JSON/);
  assert.equal(await ai.chat(ASK), 'auth:none');
  assert.match(ai.view().fallback, /wasn't the JSON/);
  fm.state.badJson = false;
  await ai.refresh();
  assert.equal(ai.view().inUse, 'm');
});

test('a cancelled request does not count as the model server breaking', async (t) => {
  const fm = await fakeModel({ models: ['m'], delayMs: 300 });
  t.after(() => fm.close());
  const { ai } = await setup(t, { baseUrl: fm.url });
  ai.setModel('m');
  const ctrl = new AbortController();
  const p = ai.chat(ASK, { signal: ctrl.signal });
  setTimeout(() => ctrl.abort(), 30);
  await assert.rejects(p, /Cancelled/);
  assert.equal(ai.view().inUse, 'm');
});

test('the captain can pick the built-in model even with a working server', async (t) => {
  const fm = await fakeModel({ models: ['m'] });
  t.after(() => fm.close());
  const { ai } = await setup(t, { baseUrl: fm.url });
  assert.equal(ai.setModel(BUILTIN_ID), true);
  assert.equal(ai.view().fallback, null, 'a choice, not a fallback');
  assert.equal(ai.view().warning, null);
  assert.equal(await ai.chat(ASK), 'auth:none');
  assert.equal(fm.chats().length, 0);
});

test('an engine that cannot start is tried twice, then only again when asked', async (t) => {
  const { ai, b } = await setup(t, { mode: 'crash' });
  let launches = 0;
  const { launch } = b;
  b.launch = () => { launches += 1; return launch.call(b); };
  for (let i = 0; i < 4; i++) await assert.rejects(ai.chat(ASK), /couldn't start \(code 3\)/);
  assert.equal(launches, 2);
  assert.equal(ai.view().builtin.state, 'error');
  await ai.refresh();
  await assert.rejects(ai.chat(ASK));
  assert.equal(launches, 3);
});

test('an engine that dies is started again for the next request', async (t) => {
  const { ai, b } = await setup(t, { mode: 'die' });
  await ai.chat(ASK);
  await wait(() => b.state === 'off');
  assert.equal(await ai.chat(ASK), 'auth:none');
});

test('it is unloaded after a quiet spell, each request puts that off, and the next one loads it again', async (t) => {
  const { ai, b } = await setup(t, { builtin: { idleMs: 400 } });
  await ai.chat(ASK);
  const { child } = b;
  for (let i = 0; i < 4; i++) { // busy for longer than the limit
    await new Promise((r) => setTimeout(r, 150));
    await ai.chat(ASK);
  }
  assert.equal(b.child, child, 'still the same one while in use');
  await wait(() => b.state === 'off');
  await wait(() => child.exitCode != null || child.signalCode != null);
  assert.equal(b.error, null, 'not reported as a fault');
  assert.equal(ai.available().ok, true, 'AI teams are still on offer');
  assert.equal(await ai.chat(ASK), 'auth:none');
  assert.notEqual(b.child, child);
});

test('the built-in model unloads after 10 minutes unless told otherwise', () => {
  assert.equal(new BuiltinModel().idleMs, 600_000);
});

test('the lobby offers AI teams with the built-in model, and only the captain sees AI settings', async (t) => {
  const { ai } = await setup(t);
  const { room } = makeRoom({ ai });
  t.after(() => room.destroy());
  const cap = room.join('Captain').token;
  room.connect(cap, { send() {}, gone() {} });
  const offer = room.viewFor(room.teamForToken(cap).id).aiOffer;
  assert.equal(offer.disabled, null);
  assert.match(offer.note, /use the built-in model/);
  assert.equal(room.viewFor('tv').ai, undefined);
});

test('finding the files: LLM_MODEL and LLAMA_SERVER win, and never fall back if wrong', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tf-model-'));
  const saved = { ...process.env };
  t.after(() => {
    for (const k of ['MODEL_DIR', 'LLM_MODEL', 'LLAMA_SERVER']) {
      if (saved[k] == null) delete process.env[k]; else process.env[k] = saved[k];
    }
    fs.rmSync(dir, { recursive: true, force: true });
  });
  delete process.env.LLM_MODEL;
  process.env.MODEL_DIR = dir;
  assert.equal(findModel('/nowhere'), null);
  fs.writeFileSync(path.join(dir, MODEL.file), 'x');
  assert.equal(findModel('/nowhere'), path.join(dir, MODEL.file));
  process.env.LLM_MODEL = path.join(dir, 'missing.gguf');
  assert.equal(findModel('/nowhere'), null);
  process.env.LLAMA_SERVER = path.join(dir, 'missing');
  assert.equal(findEngine('/nowhere'), null);
});

test('threads: all of a 4-thread computer, half of a bigger one, 8 at most', () => {
  assert.deepEqual([2, 4, 6, 8, 12, 32].map(threadCount), [2, 4, 4, 4, 6, 8]);
});

test('downloads are checked before they are kept', async (t) => {
  const body = Buffer.from('a small model');
  const srv = http.createServer((q, r) => { if (q.url === '/ok') r.end(body); else { r.statusCode = 404; r.end(); } });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tf-dl-'));
  t.after(() => { srv.close(); fs.rmSync(dir, { recursive: true, force: true }); });
  const base = `http://127.0.0.1:${srv.address().port}`;
  const sha256 = crypto.createHash('sha256').update(body).digest('hex');
  const dest = path.join(dir, 'sub', 'model');
  await assert.rejects(download({ url: `${base}/ok`, dest, sha256: '0'.repeat(64) }), /wrong checksum/);
  await assert.rejects(download({ url: `${base}/no`, dest, sha256 }), /404/);
  assert.deepEqual(fs.readdirSync(path.dirname(dest)), [], 'nothing left behind');
  await download({ url: `${base}/ok`, dest, sha256 });
  assert.deepEqual(fs.readFileSync(dest), body);
});

test('the engine workflow builds the version the app asks for', () => {
  const yml = fs.readFileSync(new URL('../.github/workflows/engine.yml', import.meta.url), 'utf8');
  assert.match(yml, new RegExp(`TAG: ${ENGINE.tag}\\n`));
  assert.ok(yml.match(/IK_COMMIT: (\w+)/)[1].startsWith(ENGINE.tag.replace('engine-', '')));
  for (const { asset } of Object.values(ENGINE.builds)) assert.ok(yml.includes(`asset: ${asset} }`), asset);
});
