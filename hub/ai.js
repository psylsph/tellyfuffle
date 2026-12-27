// The AI model connection. Every model call goes from this server, never from a browser.
// Supports llama.cpp (and llama-swap) and Open WebUI, remembers which one works, resolves which
// model to use, keeps the captain's choice in DATA_DIR/settings.json, and runs requests one at a
// time. The API key is only ever sent to the model server: never to a client, never to a log.
//
// If that server can't be used, for whatever reason, the built-in model (hub/llm.js) takes over
// when it is installed, and the captain's screen says so and why.

import fs from 'node:fs';
import path from 'node:path';

export const KINDS = {
  llamacpp: { label: 'llama.cpp', models: '/v1/models', chat: '/v1/chat/completions' },
  openwebui: { label: 'Open WebUI', models: '/api/models', chat: '/api/chat/completions' },
};

/** Stands for the built-in model wherever a model ID is expected. */
export const BUILTIN_ID = 'tellyfuffle:built-in';

export const PHI4_PATTERN = /phi[-_ ]?4/i;

/** An error with a message fit to show the captain. */
export class AiError extends Error {
  constructor(message, { auth = false, aborted = false } = {}) {
    super(message);
    this.auth = auth;
    this.aborted = aborted;
  }
}

const abortError = () => new AiError('Cancelled.', { aborted: true });

/** Strip reasoning blocks and stray whitespace from a model reply. */
export function stripThinking(text) {
  let s = String(text ?? '');
  s = s.replace(/<think>[\s\S]*?<\/think>/gi, '').replace(/<thinking>[\s\S]*?<\/thinking>/gi, '');
  // An unclosed block means the model ran out of tokens while thinking: nothing usable.
  s = s.replace(/<think(?:ing)?>[\s\S]*$/i, '');
  return s.trim();
}

export function normaliseBaseUrl(url) {
  return String(url ?? '').trim().replace(/\/+$/, '').replace(/\/(v1|api)$/, '');
}

// ---- settings.json -------------------------------------------------------------

export function readSettings(dataDir) {
  if (!dataDir) return {};
  try {
    const j = JSON.parse(fs.readFileSync(path.join(dataDir, 'settings.json'), 'utf8'));
    return j && typeof j === 'object' && !Array.isArray(j) ? j : {};
  } catch {
    return {};
  }
}

/** Write settings.json atomically: a temp file, then rename over the old one. */
export function writeSettings(dataDir, settings) {
  if (!dataDir) return;
  fs.mkdirSync(dataDir, { recursive: true });
  const file = path.join(dataDir, 'settings.json');
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(settings, null, 2) + '\n');
  fs.renameSync(tmp, file);
}

// ---- the service -----------------------------------------------------------------

export class AiService {
  /**
   * @param {object} o
   * @param {string} [o.baseUrl] AI_BASE_URL
   * @param {string} [o.apiKey] AI_API_KEY
   * @param {string} [o.phi4Model] PHI4_MODEL
   * @param {string|null} [o.dataDir] where settings.json lives (null: kept in memory)
   * @param {(msg: string) => void} [o.log]
   * @param {import('./llm.js').BuiltinModel|null} [o.builtin] the built-in model
   * @param {number} [o.probeTimeoutMs]
   * @param {number} [o.testTimeoutMs]
   */
  constructor(o = {}) {
    this.baseUrl = normaliseBaseUrl(o.baseUrl || 'http://localhost:8080');
    this.apiKey = o.apiKey || null;
    this.phi4Env = o.phi4Model || null;
    this.dataDir = o.dataDir ?? null;
    this.log = o.log ?? (() => {});
    this.probeTimeoutMs = o.probeTimeoutMs ?? 5000;
    this.testTimeoutMs = o.testTimeoutMs ?? 60_000;
    this.listeners = new Set();
    this.builtin = o.builtin ?? null;
    if (this.builtin) this.builtin.onChange = () => this.changed();
    this.ownFailure = null; // why the model server was given up on, until the next refresh

    const saved = readSettings(this.dataDir).ai ?? {};
    this.settings = {
      model: typeof saved.model === 'string' ? saved.model : null,
      alwaysPhi4: saved.alwaysPhi4 === true,
      phi4Choice: typeof saved.phi4Choice === 'string' ? saved.phi4Choice : null,
      apiType: KINDS[saved.apiType] ? saved.apiType : null,
    };
    this.kind = null; // the kind that answered the last probe
    this.status = 'unknown'; // unknown | checking | ok | error
    this.error = null;
    this.models = [];
    this.testResult = null; // { state: running|ok|error, ms, reply, error, model }
    this.refreshing = null;

    this.waiting = [];
    this.busy = false;
    this.closed = false;
    this.controllers = new Set();
  }

