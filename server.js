// HTTP, Server-Sent Events, static files and LAN address discovery.

import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import qrcode from 'qrcode-generator';
import { Room } from './hub/room.js';
import { themePage } from './hub/theme.js';
import { games } from './games/index.js';
import { adultStatementsFile } from './hub/adult.js';
import { AiService } from './hub/ai.js';
import { BuiltinModel } from './hub/llm.js';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC = path.join(ROOT, 'public');
const GAMES = path.join(ROOT, 'games');
const MAX_BODY = 4 * 1024;
/** Where the running server writes its port, for the Docker health check. */
export const PORT_FILE = path.join(os.tmpdir(), 'bs-games.port');

/** An environment variable, with an empty value counting as unset. */
export function env(name) {
  const v = process.env[name];
  return v == null || v.trim() === '' ? undefined : v.trim();
}
const HEARTBEAT_MS = 15_000;

const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.woff2': 'font/woff2',
  '.json': 'application/json',
  '.webmanifest': 'application/manifest+json',
  '.txt': 'text/plain; charset=utf-8',
};

// ---- LAN address -------------------------------------------------------------

function ipv4ToInt(ip) {
  return ip.split('.').reduce((n, part) => (n << 8) + Number(part), 0) >>> 0;
}

function inRange(ip, base, bits) {
  const mask = bits === 0 ? 0 : (~0 << (32 - bits)) >>> 0;
  return (ipv4ToInt(ip) & mask) === (ipv4ToInt(base) & mask);
}

/** Rank an IPv4 address: lower is better, null means skip it. */
export function rankAddress(ip, ifaceName = '') {
  if (inRange(ip, '127.0.0.0', 8)) return null;
  if (inRange(ip, '169.254.0.0', 16)) return null;
  if (inRange(ip, '100.64.0.0', 10)) return null; // Tailscale / CGNAT
  if (/^(docker|br-|veth|virbr|cni|flannel|tailscale|utun|zt)/i.test(ifaceName)) return null;
  if (inRange(ip, '192.168.0.0', 16)) return 1;
  if (inRange(ip, '10.0.0.0', 8)) return 2;
  if (inRange(ip, '172.16.0.0', 12)) return 3;
  return 4;
}

export function lanAddresses(interfaces = os.networkInterfaces()) {
  const out = [];
  for (const [name, list] of Object.entries(interfaces)) {
    for (const a of list ?? []) {
      const v4 = a.family === 'IPv4' || a.family === 4;
      if (!v4 || a.internal) continue;
      const rank = rankAddress(a.address, name);
      if (rank != null) out.push({ address: a.address, iface: name, rank });
    }
  }
  return out.sort((a, b) => a.rank - b.rank);
}

// ---- helpers -------------------------------------------------------------------

function send(res, status, body, type = 'text/plain; charset=utf-8', extra = {}) {
  res.writeHead(status, {
    'Content-Type': type,
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    ...extra,
  });
  res.end(body);
}

function sendJson(res, status, obj) {
  send(res, status, JSON.stringify(obj), 'application/json; charset=utf-8');
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const tooLarge = () => Object.assign(new Error('too large'), { status: 413 });
    if (Number(req.headers['content-length']) > MAX_BODY) {
      req.resume(); // drain and ignore
      return reject(tooLarge());
    }
    let size = 0;
    let failed = false;
    const chunks = [];
    req.on('data', (c) => {
      if (failed) return;
      size += c.length;
      if (size > MAX_BODY) {
        failed = true;
        chunks.length = 0;
        reject(tooLarge());
        return;
      }
      chunks.push(c);
    });
    req.on('end', () => {
      if (failed) return;
      try {
        const text = Buffer.concat(chunks).toString('utf8');
        resolve(text ? JSON.parse(text) : {});
      } catch {
        reject(Object.assign(new Error('bad json'), { status: 400 }));
      }
    });
    req.on('error', reject);
  });
}

/** Resolve a URL path inside root, or null if it would escape it. */
export function safeJoin(root, urlPath) {
  let decoded;
  try { decoded = decodeURIComponent(urlPath); } catch { return null; }
  if (decoded.includes('\0') || decoded.includes('\\')) return null;
  const full = path.resolve(root, '.' + path.posix.normalize('/' + decoded));
  if (full !== root && !full.startsWith(root + path.sep)) return null;
  return full;
}

function serveFile(res, file, allowed = null) {
  const ext = path.extname(file).toLowerCase();
  if (allowed && !allowed.includes(ext)) return send(res, 404, 'Not found');
  fs.stat(file, (err, st) => {
    if (err || !st.isFile()) return send(res, 404, 'Not found');
    const cache = ext === '.woff2' ? 'public, max-age=604800' : 'no-cache';
    res.writeHead(200, {
      'Content-Type': TYPES[ext] ?? 'application/octet-stream',
      'Content-Length': st.size,
      'Cache-Control': cache,
      'X-Content-Type-Options': 'nosniff',
    });
    fs.createReadStream(file).pipe(res);
  });
}

