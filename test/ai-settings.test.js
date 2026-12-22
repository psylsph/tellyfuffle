import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { AiService, stripThinking } from '../hub/ai.js';
import { fakeModel, deadUrl } from './fake-model.js';
import { makeRoom, sink, flush } from './helpers.js';

const tmpDir = () => fs.mkdtempSync(path.join(os.tmpdir(), 'bsg-ai-'));
const KEY = 'sk-very-secret-key-123';

function service(url, o = {}) {
  const logs = [];
  const ai = new AiService({ baseUrl: url, dataDir: null, log: (m) => logs.push(m), probeTimeoutMs: 1000, ...o });
  return { ai, logs };
}

// ---- both kinds of server --------------------------------------------------------

test('llama.cpp: probes /v1/models and chats at /v1/chat/completions', async () => {
  const fm = await fakeModel({ kind: 'llamacpp', models: ['phi-4-mini', 'qwen'], reply: () => '<think>hmm</think> Hello' });
  const { ai } = service(fm.url);
  try {
    await ai.refresh();
    assert.equal(ai.status, 'ok');
    assert.equal(ai.view().kind, 'llama.cpp');
    assert.deepEqual(ai.models, ['phi-4-mini', 'qwen']);
    ai.setModel('qwen');
    const text = await ai.chat([{ role: 'user', content: 'hi' }], { maxTokens: 8, seed: 7 });
    assert.equal(text, 'Hello', 'think block stripped');
    const req = fm.chats()[0];
    assert.equal(req.url, '/v1/chat/completions');
    assert.equal(req.body.model, 'qwen');
    assert.equal(req.body.max_tokens, 8);
    assert.equal(req.body.seed, 7);
    assert.equal(req.auth, null, 'no key, no header');
    assert.deepEqual(req.body.chat_template_kwargs, { enable_thinking: false }, 'llama.cpp skips reasoning');
  } finally {
    ai.close();
    await fm.close();
  }
});