  onChange(fn) { this.listeners.add(fn); return () => this.listeners.delete(fn); }
  changed() { for (const fn of this.listeners) fn(); }

  save() {
    try {
      const all = readSettings(this.dataDir);
      all.ai = { ...this.settings };
      writeSettings(this.dataDir, all);
    } catch (e) {
      this.log(`  AI: could not save settings (${e.message}).`);
    }
  }

  headers(json = false) {
    const h = { Accept: 'application/json' };
    if (json) h['Content-Type'] = 'application/json';
    if (this.apiKey) h.Authorization = `Bearer ${this.apiKey}`;
    return h;
  }

  /** Turn anything that went wrong into one plain-English sentence, without the key. */
  explain(e, { status, model } = {}) {
    if (e instanceof AiError) return e;
    const code = e?.cause?.code ?? e?.code;
    let msg;
    if (e?.name === 'TimeoutError') msg = `The model server at ${this.baseUrl} took too long to answer.`;
    else if (e?.name === 'AbortError') return abortError();
    else if (['ECONNREFUSED', 'ENOTFOUND', 'EAI_AGAIN', 'ECONNRESET', 'EHOSTUNREACH', 'ENETUNREACH'].includes(code)
      || /fetch failed/i.test(e?.message ?? '')) {
      msg = `Can't reach the model server at ${this.baseUrl}. Is it running?`;
    } else if (status === 401 || status === 403) {
      return new AiError(this.apiKey
        ? 'The model server turned down the API key (AI_API_KEY).'
        : 'The model server needs an API key: set AI_API_KEY and restart.', { auth: true });
    } else if (status === 404 && model) msg = `The model server doesn't have the model "${model}".`;
    else if (status) msg = `The model server had a problem (error ${status}).`;
    else msg = `Something went wrong talking to the model server (${e?.message ?? e}).`;
    return new AiError(this.redact(msg));
  }

  redact(text) {
    return this.apiKey ? String(text).split(this.apiKey).join('***') : String(text);
  }

  /** GET a model list from one kind of server. Resolves to an array of model IDs. */
  async listModels(kind) {
    let r;
    try {
      r = await fetch(this.baseUrl + KINDS[kind].models, {
        headers: this.headers(), signal: AbortSignal.timeout(this.probeTimeoutMs),
      });
    } catch (e) {
      throw this.explain(e);
    }
    if (!r.ok) {
      await r.body?.cancel().catch(() => {});
      throw this.explain(new Error('status'), { status: r.status });
    }
    let j;
    try {
      j = JSON.parse(await r.text());
    } catch {
      throw new AiError(`Something answered at ${this.baseUrl}, but not with a model list.`);
    }
    if (!j || !Array.isArray(j.data) || !j.data.every((m) => m && typeof m.id === 'string')) {
      throw new AiError(`Something answered at ${this.baseUrl}, but not with a model list.`);
    }
    return j.data.map((m) => m.id);
  }

