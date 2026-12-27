// The room: teams, captain, connections and the active game. No HTTP here.

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { createAiPlayer, AI_PERSONAS } from './ai-player.js';
import { THEMES, THEME_SETTINGS, themeForDate, readThemeSetting, saveThemeSetting } from './theme.js';

const AI_TEAM_COUNT = 2;

/** Each AI team gets its own seed, different per persona even with the same random draw. */
function personaSeed(name, r) {
  let h = 2166136261;
  for (const c of name) h = Math.imul(h ^ c.codePointAt(0), 16777619);
  return ((h >>> 0) ^ Math.floor(r * 1e9)) >>> 0;
}

export const CROWNS = [
  { name: 'Cranberry', hex: '#B3193F' },
  { name: 'Holly', hex: '#2E7D32' },
  { name: 'Gold', hex: '#E0A800' },
  { name: 'Sky', hex: '#1E88E5' },
  { name: 'Plum', hex: '#7B1FA2' },
  { name: 'Tangerine', hex: '#EF6C00' },
  { name: 'Teal', hex: '#00897B' },
  { name: 'Rose', hex: '#D81B60' },
  { name: 'Navy', hex: '#283593' },
  { name: 'Chestnut', hex: '#6D4C41' },
  { name: 'Silver', hex: '#78909C' },
  { name: 'Lime', hex: '#7CB342' },
];

const SNAPSHOT_MAX_AGE = 12 * 60 * 60 * 1000;
const segmenter = new Intl.Segmenter('en', { granularity: 'grapheme' });

export function cleanName(raw) {
  return String(raw ?? '')
    .replace(/[\u0000-\u001f\u007f\u200b-\u200d\u2028\u2029\ufeff]/g, (c) => (c === '\u200d' ? c : ' '))
    .replace(/\s+/g, ' ')
    .trim();
}

export function nameLength(name) {
  return [...segmenter.segment(name)].length;
}

/** Returns an error message, or null if the cleaned name is acceptable. */
export function nameError(name) {
  if (!name) return 'Type a team name.';
  if (nameLength(name) > 16) return 'Keep it to 16 characters or fewer.';
  return null;
}

const AI_ACTIONS = new Set(['aiRefresh', 'aiModel', 'aiAlwaysPhi4', 'aiPhi4Choice', 'aiTest', 'addAiTeams', 'removeAiTeams']);
const HUB_ACTIONS = new Set(['takeCaptain', 'rename', 'removeTeam', 'resume', 'dismissResume', 'pickGame', 'theme', ...AI_ACTIONS]);

export class Room {
  /**
   * @param {object} opts
   * @param {object} [opts.game] the game module to start with ({id, name, minTeams, maxTeams, create})
   * @param {object[]} [opts.games] every registered game; the captain picks one in the lobby
   * @param {Record<string, object>} [opts.config] per-game config overrides, by game id (tests)
   * @param {string|null} [opts.adultContentDir] the optional adult content folder (ADULT_CONTENT_DIR)
   * @param {() => number} [opts.now]
   * @param {() => number} [opts.random]
   * @param {string|null} [opts.dataDir] where snapshot.json and used.json live
   * @param {number} [opts.captainGraceMs]
   * @param {number} [opts.minTeams] override the game's minimum (for testing at home)
   * @param {object} [opts.deck] question deck override, passed to the game
   * @param {string} [opts.joinUrl]
   * @param {import('./ai.js').AiService|null} [opts.ai] the model connection for AI teams
   * @param {{thinkMs?: [number, number], limitMs?: number}} [opts.aiPlayer] AI timing (tests)
   * @param {(msg: string) => void} [opts.log]
   */
  constructor(opts) {
    this.registry = opts.games ?? [opts.game];
    this.module = opts.game ?? this.registry[0];
    this.config = opts.config ?? {};
    this.adultContentDir = opts.adultContentDir ?? null;
    this.ai = opts.ai ?? null;
    this.offAi = this.ai?.onChange(() => this.changed());
    this.bots = []; // { token, teamId, persona, player }
    this.aiPlayerOpts = opts.aiPlayer ?? {}; // thinkMs, limitMs (tests)
    this.aiLog = opts.log ?? (() => {});
    this.now = opts.now ?? (() => Date.now());
    this.random = opts.random ?? Math.random;
    this.dataDir = opts.dataDir ?? null;
    this.themeSetting = readThemeSetting(this.dataDir); // 'auto' or a theme id
    this.captainGraceMs = opts.captainGraceMs ?? 20_000;
    this.minTeamsOverride = opts.minTeams;
    this.maxTeams = Math.min(...this.registry.map((g) => g.maxTeams));
    this.deck = opts.deck;
    this.joinUrl = opts.joinUrl ?? '';
    this.teams = new Map(); // id -> team
    this.tokens = new Map(); // token -> id
    this.captainId = null;
    this.joinSeq = 0;
    this.sinks = new Set(); // { viewer: teamId | 'tv', send(state), gone(reason) }
    this.pending = false;
    this.serverId = crypto.randomBytes(6).toString('hex');
    this.resumable = this.dataDir ? this.readSnapshot() : null;
    this.game = this.createGame(null);
  }