function qrSvg(text) {
  const qr = qrcode(0, 'M');
  qr.addData(text);
  qr.make();
  return qr.createSvgTag({ cellSize: 8, margin: 2, scalable: true, alt: 'QR code to join', title: text });
}

// ---- server --------------------------------------------------------------------

/**
 * Start the server. Resolves to { server, room, port, url, joinUrl, close() }.
 * @param {object} [opts]
 */
export async function startServer(opts = {}) {
  const game = opts.game ?? games[0];
  const port0 = Number(opts.port ?? env('PORT') ?? 3000);
  const dataDir = opts.dataDir === undefined ? path.resolve(env('DATA_DIR') ?? path.join(ROOT, 'data')) : opts.dataDir;
  const quiet = !!opts.quiet;
  const log = quiet ? () => {} : console.log;
  const minTeams = opts.minTeams ?? (env('MIN_TEAMS') ? Number(env('MIN_TEAMS')) : undefined);
  // The optional adult content pack: a folder outside this repo, never built into an image.
  const adultDir = opts.adultContentDir !== undefined ? opts.adultContentDir : env('ADULT_CONTENT_DIR');
  const adultContentDir = adultDir ? path.resolve(adultDir) : null;
  if (adultContentDir) {
    log(adultStatementsFile(adultContentDir)
      ? 'Adult content pack found.'
      : `ADULT_CONTENT_DIR is set but has no naughty.txt: ${adultContentDir}`);
  }

  // The model connection for AI teams. Settings come from the environment; the captain's
  // choice of model is kept in DATA_DIR/settings.json.
  const ai = opts.ai !== undefined ? opts.ai : new AiService({
    baseUrl: opts.aiBaseUrl ?? env('AI_BASE_URL') ?? 'http://localhost:8080',
    apiKey: opts.aiApiKey ?? env('AI_API_KEY'),
    phi4Model: opts.phi4Model ?? env('PHI4_MODEL'),
    builtin: opts.builtin ?? null, dataDir, log,
  });
  ai?.refresh();

  const room = new Room({
    ai,
    game, games: opts.games ?? games, config: opts.config, adultContentDir,
    dataDir, minTeams, deck: opts.deck, now: opts.now, random: opts.random,
    captainGraceMs: opts.captainGraceMs,
    aiPlayer: opts.aiPlayer, log,
  });
  const captainTimer = setInterval(() => room.checkCaptain(), 1000);
  captainTimer.unref();

  const streams = new Set();

  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://x');
    const p = url.pathname;
    try {
      if (req.method === 'GET' || req.method === 'HEAD') {
        if (p === '/' || p === '/index.html') return servePage(res, 'index.html');
        if (p === '/join' || p === '/join/' || p === '/join.html') return servePage(res, 'join.html');
        if (p === '/api/events') return openStream(req, res, url);
        if (p === '/api/health') return sendJson(res, 200, { ok: true });
        if (p === '/api/qr.svg') return send(res, 200, qrSvg(room.joinUrl), TYPES['.svg']);
        if (p.startsWith('/games/')) {
          // Only client files of games are public, never game.js, bot.js or data files.
          const file = safeJoin(GAMES, p.slice('/games/'.length));
          // Allowed: tv/phone views, client*.js/css, checking.js, and the pure shared helpers.
          const ok = file && (/[\\/](tv|phone|checking|client[\w-]*)\.(js|css)$/.test(file)
            || (file.startsWith(path.join(GAMES, 'shared') + path.sep) && file.endsWith('.js')));
          if (!ok) return send(res, 404, 'Not found');
          // Adult client files (client-adult.*) only exist for clients when the pack is present.
          if (/[\\/]client-adult\b/.test(file) && !adultStatementsFile(adultContentDir)) return send(res, 404, 'Not found');
          return serveFile(res, file, ['.js', '.css']);
        }
        const file = safeJoin(PUBLIC, p);
        if (!file) return send(res, 404, 'Not found');
        return serveFile(res, file);
      }
      if (req.method === 'POST') {
        let body;
        try {
          body = await readBody(req);
        } catch (e) {
          if (e.status === 413) res.setHeader('Connection', 'close');
          return sendJson(res, e.status ?? 400, { error: e.status === 413 ? 'Too long.' : 'Bad request.' });
        }
        if (!body || typeof body !== 'object' || Array.isArray(body)) return sendJson(res, 400, { error: 'Bad request.' });
        if (p === '/api/join') {
          const r = room.join(body.name);
          return sendJson(res, r.error ? 400 : 200, r.error ? { error: r.error } : { token: r.token });
        }
        if (p === '/api/action') {
          const { token, tv, type, ...data } = body;
          const who = tv === 1 || tv === true ? 'tv' : token;
          const r = room.action(who, type, data);
          if (r === true) return sendJson(res, 200, { ok: true });
          return sendJson(res, r?.gone ? 401 : 400, { error: r?.error ?? 'Not now.', gone: !!r?.gone });
        }
      }
      send(res, 404, 'Not found');
    } catch (e) {
      console.error(e);
      if (!res.headersSent) sendJson(res, 500, { error: 'Something went wrong.' });
    }
  });

  /** The TV or phone page, in the current theme. */
  function servePage(res, name) {
    const html = fs.readFileSync(path.join(PUBLIC, name), 'utf8');
    send(res, 200, themePage(html, room.theme.id), TYPES['.html'], { 'Cache-Control': 'no-cache' });
  }

  function openStream(req, res, url) {
    const isTv = url.searchParams.get('tv') === '1';
    const token = url.searchParams.get('token');
    if (!isTv && !token) return send(res, 400, 'token required');
    res.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-store',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no',
    });
    res.write('retry: 2000\n\n');
    req.socket.setKeepAlive?.(true);
    req.socket.setNoDelay?.(true);
    let ended = false;
    const sink = {
      send: (state) => { if (!ended) res.write(`data: ${JSON.stringify(state)}\n\n`); },
      gone: (reason) => {
        if (ended) return;
        res.write(`event: gone\ndata: ${JSON.stringify({ reason })}\n\n`);
        finish();
        res.end();
      },
    };
    const heartbeat = setInterval(() => res.write(': hb\n\n'), HEARTBEAT_MS);
    const entry = { res, end: () => { finish(); res.end(); } };
    streams.add(entry);
    let disconnect = null;
    function finish() {
      if (ended) return;
      ended = true;
      clearInterval(heartbeat);
      streams.delete(entry);
      disconnect?.();
    }
    req.on('close', finish);
    res.on('error', finish);
    disconnect = room.connect(isTv ? 'tv' : token, sink);
  }

  const host = opts.host ?? env('HOST') ?? null;
  const port = await listen(server, port0, opts.bindHost ?? '0.0.0.0', log);
  const candidates = lanAddresses();
  const lanHost = host ?? candidates[0]?.address ?? 'localhost';
  room.joinUrl = `http://${lanHost}${port === 80 ? '' : ':' + port}/join`;
  const url = `http://localhost:${port}/`;

  log('');
  log(`  Party games are ready: ${room.registry.map((g) => g.name).join(', ')}.`);
  log(`  TV page:     ${url}`);
  log(`  Phones join: ${room.joinUrl}`);
  if (candidates.length > 1 || (host && candidates.length)) {
    log('  Other addresses on this machine:');
    for (const c of candidates) {
      if (c.address !== lanHost) log(`    http://${c.address}:${port}/join   (${c.iface})`);
    }
  }
  if (!candidates.length && !host) log('  No network address found: are you connected to Wi-Fi?');
  if (room.resumable) log('  A recent game was found: the TV lobby offers "Resume Last Game".');
  log('  Press Ctrl+C to stop.');
  log('');

  return {
    server, room, port, url, joinUrl: room.joinUrl,
    close() {
      clearInterval(captainTimer);
      room.destroy();
      ai?.close();
      for (const s of [...streams]) s.end();
      const done = new Promise((r) => server.close(() => r()));
      server.closeAllConnections?.();
      return done;
    },
  };
}

