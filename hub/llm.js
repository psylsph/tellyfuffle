// The built-in model for AI teams: Gemma 4 E2B, run on this computer's CPU by ik_llama.cpp.
// `npm run get-model` fetches both into the model folder. Nothing starts until an AI team needs
// it, because it uses about 3 GB of memory, and it is unloaded after 10 quiet minutes. hub/ai.js
// decides when it is used.

import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { spawn, execFileSync } from 'node:child_process';

/** The model file: pinned to one revision, and checked after downloading. */
export const MODEL = {
  name: 'Gemma 4 E2B',
  file: 'gemma-4-E2B-it-qat-UD-Q4_K_XL.gguf',
  url: 'https://huggingface.co/unsloth/gemma-4-E2B-it-qat-GGUF/resolve/66a399f68ddd113b06dff02fca9523e55465d11d/gemma-4-E2B-it-qat-UD-Q4_K_XL.gguf',
  size: 2_620_370_976,
  sha256: 'e531007218dfab990486a5de7676a6932d6ea8dea233d1f698d7c21cf8a16889',
};

/**
 * Our own builds of ik_llama.cpp's llama-server, made by .github/workflows/engine.yml: it has no
 * ready-made downloads. After publishing a new engine, copy its checksums here. A null checksum
 * means that build isn't published yet, and get-model won't download it.
 */
export const ENGINE = {
  tag: 'engine-5f857f3',
  url: 'https://github.com/psylsph/tellyfuffle/releases/download/',
  builds: {
    'linux-x64': { asset: 'llama-server-linux-x64', sha256: '1e5dcb693f923db1f1065fcc3cd4915633c550f16ac7284f8ede53074489d5ec' },
    'win32-x64': { asset: 'llama-server-win32-x64.exe', sha256: '2aa36088764bf19cbf80894d3aab81f89ea50afca38fe47e57f566b0989c24ec' },
  },
};

const EXE = process.platform === 'win32' ? '.exe' : '';
export const ENGINE_FILE = `llama-server${EXE}`;

/** Where get-model puts things: MODEL_DIR, or models/ in this folder. */
export function modelDir(root) {
  return process.env.MODEL_DIR?.trim() || path.join(root, 'models');
}

const isFile = (p) => { try { return fs.statSync(p).isFile(); } catch { return false; } };

/** The model file: LLM_MODEL if set (and nothing else then), else the one get-model fetched. */
export function findModel(root) {
  const own = process.env.LLM_MODEL?.trim();
  const file = own || path.join(modelDir(root), MODEL.file);
  return isFile(file) ? file : null;
}

let onPath; // looked up once: this is asked on every screen update
function engineOnPath() {
  if (onPath !== undefined) return onPath;
  try {
    onPath = execFileSync(process.platform === 'win32' ? 'where' : 'which', ['llama-server'],
      { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).split(/\r?\n/)[0].trim() || null;
  } catch {
    onPath = null;
  }
  return onPath;
}

/** A llama-server program: LLAMA_SERVER if set, ours, a local ik_llama.cpp build, then the PATH. */
export function findEngine(root) {
  const own = process.env.LLAMA_SERVER?.trim();
  if (own) return isFile(own) ? own : null;
  const home = os.homedir();
  const known = [
    path.join(modelDir(root), ENGINE_FILE),
    path.join(home, 'ik_llama.cpp', 'build', 'bin', ENGINE_FILE),
    path.join(home, 'repos', 'ik_llama.cpp', 'build', 'bin', ENGINE_FILE),
  ].find(isFile);
  return known ?? engineOnPath();
}

/**
 * All but one thread of a small computer; half of a bigger one, where the rest are hyper-threads.
 * Never all of them: the threads wait for each other, so one busy core (the TV page, say) makes
 * every answer take many times longer. Measured on 4 cores: 0.5 s with 3 threads, minutes with 4.
 */
export function threadCount(available = os.availableParallelism()) {
  return available <= 4 ? Math.max(1, available - 1) : Math.min(8, Math.max(3, Math.floor(available / 2)));
}

/** A port nothing is using. A fixed one can stay blocked for a minute after a restart. */
function freePort() {
  return new Promise((resolve, reject) => {
    const s = net.createServer();
    s.once('error', reject);
    s.listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => resolve(port)); });
  });
}

async function healthy(url) {
  try {
    return (await fetch(`${url}/health`, { signal: AbortSignal.timeout(1000) })).ok;
  } catch {
    return false;
  }
}

const MAX_FAILURES = 2;
const IDLE_MS = 10 * 60_000;