  /** The current game's minimum, unless overridden (MIN_TEAMS) for testing at home. */
  get minTeams() {
    return this.minTeamsOverride ?? this.module.minTeams;
  }

  /** The theme on show now: { id, setting, colour, icon }. */
  get theme() {
    const id = this.themeSetting === 'auto' ? themeForDate(new Date(this.now())) : this.themeSetting;
    return { id, setting: this.themeSetting, ...THEMES[id] };
  }

  createGame(saved) {
    const room = this;
    const ctx = {
      teams: () => room.teamList(),
      isCaptain: (id) => id === room.captainId,
      changed: () => room.changed(),
      now: () => room.now(),
      random: () => room.random(),
      finish: () => room.changed(),
      scored: () => room.saveSnapshot(),
      minTeams: this.minTeams,
      dataDir: this.dataDir,
      deck: this.deck,
      config: this.config[this.module.id],
      adultContentDir: this.adultContentDir,
    };
    return this.module.create(ctx, saved);
  }

  // ---- teams ---------------------------------------------------------------

  teamList() {
    return [...this.teams.values()]
      .sort((a, b) => a.joinOrder - b.joinOrder)
      .map((t) => ({ id: t.id, name: t.name, colour: t.colour, connected: this.isConnected(t), bot: !!t.bot }));
  }

  isConnected(team) {
    return team.streams > 0;
  }

  findByName(name) {
    const key = name.toLocaleLowerCase();
    for (const t of this.teams.values()) if (t.name.toLocaleLowerCase() === key) return t;
    return null;
  }

  nextColour() {
    const taken = new Set([...this.teams.values()].map((t) => t.colour));
    return CROWNS.find((c) => !taken.has(c.hex))?.hex ?? CROWNS[this.teams.size % CROWNS.length].hex;
  }

  newToken() {
    return crypto.randomBytes(18).toString('base64url');
  }

  join(rawName, { bot = false } = {}) {
    const name = cleanName(rawName);
    const err = nameError(name);
    if (err) return { error: err };
    const existing = this.findByName(name);
    if (existing) {
      if (this.isConnected(existing)) return { error: "That name's taken. Try another." };
      // Take over a disconnected team, score and all. The old phone is signed out.
      this.tokens.delete(existing.token);
      this.kickStreams(existing.id, 'replaced');
      existing.token = this.newToken();
      this.tokens.set(existing.token, existing.id);
      this.changed();
      return { token: existing.token, teamId: existing.id };
    }
    if (this.teams.size >= this.maxTeams) {
      return { error: `The table's full: ${this.maxTeams} teams is the most.` };
    }
    const team = {
      id: 't' + crypto.randomBytes(4).toString('hex'),
      name,
      colour: this.nextColour(),
      token: this.newToken(),
      joinOrder: ++this.joinSeq,
      streams: 0,
      disconnectedAt: this.now(),
      bot,
    };
    this.teams.set(team.id, team);
    this.tokens.set(team.token, team.id);
    if (!this.captainId && !bot) this.captainId = team.id;
    this.game.teamsChanged();
    this.changed();
    return { token: team.token, teamId: team.id };
  }

