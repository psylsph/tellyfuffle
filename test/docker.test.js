import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { startServer, env } from '../server.js';

test('GET /api/health answers ok', async () => {
  const app = await startServer({ ai: null, port: 0, dataDir: null, quiet: true });
  try {
    const r = await fetch(`http://127.0.0.1:${app.port}/api/health`);
    assert.equal(r.status, 200);
    assert.deepEqual(await r.json(), { ok: true });
  } finally {
    await app.close();
  }
});

test('an empty environment variable counts as unset', () => {
  process.env.BSG_TEST_EMPTY = '';
  process.env.BSG_TEST_SPACE = '  ';
  process.env.BSG_TEST_SET = ' 10.0.0.5 ';
  assert.equal(env('BSG_TEST_EMPTY'), undefined);
  assert.equal(env('BSG_TEST_SPACE'), undefined);
  assert.equal(env('BSG_TEST_SET'), '10.0.0.5');
  assert.equal(env('BSG_TEST_NEVER_SET'), undefined);
});

test('DATA_DIR sets where data is kept', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bsg-data-'));
  process.env.DATA_DIR = dir;
  const app = await startServer({ ai: null, port: 0, quiet: true });
  try {
    assert.equal(app.room.dataDir, dir);
  } finally {
    delete process.env.DATA_DIR;
    await app.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('the Docker files are in place and sane', () => {
  const root = path.resolve(import.meta.dirname, '..');
  const df = fs.readFileSync(path.join(root, 'Dockerfile'), 'utf8');
  assert.match(df, /^FROM node:22-alpine/m);
  assert.match(df, /npm ci --omit=dev/);
  assert.match(df, /^USER node/m);
  assert.match(df, /^HEALTHCHECK /m);
  const compose = fs.readFileSync(path.join(root, 'compose.yaml'), 'utf8');
  assert.match(compose, /network_mode: host/);
  assert.match(compose, /restart: unless-stopped/);
  assert.match(compose, /:\/data/);
  const ignore = fs.readFileSync(path.join(root, '.dockerignore'), 'utf8').split('\n');
  for (const p of ['node_modules', 'data', '.git']) assert.ok(ignore.includes(p), p);
});