  /** Probe both kinds of server (the remembered one first) and load the model list. */
  refresh() {
    if (this.refreshing) return this.refreshing;
    this.ownFailure = null;
    this.builtin?.retry();
    this.status = 'checking';
    this.changed();
    this.refreshing = (async () => {
      const first = this.settings.apiType ?? 'llamacpp';
      const order = [first, ...Object.keys(KINDS).filter((k) => k !== first)];
      let failure = null;
      for (const kind of order) {
        try {
          const ids = await this.listModels(kind);
          this.kind = kind;
          this.models = [...new Set(ids)];
          this.status = 'ok';
          this.error = null;
          if (this.settings.apiType !== kind) { this.settings.apiType = kind; this.save(); }
          this.log(`  AI: ${KINDS[kind].label} at ${this.baseUrl}, ${this.models.length} model${this.models.length === 1 ? '' : 's'}.`);
          return;
        } catch (e) {
          // An auth refusal says more than "not that kind of server", so it wins.
          if (!failure || (e.auth && !failure.auth)) failure = e;
        }
      }
      this.kind = null;
      this.models = [];
      this.status = 'error';
      this.error = failure?.message ?? 'No model server found.';
      this.log(`  AI: ${this.error}`);
    })().finally(() => {
      this.refreshing = null;
      this.changed();
    });
    return this.refreshing;
  }

  // ---- which model ------------------------------------------------------------

  /** Resolve "Phi4": PHI4_MODEL if set, else the one model matching /phi[-_ ]?4/i. */
  phi4() {
    if (this.phi4Env) {
      const known = this.status !== 'ok' || this.models.includes(this.phi4Env);
      return {
        fromEnv: this.phi4Env, matches: [this.phi4Env], needsChoice: false,
        model: known ? this.phi4Env : null,
        error: known ? null : `PHI4_MODEL is "${this.phi4Env}", but the model server doesn't have it.`,
      };
    }
    const matches = this.models.filter((id) => PHI4_PATTERN.test(id));
    if (this.status !== 'ok') return { fromEnv: null, matches, needsChoice: false, model: null, error: null };
    if (!matches.length) {
      return { fromEnv: null, matches, needsChoice: false, model: null, error: 'There is no Phi-4 model on the model server.' };
    }
    if (matches.length === 1) return { fromEnv: null, matches, needsChoice: false, model: matches[0], error: null };
    if (matches.includes(this.settings.phi4Choice)) {
      return { fromEnv: null, matches, needsChoice: false, model: this.settings.phi4Choice, error: null };
    }
    return { fromEnv: null, matches, needsChoice: true, model: null, error: 'There are several Phi-4 models: pick one.' };
  }

  /** The model server's model to use, or null with the reason. Never swaps one for another. */
  ownModel() {
    if (this.status === 'error') return { model: null, reason: this.error };
    if (this.status !== 'ok') return { model: null, reason: 'Checking the model server…' };
    if (this.ownFailure) return { model: null, reason: this.ownFailure };
    if (this.settings.alwaysPhi4) {
      const p = this.phi4();
      return p.model ? { model: p.model, reason: null } : { model: null, reason: p.error };
    }
    const m = this.settings.model;
    if (!m) return { model: null, reason: 'No model chosen yet: pick one in AI Settings.' };
    if (!this.models.includes(m)) return { model: null, reason: this.missingWarning() };
    return { model: m, reason: null };
  }

  /**
   * The model actually in use, or null with the reason. The built-in model is used if the
   * captain picked it, or if the model server can't be used: `fallback` then says why.
   */
  inUse() {
    const ready = !!this.builtin?.installed();
    if (this.settings.model === BUILTIN_ID && !this.settings.alwaysPhi4) {
      return ready ? { model: BUILTIN_ID, reason: null }
        : { model: null, reason: "The built-in model isn't installed: run \"npm run get-model\" on this computer." };
    }
    const own = this.ownModel();
    if (own.model || !ready || this.status === 'unknown' || this.status === 'checking') return own;
    return { model: BUILTIN_ID, reason: null, fallback: own.reason };
  }

