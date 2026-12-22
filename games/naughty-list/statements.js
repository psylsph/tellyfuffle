// Statement lists for The Naughty List, one ending per line ("#" starts a comment). The game adds
// "I have never". nice.txt sits next to this module. naughty.txt is not in this repository: it is
// read only from the adult content folder (ADULT_CONTENT_DIR), and without it there is only the
// family version. Only the chosen version's file is ever read, and
// used statements are remembered separately for each version, so they don't repeat across
// sessions until the whole list has been used.

import fs from 'node:fs';
import path from 'node:path';
import { adultStatementsFile } from '../../hub/adult.js';

export const VERSIONS = ['nice', 'naughty'];

/** Parse a statements file into endings: no "I have never", no full stop, no duplicates. */
export function parseStatements(text) {
  const seen = new Set();
  const out = [];
  for (const raw of String(text).split(/\r?\n/)) {
    let line = raw.replace(/#.*$/, '').trim();
    line = line.replace(/^i have never\s+/i, '').replace(/[.!?]+$/, '').trim();
    if (!line) continue;
    const key = line.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(line);
  }
  return out;
}

/** The full sentence shown to players. */
export const sentence = (ending) => `I have never ${ending}.`;

/**
 * Statements from files. versions() lists what can be played: 'nice' always, 'naughty' only when
 * `adultDir` holds a naughty.txt. load(version) reads that version's file (and nothing else) and
 * returns a deck: draw(random, exclude) gives an unused ending, or null when every statement not
 * in `exclude` has been used in this game.
 * @param {{dir: string, adultDir?: string|null, dataDir: string|null, readFile?: typeof fs.readFileSync}} o
 */
export function fileSource({ dir, adultDir = null, dataDir, readFile = fs.readFileSync }) {
  const fileFor = (version) => (version === 'nice' ? path.join(dir, 'nice.txt') : adultStatementsFile(adultDir));
  return {
    versions() {
      return adultStatementsFile(adultDir) ? [...VERSIONS] : ['nice'];
    },
    /** remember: false reads the list without touching the used record (Force play checks). */
    load(version, { remember = true } = {}) {
      if (!VERSIONS.includes(version)) throw new Error('No such version.');
      const file = fileFor(version);
      if (!file) throw new Error('Not available.');
      let list = [];
      try {
        list = parseStatements(readFile(file, 'utf8'));
      } catch (e) {
        console.warn(`Could not read ${version}.txt: ${e.message}`);
      }
      const usedFile = dataDir && remember ? path.join(dataDir, `used-${version}.json`) : null;
      let used = new Set();
      if (usedFile) {
        try {
          const saved = JSON.parse(fs.readFileSync(usedFile, 'utf8'));
          if (Array.isArray(saved)) used = new Set(saved.filter((x) => typeof x === 'string'));
        } catch { /* none yet */ }
      }
      const save = () => {
        if (!usedFile) return;
        try {
          fs.mkdirSync(dataDir, { recursive: true });
          const tmp = `${usedFile}.${process.pid}.tmp`;
          fs.writeFileSync(tmp, JSON.stringify([...used]));
          fs.renameSync(tmp, usedFile);
        } catch (e) {
          console.warn(`Could not save used statements: ${e.message}`);
        }
      };
      return {
        size: list.length,
        draw(random = Math.random, exclude = new Set()) {
          const pool = list.filter((x) => !exclude.has(x));
          if (!pool.length) return null;
          let fresh = pool.filter((x) => !used.has(x));
          if (!fresh.length) {
            for (const x of pool) used.delete(x); // everything used: start the list again
            fresh = pool;
          }
          const pick = fresh[Math.floor(random() * fresh.length)];
          used.add(pick);
          save();
          return pick;
        },
      };
    },
  };
}
