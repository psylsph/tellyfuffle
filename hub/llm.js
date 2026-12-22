// Optional helper for `npm run phi4`: finds the Phi-4 Mini model and starts llama-server with it
// on the CPU, so AI teams have a model server. The game itself only talks to AI_BASE_URL.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, execFileSync } from 'node:child_process';

export const DEFAULT_MODEL_FILE = 'microsoft_Phi-4-mini-instruct-Q4_K_M.gguf';
export const MODEL_URL =
  'https://huggingface.co/bartowski/microsoft_Phi-4-mini-instruct-GGUF/resolve/main/' + DEFAULT_MODEL_FILE;

/** Where to look for the model, in order. */
export function modelCandidates(root) {
  const home = os.homedir();
  return [
    process.env.LLM_MODEL,
    path.join(root, 'models', DEFAULT_MODEL_FILE),
    path.join(home, 'models', DEFAULT_MODEL_FILE),
  ].filter(Boolean);
}

export function findModel(root) {
  return modelCandidates(root).find((p) => fs.existsSync(p)) ?? null;
}

/** Find a llama-server binary: $LLAMA_SERVER, then PATH, then common install places. */
export function findLlamaServer() {
  if (process.env.LLAMA_SERVER) return fs.existsSync(process.env.LLAMA_SERVER) ? process.env.LLAMA_SERVER : null;
  try {
    const p = execFileSync(process.platform === 'win32' ? 'where' : 'which', ['llama-server'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] })
      .split(/\r?\n/)[0].trim();
    if (p) return p;
  } catch { /* not on PATH */ }
  const home = os.homedir();
  const found = [];
  for (const dir of ['/opt', '/usr/local/opt']) {
    try {
      for (const d of fs.readdirSync(dir)) if (/^llama/.test(d)) found.push(path.join(dir, d, 'llama-server'));
    } catch { /* no such dir */ }
  }
  found.sort().reverse(); // newest build number first
  found.push(
    path.join(home, 'llama.cpp', 'build', 'bin', 'llama-server'),
    path.join(home, 'repos', 'llama.cpp', 'build', 'bin', 'llama-server'),
    '/usr/local/bin/llama-server',
  );
  return found.find((p) => fs.existsSync(p)) ?? null;
}

async function healthy(base, ms = 800) {
  try {
    const r = await fetch(base + '/health', { signal: AbortSignal.timeout(ms) });
    return r.ok;
  } catch {
    return false;
  }
}

/**
 * Get a running model server: starts llama-server on the CPU
 * with the Phi-4 Mini model (or reuses one already on the port).
 * Resolves to { url, stop(), started } or null if no model is available.
 */
export async function startLlm({ root, log = console.log, port = Number(process.env.LLM_PORT ?? 8089) } = {}) {
  const url = `http://127.0.0.1:${port}`;
  if (await healthy(url)) {
    log(`  A model server is already running at ${url}.`);
    return { url, stop() {}, started: false };
  }
  const model = findModel(root);
  if (!model) {
    log('  No model found.');
    log('            Run "npm run get-model" to download Phi-4 Mini (2.5 GB), or set LLM_MODEL.');
    return null;
  }
  const bin = findLlamaServer();
  if (!bin) {
    log('  llama-server not found.');
    log('            Install llama.cpp, or set LLAMA_SERVER to its llama-server binary.');
    return null;
  }
  const threads = Number(process.env.LLM_THREADS) || Math.max(1, Math.min(8, Math.floor(os.availableParallelism() / 2)));
  const args = [
    '-m', model, '--host', '127.0.0.1', '--port', String(port),
    '--device', 'none', '-ngl', '0', // CPU only
    '-t', String(threads), '-c', '2048', '--parallel', '2',
  ];
  log(`  Starting ${path.basename(model)} on the CPU (${threads} threads)...`);
  const child = spawn(bin, args, { stdio: ['ignore', 'ignore', 'pipe'] });
  let tail = '';
  child.stderr.on('data', (d) => { tail = (tail + d).slice(-2000); });
  let exited = false;
  child.on('exit', () => { exited = true; });
  child.on('error', () => { exited = true; });
  const stop = () => { if (!exited) child.kill('SIGTERM'); };
  process.once('exit', stop);
  for (let i = 0; i < 120 && !exited; i++) {
    if (await healthy(url)) {
      log(`  Model ready at ${url}.`);
      return { url, stop, started: true };
    }
    await new Promise((r) => setTimeout(r, 500));
  }
  stop();
  log('  The model server did not start.');
  if (tail) log(tail.split('\n').slice(-6).map((l) => '            ' + l).join('\n'));
  return null;
}