  missingWarning() {
    const m = this.settings.model;
    if (!m || m === BUILTIN_ID || this.status !== 'ok' || this.models.includes(m)) return null;
    return `The saved model "${m}" isn't on the model server any more. Pick another.`;
  }

  /** Can AI teams play right now? */
  available() {
    const { model, reason, fallback } = this.inUse();
    if (!model) return { ok: false, reason };
    return fallback ? { ok: true, model, note: `They'll use the built-in model, ${this.builtin.name}.` } : { ok: true, model };
  }

  /** What the captain's AI settings screen shows. Never contains the API key. */
  view() {
    const p = this.phi4();
    const use = this.inUse();
    return {
      baseUrl: this.baseUrl,
      keySet: !!this.apiKey,
      kind: this.kind ? KINDS[this.kind].label : null,
      status: this.status,
      error: this.error,
      models: this.models,
      model: this.settings.model,
      alwaysPhi4: this.settings.alwaysPhi4,
      phi4: { fromEnv: p.fromEnv, matches: p.matches, needsChoice: p.needsChoice, model: p.model, error: p.error, choice: this.settings.phi4Choice },
      inUse: use.model === BUILTIN_ID ? `Built-in (${this.builtin.name})` : use.model,
      fallback: use.fallback ?? null,
      builtin: this.builtin && {
        id: BUILTIN_ID, name: this.builtin.name, installed: this.builtin.installed(),
        state: this.builtin.state, error: this.builtin.error,
      },
      reason: use.reason,
      warning: this.missingWarning(),
      test: this.testResult,
    };
  }

  // ---- captain's changes ------------------------------------------------------

  setModel(id) {
    if (id === BUILTIN_ID) {
      if (!this.builtin?.installed()) return { error: "The built-in model isn't installed." };
    } else if (typeof id !== 'string' || !this.models.includes(id)) return { error: "That model isn't on the model server." };
    this.settings.model = id;
    this.ownFailure = null;
    this.testResult = null;
    this.save();
    this.changed();
    return true;
  }

  setAlwaysPhi4(on) {
    this.settings.alwaysPhi4 = !!on;
    this.ownFailure = null;
    this.testResult = null;
    this.save();
    this.changed();
    return true;
  }

  setPhi4Choice(id) {
    if (typeof id !== 'string' || !this.phi4().matches.includes(id)) return { error: "That isn't one of the Phi-4 models." };
    this.settings.phi4Choice = id;
    this.testResult = null;
    this.save();
    this.changed();
    return true;
  }

  /** The Test button: a tiny request to the model in use, timed. */
  async test() {
    if (this.testResult?.state === 'running') return;
    this.builtin?.retry();
    if (this.status !== 'ok' && this.settings.model !== BUILTIN_ID) await this.refresh();
    const { model, reason } = this.inUse();
    if (!model) {
      this.testResult = { state: 'error', error: reason };
      this.changed();
      return;
    }
    this.testResult = { state: 'running', model };
    this.changed();
    const started = Date.now();
    try {
      const reply = await this.chat([{ role: 'user', content: 'Reply with the single word: ready' }],
        { model, maxTokens: 8, temperature: 0, timeoutMs: this.testTimeoutMs });
      this.testResult = { state: 'ok', model, ms: Date.now() - started, reply: [...reply].slice(0, 40).join('') };
    } catch (e) {
      this.testResult = { state: 'error', model, error: e.message };
    }
    this.changed();
  }

  // ---- requests -----------------------------------------------------------------

  /**
   * Run a job when the queue is free: model requests go one at a time. An aborted job is
   * dropped from the queue, or cancelled if it is running.
   */
  enqueue(job, signal) {
    return new Promise((resolve, reject) => {
      if (this.closed) return reject(abortError());
      if (signal?.aborted) return reject(abortError());
      const item = { job, signal, resolve, reject };
      signal?.addEventListener('abort', () => {
        const i = this.waiting.indexOf(item);
        if (i >= 0) { this.waiting.splice(i, 1); reject(abortError()); }
      }, { once: true });
      this.waiting.push(item);
      this.pump();
    });
  }

