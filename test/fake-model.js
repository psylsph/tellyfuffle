// A fake model server for tests: never a real model. It can act as llama.cpp (/v1/...) or
// Open WebUI (/api/..., serves a web page for anything else, like the real one), and can be
// made slow, broken or key-protected. Every request is recorded.

import http from 'node:http';

/**
 * @param {object} [o]
 * @param {'llamacpp'|'openwebui'} [o.kind]
 * @param {string[]} [o.models]
 * @param {string} [o.key] require this bearer key
 * @param {number} [o.delayMs] delay before each chat reply
 * @param {boolean} [o.badJson] chat replies that aren't JSON
 * @param {(body: object, req: object) => string|Promise<string>} [o.reply] chat reply text
 */
export async function fakeModel(o = {}) {
  const state = {
    kind: o.kind ?? 'llamacpp',
    models: o.models ?? ['phi-4-mini'],
    key: o.key ?? null,
    delayMs: o.delayMs ?? 0,
    badJson: !!o.badJson,
    reply: o.reply ?? (() => 'OK'),
    requests: [],
  };
  const prefix = () => ({ llamacpp: '/v1', openwebui: '/api' })[state.kind] ?? '/nothing-here';
  const server = http.createServer((req, res) => {
    let raw = '';
    req.on('data', (c) => { raw += c; });
    req.on('end', async () => {
      let body = null;
      try { body = raw ? JSON.parse(raw) : null; } catch { /* leave null */ }
      const entry = { method: req.method, url: req.url, auth: req.headers.authorization ?? null, body };
      state.requests.push(entry);
      const json = (status, obj) => {
        res.writeHead(status, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify(obj));
      };
      const page = () => { // Open WebUI serves its app for unknown paths, with status 200.
        res.writeHead(200, { 'Content-Type': 'text/html' });
        res.end('<!doctype html><title>Open WebUI</title>');
      };
      const known = req.url === `${prefix()}/models` || req.url === `${prefix()}/chat/completions`;
      if (!known) return state.kind !== 'llamacpp' ? page() : json(404, { error: { message: 'Not found' } });
      if (state.key && req.headers.authorization !== `Bearer ${state.key}`) return json(401, { detail: 'Not authenticated' });
      if (req.url.endsWith('/models')) {
        return json(200, { data: state.models.map((id) => ({ id, object: 'model' })) });
      }
      if (req.method !== 'POST') return json(405, {});
      if (state.delayMs) await new Promise((r) => setTimeout(r, state.delayMs));
      if (res.destroyed || req.socket.destroyed) return;
      if (state.badJson) {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        return res.end('{"choices": [ not json');
      }
      if (body?.model && !state.models.includes(body.model)) return json(404, { error: { message: 'model not found' } });
      const text = await state.reply(body, entry);
      json(200, { choices: [{ index: 0, message: { role: 'assistant', content: text } }] });
    });
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const url = `http://127.0.0.1:${server.address().port}`;
  return {
    url,
    state,
    chats: () => state.requests.filter((r) => r.url.endsWith('/chat/completions')),
    close: () => new Promise((r) => { server.closeAllConnections?.(); server.close(() => r()); }),
  };
}

/** A URL with nothing listening on it. */
export async function deadUrl() {
  const s = http.createServer();
  await new Promise((r) => s.listen(0, '127.0.0.1', r));
  const url = `http://127.0.0.1:${s.address().port}`;
  await new Promise((r) => s.close(r));
  return url;
}
