// Docker health check: GET /api/health on the port the server actually took
// (it moves to the next free port if PORT is busy). Exits 0 if healthy.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

let port = (process.env.PORT ?? '').trim() || '3000';
try { port = fs.readFileSync(path.join(os.tmpdir(), 'bs-games.port'), 'utf8').trim() || port; } catch { /* use PORT */ }

try {
  const r = await fetch(`http://127.0.0.1:${port}/api/health`, { signal: AbortSignal.timeout(4000) });
  const j = await r.json();
  process.exit(r.ok && j.ok ? 0 : 1);
} catch {
  process.exit(1);
}