  async pump() {
    if (this.busy) return;
    const item = this.waiting.shift();
    if (!item) return;
    this.busy = true;
    try {
      item.resolve(await item.job(item.signal));
    } catch (e) {
      item.reject(e);
    } finally {
      this.busy = false;
      this.pump();
    }
  }

  /**
   * One chat request, queued. Resolves to the reply text with reasoning stripped.
   * @param {object[]} messages
   * @param {{model?: string, maxTokens?: number, temperature?: number, seed?: number, signal?: AbortSignal, timeoutMs?: number}} [o]
   */
  chat(messages, o = {}) {
    return this.enqueue((signal) => this.chatNow(messages, { ...o, signal }), o.signal);
  }

  async chatNow(messages, { model, maxTokens = 32, temperature = 0.7, seed, signal, timeoutMs = 30_000 } = {}) {
    if (!this.kind && (model ?? this.inUse().model) !== BUILTIN_ID) await this.refresh();
    model ??= this.inUse().model;
    if (!model) throw new AiError(this.inUse().reason ?? 'No model in use.');
    const builtin = model === BUILTIN_ID;
    if (!builtin && !this.kind) throw new AiError(this.error ?? 'No model server.');
    const kind = builtin ? 'llamacpp' : this.kind;
    let base = this.baseUrl;
    if (builtin) {
      try { base = await this.builtin.start(); } catch (e) { throw new AiError(e.message); }
      if (signal?.aborted || this.closed) throw abortError();
    }
    const body = { model, messages, max_tokens: maxTokens, temperature, stream: false };
    if (Number.isFinite(seed)) body.seed = seed;
    // Reasoning models would spend our small token budget thinking: ask llama.cpp to skip it.
    if (kind === 'llamacpp') body.chat_template_kwargs = { enable_thinking: false };
    const ctrl = new AbortController();
    this.controllers.add(ctrl);
    const signals = [ctrl.signal, AbortSignal.timeout(timeoutMs)];
    if (signal) signals.push(signal);
    let r;
    try {
      r = await fetch(base + KINDS[kind].chat, {
        method: 'POST', headers: builtin ? { 'Content-Type': 'application/json' } : this.headers(true), body: JSON.stringify(body), signal: AbortSignal.any(signals),
      });
      if (!r.ok) {
        await r.body?.cancel().catch(() => {});
        throw this.explain(new Error('status'), { status: r.status, model });
      }
      let j;
      try {
        j = JSON.parse(await r.text());
      } catch {
        throw new AiError("The model server's reply wasn't the JSON we expected.");
      }
      const content = j?.choices?.[0]?.message?.content;
      if (typeof content !== 'string') throw new AiError("The model server's reply wasn't the JSON we expected.");
      return stripThinking(content);
    } catch (e) {
      if (signal?.aborted || ctrl.signal.aborted) throw abortError();
      if (builtin) throw e instanceof AiError ? e : new AiError("The built-in model didn't answer.");
      const err = this.explain(e, { model });
      // Don't let a broken model server spoil the evening: the next request uses the built-in one.
      if (this.builtin?.installed()) {
        this.ownFailure = err.message;
        this.log(`  AI: ${err.message} Switching to the built-in model.`);
        this.changed();
      }
      throw err;
    } finally {
      this.controllers.delete(ctrl);
      if (builtin) this.builtin.touch();
    }
  }

  /** Stop everything: queued jobs are dropped and running requests aborted. */
  close() {
    this.closed = true;
    for (const item of this.waiting.splice(0)) item.reject(abortError());
    for (const c of this.controllers) c.abort();
    this.builtin?.stop();
    this.listeners.clear();
  }
}