  teamForToken(token) {
    const id = typeof token === 'string' ? this.tokens.get(token) : undefined;
    return id ? this.teams.get(id) : null;
  }

  removeTeam(id) {
    const team = this.teams.get(id);
    if (!team) return false;
    this.teams.delete(id);
    this.tokens.delete(team.token);
    this.kickStreams(id, 'removed');
    if (this.captainId === id) this.captainId = this.pickCaptain();
    this.game.teamsChanged();
    this.changed();
    return true;
  }

  pickCaptain(excludeId) {
    const connected = [...this.teams.values()]
      .filter((t) => t.id !== excludeId && !t.bot && this.isConnected(t))
      .sort((a, b) => a.joinOrder - b.joinOrder);
    if (connected.length) return connected[0].id;
    const any = [...this.teams.values()].filter((t) => !t.bot).sort((a, b) => a.joinOrder - b.joinOrder);
    return any[0]?.id ?? null;
  }

  /** Pass the captaincy on if the captain has been away too long. Call regularly. */
  checkCaptain() {
    const cap = this.captainId ? this.teams.get(this.captainId) : null;
    if (!cap) {
      const next = this.pickCaptain();
      if (next !== this.captainId) { this.captainId = next; this.changed(); }
      return;
    }
    if (this.isConnected(cap)) return;
    if (this.now() - cap.disconnectedAt < this.captainGraceMs) return;
    const next = this.pickCaptain(cap.id);
    if (next && next !== cap.id && this.isConnected(this.teams.get(next))) {
      this.captainId = next;
      this.changed();
    }
  }

  // ---- AI teams ------------------------------------------------------------

  humansConnected() {
    return [...this.teams.values()].filter((t) => !t.bot && this.isConnected(t)).length;
  }

  /**
   * Should the captain be offered "Add 2 AI teams"? Only in the lobby, with exactly one human
   * team connected and no AI teams yet. Returns null if not, else { disabled: reason|null }.
   */
  aiOffer() {
    if (this.module.aiTeams === false) return null; // this game can't have AI teams
    if (!this.game.isLobby() || this.bots.length || this.humansConnected() !== 1) return null;
    if (this.teams.size + AI_TEAM_COUNT > this.maxTeams) return null;
    const a = this.ai ? this.ai.available() : { ok: false, reason: 'AI is not set up on this server.' };
    return { disabled: a.ok ? null : a.reason, ...(a.note && { note: a.note }) };
  }

  /** Seat the AI teams. Each joins like a phone and is fed the state a phone gets. */
  addAiTeams(count = AI_TEAM_COUNT) {
    const added = [];
    for (const persona of AI_PERSONAS) {
      if (added.length >= count) break;
      if (this.findByName(persona.name)) continue;
      const r = this.join(persona.name, { bot: true });
      if (!r.token) continue;
      const bot = { token: r.token, teamId: r.teamId, persona, player: null };
      bot.player = createAiPlayer({
        persona,
        seed: personaSeed(persona.name, this.random()),
        ai: this.ai,
        kit: () => this.module.bots,
        act: (type, data) => this.action(bot.token, type, data),
        random: () => this.random(),
        log: this.aiLog,
        ...this.aiPlayerOpts,
      });
      this.bots.push(bot);
      this.connect(bot.token, {
        send: (state) => queueMicrotask(() => bot.player?.onState(state)),
        gone: () => this.dropBot(bot),
      });
      added.push(persona.name);
    }
    this.warmUp();
    return added;
  }

  /**
   * Warm the model up so the first question isn't slow: the game's own prompt opening fills
   * the model server's prompt cache. Failures don't matter.
   */
  warmUp() {
    if (!this.ai || !this.bots.length) return;
    let messages = [{ role: 'user', content: 'Hi' }];
    try { messages = this.module.bots?.warmup?.() ?? messages; } catch { /* use the plain one */ }
    this.ai.chat(messages, { maxTokens: 1, temperature: 0 }).catch(() => {});
  }

