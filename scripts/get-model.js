// npm run get-model: fetch the built-in model for AI teams (2.6 GB) and the program that runs
// it. Run once, while online. Running it again fetches only what's missing.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ENGINE, ENGINE_FILE, MODEL, findEngine, findModel, modelDir } from '../hub/llm.js';
import { download } from './download.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dir = modelDir(root);

async function get(label, o) {
  console.log(`Downloading ${label} to ${dir}`);
  let shown = -1;
  try {
    await download({
      ...o,
      onProgress(got, total) {
        const pct = total ? Math.floor((got / total) * 100) : 0;
        if (pct === shown) return;
        shown = pct;
        process.stdout.write(`\r  ${pct}%  ${(got / 1e9).toFixed(2)} GB`);
      },
    });
    console.log('\n  Done.');
    return true;
  } catch (e) {
    console.error(`\n  Download failed: ${e.message}. Run "npm run get-model" to try again.`);
    return false;
  }
}

let ok = true;

const platform = `${process.platform}-${process.arch}`;
const build = ENGINE.builds[platform];
const engine = findEngine(root);
if (engine) {
  console.log(`Model program already here: ${engine}`);
} else if (build?.sha256) {
  const dest = path.join(dir, ENGINE_FILE);
  ok = await get('the program that runs the model', {
    url: `${ENGINE.url}${ENGINE.tag}/${build.asset}`, dest, sha256: build.sha256,
  });
  if (ok) fs.chmodSync(dest, 0o755);
} else {
  ok = false;
  console.error(`There's no ready-made model program for this computer (${platform}).`);
  console.error('Build ik_llama.cpp (https://github.com/ikawrakow/ik_llama.cpp), then set LLAMA_SERVER to its llama-server.');
}

const model = findModel(root);
if (model) console.log(`Model already here: ${model}`);
else if (process.env.LLM_MODEL?.trim()) {
  ok = false;
  console.error(`LLM_MODEL is set, but there's no file at ${process.env.LLM_MODEL}.`);
} else ok = await get(`${MODEL.name} (2.6 GB)`, { ...MODEL, dest: path.join(dir, MODEL.file) }) && ok;

if (ok) console.log('\nThe built-in model is ready. Start the game with: npm start');
process.exitCode = ok ? 0 : 1;
