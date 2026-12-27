// Reads the word lists, once, for any game that wants to spot misspellings.

import fs from 'node:fs';
import { foldText } from './text.js';

let words = null;

/** Every known word, folded. An empty set if the files can't be read: games still work. */
export function knownWords() {
  if (words) return words;
  words = new Set();
  for (const file of ['words.txt', 'words-extra.txt']) {
    try {
      for (const line of fs.readFileSync(new URL(file, import.meta.url), 'utf8').split(/\r?\n/)) {
        if (!line.startsWith('#')) for (const w of line.split(/\s+/)) if (w) words.add(foldText(w));
      }
    } catch (e) {
      console.warn(`Could not read ${file}: ${e.message}`);
    }
  }
  return words;
}