  dropBot(bot) {
    bot.player?.stop();
    bot.player = null;
    this.bots = this.bots.filter((b) => b !== bot);
  }

  /** Switch to another registered game. Teams stay; scores start again. */
  switchGame(mod, saved = null) {
    this.game.destroy();
    this.module = mod;
    this.game = this.createGame(saved);
    this.game.teamsChanged();
    for (const bot of this.bots) bot.player?.reset();
    this.warmUp();
  }

  // ---- connections ---------------------------------------------------------

  /**
   * Attach a stream. Returns a function to call when it closes, or null if
   * the token is unknown (the sink is told it is gone).
   */
  connect(viewer, sink) {
    let team = null;
    if (viewer !== 'tv') {
      team = this.teamForToken(viewer);
      if (!team) { sink.gone('unknown'); return null; }
    }
    const entry = { viewer: team ? team.id : 'tv', sink };
    this.sinks.add(entry);
    if (team) {
      team.streams += 1;
      this.game.teamsChanged();
      this.changed();
    }
    sink.send(this.viewFor(entry.viewer));
    let closed = false;
    return () => {
      if (closed) return;
      closed = true;
      this.sinks.delete(entry);
      const t = team && this.teams.get(team.id);
      if (t && t === team) {
        t.streams = Math.max(0, t.streams - 1);
        if (t.streams === 0) t.disconnectedAt = this.now();
        this.game.teamsChanged();
        this.changed();
      }
    };
  }

  kickStreams(teamId, reason) {
    for (const entry of [...this.sinks]) {
      if (entry.viewer === teamId) {
        this.sinks.delete(entry);
        entry.sink.gone(reason);
      }
    }
    const t = this.teams.get(teamId);
    if (t) { t.streams = 0; t.disconnectedAt = this.now(); }
  }

  changed() {
    if (this.pending) return;
    this.pending = true;
    queueMicrotask(() => {
      this.pending = false;
      this.broadcast();
    });
  }

  broadcast() {
    const cache = new Map();
    for (const { viewer, sink } of this.sinks) {
      if (!cache.has(viewer)) cache.set(viewer, this.viewFor(viewer));
      sink.send(cache.get(viewer));
    }
  }

  // ---- views and actions ---------------------------------------------------

  viewFor(viewer) {
    const teams = this.teamList().map((t) => ({ ...t, captain: t.id === this.captainId }));
    const connected = teams.filter((t) => t.connected).length;
    const inGame = this.game.inGame?.() ?? false;
    const view = {
      serverId: this.serverId,
      gameId: this.module.id,
      gameName: this.module.name,
      games: this.registry.map((g) => ({ id: g.id, name: g.name })),
      joinUrl: this.joinUrl,
      theme: this.theme,
      teams,
      captainId: this.captainId,
      minTeams: this.minTeams,
      maxTeams: this.maxTeams,
      fewTeams: inGame && connected < this.minTeams,
      resume: this.resumable && !inGame
        ? {
          savedAt: this.resumable.savedAt,
          teams: this.resumable.teams.map((t) => t.name),
          gameName: this.registry.find((g) => g.id === this.resumable.gameId)?.name ?? '',
        }
        : null,
      game: this.game.viewFor(viewer),
    };
    if (viewer !== 'tv') {
      const me = this.teams.get(viewer);
      view.you = me ? { id: me.id, name: me.name, colour: me.colour, captain: me.id === this.captainId } : null;
      // Only the captain sees the AI settings, and never the API key.
      if (me && me.id === this.captainId) {
        if (this.ai) view.ai = this.ai.view();
        view.aiOffer = this.aiOffer();
      }
    }
    return view;
  }