test('Open WebUI: a web page at /v1/models is not taken for a model list; /api works with the key', async () => {
  const fm = await fakeModel({ kind: 'openwebui', models: ['llama3', 'phi4:latest'], key: KEY });
  const dir = tmpDir();
  const { ai } = service(fm.url, { apiKey: KEY, dataDir: dir });
  try {
    await ai.refresh();
    assert.equal(ai.status, 'ok');
    assert.equal(ai.view().kind, 'Open WebUI');
    assert.equal(fm.state.requests[0].url, '/v1/models', 'llama.cpp tried first');
    assert.equal(fm.state.requests[1].url, '/api/models');
    assert.equal(fm.state.requests[1].auth, `Bearer ${KEY}`);
    ai.setModel('llama3');
    await ai.chat([{ role: 'user', content: 'hi' }]);
    assert.equal(fm.chats()[0].url, '/api/chat/completions');
    assert.equal(fm.chats()[0].auth, `Bearer ${KEY}`);
    assert.equal(fm.chats()[0].body.chat_template_kwargs, undefined, 'only llama.cpp gets llama.cpp options');

    // The kind that worked is remembered: next time it is tried first.
    assert.equal(JSON.parse(fs.readFileSync(path.join(dir, 'settings.json'), 'utf8')).ai.apiType, 'openwebui');
    const before = fm.state.requests.length;
    const again = new AiService({ baseUrl: fm.url, apiKey: KEY, dataDir: dir });
    await again.refresh();
    assert.equal(fm.state.requests[before].url, '/api/models');
    again.close();
  } finally {
    ai.close();
    await fm.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('API key: missing or wrong key is explained, and the key never leaves the server', async () => {
  const fm = await fakeModel({ kind: 'openwebui', models: ['phi4'], key: KEY });
  try {
    const none = service(fm.url);
    await none.ai.refresh();
    assert.equal(none.ai.status, 'error');
    assert.match(none.ai.error, /needs an API key.*AI_API_KEY/);
    none.ai.close();

    const wrongKey = 'sk-wrong-key-456';
    const wrong = service(fm.url, { apiKey: wrongKey });
    await wrong.ai.refresh();
    assert.match(wrong.ai.error, /turned down the API key/);
    assert.ok(!JSON.stringify(wrong.ai.view()).includes(wrongKey));
    assert.ok(!wrong.logs.join('\n').includes(wrongKey));
    wrong.ai.close();

    // In the room: the captain's view has the AI settings, without the key.
    const ok = service(fm.url, { apiKey: KEY });
    await ok.ai.refresh();
    const { room } = makeRoom({ ai: ok.ai });
    const cap = room.join('Captain').token;
    const other = room.join('Other').token;
    const capView = room.viewFor(room.teamForToken(cap).id);
    assert.equal(capView.ai.keySet, true);
    assert.ok(capView.ai.models.includes('phi4'));
    for (const v of [capView, room.viewFor(room.teamForToken(other).id), room.viewFor('tv')]) {
      assert.ok(!JSON.stringify(v).includes(KEY), 'key never in a client payload');
    }
    assert.equal(room.viewFor(room.teamForToken(other).id).ai, undefined, 'only the captain sees AI settings');
    assert.equal(room.viewFor('tv').ai, undefined);
    assert.ok(!ok.logs.join('\n').includes(KEY), 'key never logged');
    room.destroy();
    ok.ai.close();
  } finally {
    await fm.close();
  }
});

test('server down, slow, and bad JSON each give a plain-English error', async () => {
  const down = service(await deadUrl());
  await down.ai.refresh();
  assert.equal(down.ai.status, 'error');
  assert.match(down.ai.error, /Can't reach the model server at http:\/\/127\.0\.0\.1:\d+\. Is it running\?/);
  assert.equal(down.ai.available().ok, false);
  down.ai.close();

  const fm = await fakeModel({ models: ['m'] });
  const { ai } = service(fm.url, { testTimeoutMs: 100 });
  try {
    await ai.refresh();
    ai.setModel('m');
    fm.state.delayMs = 400;
    await assert.rejects(ai.chat([{ role: 'user', content: 'x' }], { timeoutMs: 100 }), /took too long/);
    await ai.test();
    assert.equal(ai.testResult.state, 'error');
    assert.match(ai.testResult.error, /took too long/);

    fm.state.delayMs = 0;
    fm.state.badJson = true;
    await assert.rejects(ai.chat([{ role: 'user', content: 'x' }]), /wasn't the JSON we expected/);

    fm.state.badJson = false;
    await ai.test();
    assert.equal(ai.testResult.state, 'ok');
    assert.ok(Number.isFinite(ai.testResult.ms));
  } finally {
    ai.close();
    await fm.close();
  }

  // Something that answers, but not with a model list.
  const page = await fakeModel({ kind: 'web page only' }); // every path answers with a web page
  const p = service(page.url);
  try {
    await p.ai.refresh();
    assert.match(p.ai.error, /not with a model list/);
  } finally {
    p.ai.close();
    await page.close();
  }
});

test('requests run one at a time, and a cancelled one is dropped from the queue', async () => {
  let running = 0;
  let most = 0;
  const fm = await fakeModel({
    models: ['m'],
    reply: async () => { running++; most = Math.max(most, running); await new Promise((r) => setTimeout(r, 30)); running--; return 'x'; },
  });
  const { ai } = service(fm.url);
  try {
    await ai.refresh();
    ai.setModel('m');
    const ctrl = new AbortController();
    const a = ai.chat([{ role: 'user', content: '1' }]);
    const b = ai.chat([{ role: 'user', content: '2' }], { signal: ctrl.signal });
    const c = ai.chat([{ role: 'user', content: '3' }]);
    ctrl.abort();
    await assert.rejects(b, /Cancelled/);
    await Promise.all([a, c]);
    assert.equal(most, 1, 'never two at once');
    assert.equal(fm.chats().length, 2, 'the cancelled one never went');
  } finally {
    ai.close();
    await fm.close();
  }
});

test('stripThinking removes reasoning, closed or not', () => {
  assert.equal(stripThinking('<think>a\nb</think>\nTurkey'), 'Turkey');
  assert.equal(stripThinking('<think>still going'), '');
  assert.equal(stripThinking('  Sprouts  '), 'Sprouts');
});

// ---- Phi4 ---------------------------------------------------------------------------

async function phi4Case(models, o = {}) {
  const fm = await fakeModel({ models });
  const { ai } = service(fm.url, o);
  await ai.refresh();
  return { fm, ai, done: async () => { ai.close(); await fm.close(); } };
}

test('Phi4 switch: one match is used', async () => {
  const c = await phi4Case(['gemma', 'microsoft_Phi-4-mini-instruct-Q4_K_M', 'qwen']);
  c.ai.setAlwaysPhi4(true);
  assert.equal(c.ai.inUse().model, 'microsoft_Phi-4-mini-instruct-Q4_K_M');
  await c.done();
});

test('Phi4 switch: several matches ask the captain, and the answer is kept', async () => {
  const dir = tmpDir();
  const c = await phi4Case(['phi4:latest', 'phi-4-mini', 'phi_4_reasoning', 'gemma'], { dataDir: dir });
  c.ai.setAlwaysPhi4(true);
  const v = c.ai.view();
  assert.equal(v.phi4.needsChoice, true);
  assert.deepEqual(v.phi4.matches, ['phi4:latest', 'phi-4-mini', 'phi_4_reasoning']);
  assert.equal(v.inUse, null, 'nothing used until the captain picks');
  assert.match(v.reason, /several Phi-4 models/);
  assert.ok(c.ai.setPhi4Choice('gemma').error, 'only a Phi-4 model can be picked');
  assert.equal(c.ai.setPhi4Choice('phi-4-mini'), true);
  assert.equal(c.ai.inUse().model, 'phi-4-mini');
  const again = new AiService({ baseUrl: c.fm.url, dataDir: dir });
  await again.refresh();
  assert.equal(again.inUse().model, 'phi-4-mini', 'kept across a restart');
  again.close();
  await c.done();
  fs.rmSync(dir, { recursive: true, force: true });
});

test('Phi4 switch: no match says so and never uses another model', async () => {
  const c = await phi4Case(['gemma4', 'qwen4']);
  c.ai.setModel('gemma4');
  c.ai.setAlwaysPhi4(true);
  const v = c.ai.view();
  assert.equal(v.inUse, null);
  assert.match(v.reason, /no Phi-4 model/);
  assert.equal(c.ai.available().ok, false);
  await assert.rejects(c.ai.chat([{ role: 'user', content: 'x' }]), /no Phi-4 model/);
  assert.equal(c.fm.chats().length, 0);
  await c.done();
});

test('Phi4 switch: PHI4_MODEL wins over the pattern, and must exist', async () => {
  const c = await phi4Case(['phi-4-mini', 'my-favourite-small-model']);
  const ai = new AiService({ baseUrl: c.fm.url, phi4Model: 'my-favourite-small-model' });
  await ai.refresh();
  ai.setAlwaysPhi4(true);
  assert.equal(ai.inUse().model, 'my-favourite-small-model');
  ai.close();
  const missing = new AiService({ baseUrl: c.fm.url, phi4Model: 'not-there' });
  await missing.refresh();
  missing.setAlwaysPhi4(true);
  assert.equal(missing.inUse().model, null);
  assert.match(missing.inUse().reason, /PHI4_MODEL is "not-there"/);
  missing.close();
  await c.done();
});

test('the drop-down choice survives switching Phi4 on and off, and a restart', async () => {
  const dir = tmpDir();
  const c = await phi4Case(['phi-4-mini', 'gemma4', 'qwen4'], { dataDir: dir });
  c.ai.setModel('qwen4');
  c.ai.setAlwaysPhi4(true);
  assert.equal(c.ai.inUse().model, 'phi-4-mini');
  assert.equal(c.ai.view().model, 'qwen4', 'drop-down keeps its choice while overridden');
  c.ai.setAlwaysPhi4(false);
  assert.equal(c.ai.inUse().model, 'qwen4', 'choice returns');
  c.ai.setAlwaysPhi4(true);
  const file = path.join(dir, 'settings.json');
  const saved = JSON.parse(fs.readFileSync(file, 'utf8'));
  assert.equal(saved.ai.model, 'qwen4');
  assert.equal(saved.ai.alwaysPhi4, true);
  assert.deepEqual(fs.readdirSync(dir).filter((f) => f.endsWith('.tmp')), [], 'atomic write leaves no temp file');

  const restarted = new AiService({ baseUrl: c.fm.url, dataDir: dir });
  await restarted.refresh();
  assert.equal(restarted.inUse().model, 'phi-4-mini');
  restarted.setAlwaysPhi4(false);
  assert.equal(restarted.inUse().model, 'qwen4');
  restarted.close();

  // A saved model that has gone: warned, kept, not replaced.
  c.fm.state.models = ['phi-4-mini', 'gemma4'];
  const gone = new AiService({ baseUrl: c.fm.url, dataDir: dir });
  await gone.refresh();
  gone.setAlwaysPhi4(false);
  assert.match(gone.view().warning, /"qwen4" isn't on the model server any more/);
  assert.equal(gone.inUse().model, null);
  assert.equal(gone.view().model, 'qwen4');
  gone.close();
  await c.done();
  fs.rmSync(dir, { recursive: true, force: true });
});

test('AI settings actions are captain-only and lobby-only, and update the captain live', async () => {
  const fm = await fakeModel({ models: ['phi-4-mini', 'gemma4'] });
  const { ai } = service(fm.url);
  await ai.refresh();
  const { room } = makeRoom({ ai, minTeams: 1 });
  try {
    const cap = room.join('Captain').token;
    const other = room.join('Other').token;
    const s = sink();
    room.connect(cap, s);
    assert.ok(room.action(other, 'aiModel', { model: 'gemma4' }).error, 'captain only');
    assert.ok(room.action(cap, 'aiModel', { model: 'nope' }).error, 'unknown model refused');
    assert.equal(room.action(cap, 'aiModel', { model: 'gemma4' }), true);
    await flush();
    assert.equal(s.last().ai.inUse, 'gemma4');
    assert.equal(room.action(cap, 'aiTest'), true);
    for (let i = 0; i < 50 && s.last().ai.test?.state !== 'ok'; i++) await new Promise((r) => setTimeout(r, 10));
    assert.equal(s.last().ai.test.state, 'ok');
    room.action(cap, 'start');
    assert.ok(room.action(cap, 'aiAlwaysPhi4', { on: true }).error, 'not mid-game');
  } finally {
    room.destroy();
    ai.close();
    await fm.close();
  }
});
