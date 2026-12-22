// Download the Phi-4 Mini model (about 2.5 GB) used by AI teams. Run once, while online.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { DEFAULT_MODEL_FILE, MODEL_URL, findModel } from '../hub/llm.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const existing = findModel(root);
if (existing) {
  console.log(`Model already here: ${existing}`);
  process.exit(0);
}
const dir = path.join(root, 'models');
fs.mkdirSync(dir, { recursive: true });
const dest = path.join(dir, DEFAULT_MODEL_FILE);
const part = dest + '.part';
console.log(`Downloading ${DEFAULT_MODEL_FILE} (about 2.5 GB) to ${dir}`);
const res = await fetch(MODEL_URL);
if (!res.ok) {
  console.error(`Download failed: ${res.status} ${res.statusText}`);
  process.exit(1);
}
const total = Number(res.headers.get('content-length')) || 0;
let got = 0;
let shown = -1;
const body = Readable.fromWeb(res.body);
body.on('data', (c) => {
  got += c.length;
  const pct = total ? Math.floor((got / total) * 100) : 0;
  if (pct !== shown) { shown = pct; process.stdout.write(`\r  ${pct}%  ${(got / 1e9).toFixed(2)} GB`); }
});
await pipeline(body, fs.createWriteStream(part));
fs.renameSync(part, dest);
console.log(`\nDone: ${dest}`);