  /** Handle an action from a phone token, or from the TV page ('tv'). */
  action(who, type, data = {}) {
    if (typeof type !== 'string') return { error: 'Bad request.' };
    let teamId;
    if (who === 'tv') {
      teamId = 'tv';
      if (type === 'resume') return this.resume();
      if (type === 'dismissResume') { this.resumable = null; this.changed(); return true; }
    } else {
      const team = this.teamForToken(who);
      if (!team) return { error: 'gone', gone: true };
      teamId = team.id;
    }
    if (HUB_ACTIONS.has(type)) {
      if (teamId === 'tv' && type !== 'pickGame') return { error: 'Not allowed.' };
      return this.hubAction(teamId, type, data);
    }
    const r = this.game.action(teamId, type, data);
    if (r === true && type === 'start') this.resumable = null;
    return r;
  }

  hubAction(teamId, type, data) {
    const captain = teamId === this.captainId;
    if (AI_ACTIONS.has(type)) return this.aiAction(captain, type, data);
    switch (type) {
      case 'rename': {
        if (!this.game.isLobby()) return { error: 'Names can only change in the lobby.' };
        const name = cleanName(data.name);
        const err = nameError(name);
        if (err) return { error: err };
        const other = this.findByName(name);
        if (other && other.id !== teamId) return { error: "That name's taken. Try another." };
        this.teams.get(teamId).name = name;
        this.changed();
        return true;
      }
      case 'takeCaptain': // anyone in the room may take over, at any time
        if (this.teams.get(teamId).bot) return { error: "AI teams can't be captain." };
        if (captain) return { error: "You're already the captain." };
        this.captainId = teamId;
        this.changed();
        return true;
      case 'removeTeam':
        if (!captain) return { error: 'Only the captain can do that.' };
        if (data.teamId === teamId) return { error: "You can't remove your own team." };
        return this.removeTeam(data.teamId) ? true : { error: 'No such team.' };
      case 'resume':
        if (!captain) return { error: 'Only the captain can do that.' };
        return this.resume();
      case 'pickGame': {
        if (!captain && teamId !== 'tv') return { error: 'Only the captain can do that.' };
        if (!this.game.isLobby()) return { error: 'Finish this game first.' };
        const mod = this.registry.find((g) => g.id === data.gameId);
        if (!mod) return { error: 'No such game.' };
        if (mod !== this.module) this.switchGame(mod);
        this.changed();
        return true;
      }
      case 'theme':
        if (!captain) return { error: 'Only the captain can do that.' };
        if (!this.game.isLobby()) return { error: 'The theme can only change in the lobby.' };
        if (!THEME_SETTINGS.includes(data.theme)) return { error: 'No such theme.' };
        this.themeSetting = data.theme;
        try {
          saveThemeSetting(this.dataDir, data.theme);
        } catch (e) {
          console.warn('Could not save the theme:', e.message);
        }
        this.changed();
        return true;
      case 'dismissResume':
        if (!captain) return { error: 'Only the captain can do that.' };
        this.resumable = null;
        this.changed();
        return true;
    }
    return { error: 'Unknown action.' };
  }

  /** The captain's AI settings screen. Async work reports back through the AI view. */
  aiAction(captain, type, data) {
    if (!captain) return { error: 'Only the captain can do that.' };
    if (type === 'removeAiTeams') {
      if (!this.game.isLobby()) return { error: 'AI teams can be removed in the lobby.' };
      for (const bot of [...this.bots]) this.removeTeam(bot.teamId);
      return true;
    }
    if (type === 'addAiTeams') {
      if (this.module.aiTeams === false) return { error: `AI teams can't play ${this.module.name}.` };
      if (!this.game.isLobby()) return { error: 'AI teams can be added in the lobby.' };
      if (this.bots.length) return { error: 'The AI teams are already here.' };
      if (this.humansConnected() !== 1) return { error: 'AI teams are for when one team is playing on its own.' };
      const offer = this.aiOffer();
      if (!offer) return { error: "There isn't room for two more teams." };
      if (offer.disabled) return { error: offer.disabled };
      return this.addAiTeams().length ? true : { error: "Couldn't add the AI teams." };
    }
    if (!this.ai) return { error: 'AI is not set up on this server.' };
    if (!this.game.isLobby()) return { error: 'AI settings can be changed in the lobby.' };
    switch (type) {
      case 'aiRefresh': this.ai.refresh(); return true;
      case 'aiTest': this.ai.test(); return true;
      case 'aiModel': return this.ai.setModel(data.model);
      case 'aiAlwaysPhi4': return this.ai.setAlwaysPhi4(data.on === true);
      case 'aiPhi4Choice': return this.ai.setPhi4Choice(data.model);
    }
    return { error: 'Unknown action.' };
  }