export class BuiltinModel {
  /**
   * @param {object} o
   * @param {string} o.root the app's folder
   * @param {(msg: string) => void} [o.log]
   * @param {() => string|null} [o.model] finds the model file
   * @param {() => string|null} [o.engine] finds the llama-server program
   * @param {string[]} [o.engineArgs] put before our own arguments (tests)
   * @param {number} [o.startTimeoutMs]
   * @param {number} [o.idleMs] how long after the last request to unload it
   */
  constructor(o = {}) {
    this.name = process.env.LLM_MODEL?.trim() ? path.basename(process.env.LLM_MODEL.trim(), '.gguf') : MODEL.name;
    this.log = o.log ?? (() => {});
    this.findModel = o.model ?? (() => findModel(o.root));
    this.findEngine = o.engine ?? (() => findEngine(o.root));
    this.engineArgs = o.engineArgs ?? [];
    this.startTimeoutMs = o.startTimeoutMs ?? 90_000;
    this.idleMs = o.idleMs ?? IDLE_MS;
    this.idleTimer = null;
    this.state = 'off'; // off | starting | ready | error
    this.error = null;
    this.url = null;
    this.child = null;
    this.starting = null;
    this.failures = 0;
    this.stopped = false;
    this.onChange = () => {};
    this.kill = () => { this.child?.kill(); };
  }

  /** Are the model and the program both here? Looked up each time, so get-model can run late. */
  installed() {
    return !!this.findModel() && !!this.findEngine();
  }

  setState(state, error = null) {
    this.state = state;
    this.error = error;
    this.onChange();
  }

  /** Try again after repeated failures (the captain tapped Refresh or Test). */
  retry() { this.failures = 0; }

  /** It was just used: put off unloading it. Called before and after every request. */
  touch() {
    clearTimeout(this.idleTimer);
    if (this.state !== 'ready') return;
    this.idleTimer = setTimeout(() => this.unload(), this.idleMs);
    this.idleTimer.unref();
  }

  /** Free its memory. The next request starts it again. */
  unload() {
    const { child } = this;
    if (this.state !== 'ready' || !child) return;
    this.child = null;
    this.url = null;
    child.kill('SIGKILL'); // it has nothing to save
    this.log('  AI: the built-in model was quiet for a while, so it has been unloaded.');
    this.setState('off');
  }

  /** Start it if it isn't running. Resolves to its address; rejects with a plain-English error. */
  start() {
    if (this.stopped) return Promise.reject(new Error('The game is shutting down.'));
    if (this.state === 'ready') {
      this.touch();
      return Promise.resolve(this.url);
    }
    if (this.starting) return this.starting;
    if (this.failures >= MAX_FAILURES) return Promise.reject(new Error(this.error));
    this.starting = this.launch().catch((e) => {
      this.failures += 1;
      this.log(`  AI: ${e.message}`);
      this.setState('error', e.message);
      throw e;
    }).finally(() => { this.starting = null; });
    return this.starting;
  }

  async launch() {
    const model = this.findModel();
    const engine = this.findEngine();
    if (!model || !engine) throw new Error("The built-in model isn't installed: run \"npm run get-model\".");
    this.setState('starting');
    const threads = Number(process.env.LLM_THREADS) || threadCount();
    this.log(`  AI: starting the built-in model, ${this.name} (${threads} threads)...`);
    const port = await freePort();
    if (this.stopped) throw new Error('The game is shutting down.');
    const url = `http://127.0.0.1:${port}`;
    const child = spawn(engine, [...this.engineArgs,
      '-m', model, '--host', '127.0.0.1', '--port', String(port),
      '-t', String(threads), '-c', '4096', '-np', '1', '--jinja', '--log-disable', // or it leaves a llama.log behind
    ], { stdio: ['ignore', 'ignore', 'pipe'], windowsHide: true });
    this.child = child;
    process.once('exit', this.kill);
    let tail = '';
    let ended = null;
    child.stderr.on('data', (d) => { tail = (tail + d).slice(-2000); });
    const end = (why) => {
      if (ended) return;
      ended = why;
      process.off('exit', this.kill);
      if (this.child !== child) return;
      this.child = null;
      this.url = null;
      // It died while in use: the next request starts it again.
      if (this.state === 'ready' && !this.stopped) {
        this.log('  AI: the built-in model stopped unexpectedly.');
        this.setState('off');
      }
    };
    child.once('error', (e) => end(e.message));
    child.once('exit', (code, signal) => end(signal ?? `code ${code}`));

    const giveUp = Date.now() + this.startTimeoutMs;
    while (!ended && Date.now() < giveUp) {
      if (await healthy(url)) {
        if (ended) break;
        this.url = url;
        this.failures = 0;
        this.log('  AI: the built-in model is ready.');
        this.setState('ready');
        this.touch();
        return url;
      }
      await new Promise((r) => setTimeout(r, 200));
    }
    if (this.stopped) throw new Error('The game is shutting down.');
    if (!ended) {
      child.kill('SIGKILL');
      throw new Error('The built-in model took too long to start.');
    }
    if (tail) this.log(tail.trim().split('\n').slice(-4).map((l) => `      ${l}`).join('\n'));
    // SIGILL, or its Windows code: the processor lacks an instruction the engine was built with.
    if (ended === 'SIGILL' || ended === 'code 3221225501') {
      throw new Error("This computer's processor is too old for the built-in model (it needs AVX2).");
    }
    throw new Error(`The built-in model couldn't start (${ended}).`);
  }

  stop() {
    this.stopped = true;
    clearTimeout(this.idleTimer);
    this.kill();
  }
}