function listen(server, port, bindHost, log) {
  return new Promise((resolve, reject) => {
    let attempt = port;
    const tryPort = () => {
      const onError = (err) => {
        server.off('listening', onListening);
        if (err.code === 'EADDRINUSE' && port !== 0 && attempt < port + 20) {
          log(`  Port ${attempt} is in use, trying ${attempt + 1}...`);
          attempt += 1;
          tryPort();
        } else reject(err);
      };
      const onListening = () => {
        server.off('error', onError);
        resolve(server.address().port);
      };
      server.once('error', onError);
      server.once('listening', onListening);
      server.listen(attempt, bindHost);
    };
    tryPort();
  });
}

function openBrowser(url) {
  const cmd = process.platform === 'darwin' ? 'open' : process.platform === 'win32' ? 'cmd' : 'xdg-open';
  const args = process.platform === 'win32' ? ['/c', 'start', '', url] : [url];
  try {
    const child = spawn(cmd, args, { stdio: 'ignore', detached: true });
    child.on('error', () => {});
    child.unref();
  } catch { /* no browser: the address is printed */ }
}

/** Read --min-teams N from the command line. */
function cliOptions(argv) {
  const out = {};
  for (let i = 0; i < argv.length; i++) {
    const [flag, inline] = argv[i].split('=');
    const value = () => Number(inline ?? argv[++i]);
    if (flag === '--min-teams') out.minTeams = value();
  }
  return out;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const app = await startServer({
    ...cliOptions(process.argv.slice(2)), builtin: new BuiltinModel({ root: ROOT, log: console.log }),
  });
  try { fs.writeFileSync(PORT_FILE, String(app.port)); } catch { /* health check falls back to PORT */ }
  if (!env('NO_OPEN')) openBrowser(app.url);
  let stopping = false;
  const stop = (signal) => {
    if (stopping) return;
    stopping = true;
    console.log(`  ${signal}: shutting down.`);
    try { fs.rmSync(PORT_FILE, { force: true }); } catch { /* ignore */ }
    app.close().finally(() => process.exit(0));
    setTimeout(() => process.exit(0), 3000).unref();
  };
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);
}