  // ---- snapshot and resume -------------------------------------------------

  snapshotPath() {
    return this.dataDir ? path.join(this.dataDir, 'snapshot.json') : null;
  }

  saveSnapshot() {
    const file = this.snapshotPath();
    if (!file) return;
    const snap = {
      savedAt: this.now(),
      gameId: this.module.id,
      captainId: this.captainId,
      joinSeq: this.joinSeq,
      teams: [...this.teams.values()].map(({ id, name, colour, token, joinOrder, bot }) =>
        ({ id, name, colour, token, joinOrder, bot: !!bot })),
      game: this.game.snapshot(),
    };
    try {
      fs.mkdirSync(this.dataDir, { recursive: true });
      const tmp = file + '.tmp';
      fs.writeFileSync(tmp, JSON.stringify(snap));
      fs.renameSync(tmp, file);
    } catch (e) {
      console.warn('Could not save snapshot:', e.message);
    }
  }

  readSnapshot() {
    try {
      const snap = JSON.parse(fs.readFileSync(this.snapshotPath(), 'utf8'));
      if (!this.registry.some((g) => g.id === snap.gameId)) return null;
      if (!(this.now() - snap.savedAt < SNAPSHOT_MAX_AGE)) return null;
      if (!Array.isArray(snap.teams) || !snap.game) return null;
      return snap;
    } catch {
      return null;
    }
  }

  resume() {
    const snap = this.resumable;
    if (!snap) return { error: 'Nothing to resume.' };
    if (this.game.inGame?.()) return { error: 'A game is already going.' };
    this.resumable = null;
    const current = [...this.teams.values()];
    const saved = new Map();
    for (const t of snap.teams) {
      saved.set(t.id, { ...t, streams: 0, disconnectedAt: this.now() });
    }
    // Phones that joined since startup keep their connection: match by name.
    const remap = new Map();
    for (const cur of current) {
      const match = [...saved.values()].find((t) => t.name.toLocaleLowerCase() === cur.name.toLocaleLowerCase());
      if (match) {
        match.token = cur.token;
        match.streams = cur.streams;
        match.bot = !!cur.bot;
        remap.set(cur.id, match.id);
      }
    }
    this.joinSeq = Math.max(snap.joinSeq ?? 0, ...snap.teams.map((t) => t.joinOrder));
    for (const cur of current) {
      if (!remap.has(cur.id)) {
        saved.set(cur.id, { ...cur, joinOrder: ++this.joinSeq });
        remap.set(cur.id, cur.id);
      }
    }
    this.teams = saved;
    this.tokens = new Map([...saved.values()].map((t) => [t.token, t.id]));
    for (const entry of this.sinks) if (remap.has(entry.viewer)) entry.viewer = remap.get(entry.viewer);
    for (const bot of this.bots) if (remap.has(bot.teamId)) bot.teamId = remap.get(bot.teamId);
    // Keep colours distinct after merging.
    const used = new Set();
    for (const t of [...this.teams.values()].sort((a, b) => a.joinOrder - b.joinOrder)) {
      if (used.has(t.colour)) t.colour = CROWNS.find((c) => !used.has(c.hex))?.hex ?? t.colour;
      used.add(t.colour);
    }
    this.captainId = this.teams.has(snap.captainId) ? snap.captainId : this.pickCaptain();
    this.switchGame(this.registry.find((g) => g.id === snap.gameId) ?? this.module, snap.game);
    this.changed();
    return true;
  }

  /**
   * Shut down. Streams are simply closed by the server, never told they are "gone", so pages
   * keep their tokens and reconnect when the server comes back (and can resume a snapshot).
   */
  destroy() {
    this.offAi?.();
    for (const bot of this.bots) bot.player?.stop();
    this.game.destroy();
    this.sinks.clear();
  }
}
