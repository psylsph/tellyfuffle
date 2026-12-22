// Question deck: reads questions.txt and remembers used questions in used.json.

import fs from 'node:fs';
import path from 'node:path';

/**
 * Parse questions.txt. "## Name" starts a section; "#" lines are comments.
 * @returns {{text: string, section: string, christmas: boolean}[]}
 */
export function parseQuestions(text) {
  const seen = new Set();
  const out = [];
  let section = '';
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (line.startsWith('##')) { section = line.replace(/^#+/, '').trim(); continue; }
    if (!line || line.startsWith('#')) continue;
    if (seen.has(line)) continue;
    seen.add(line);
    out.push({ text: line, section, christmas: /christmas|xmas/i.test(section) });
  }
  return out;
}

/**
 * @param {string} questionsFile path to questions.txt
 * @param {string|null} usedFile path to used.json, or null to keep it in memory
 */
export function fileDeck(questionsFile, usedFile) {
  let questions = [];
  let used = new Set();

  function readUsed() {
    if (!usedFile) return;
    try {
      const list = JSON.parse(fs.readFileSync(usedFile, 'utf8'));
      if (Array.isArray(list)) used = new Set(list.filter((q) => typeof q === 'string'));
    } catch { /* missing or bad file: start fresh */ }
  }

  function writeUsed() {
    if (!usedFile) return;
    try {
      fs.mkdirSync(path.dirname(usedFile), { recursive: true });
      fs.writeFileSync(usedFile, JSON.stringify([...used], null, 1));
    } catch (e) {
      console.warn('Could not save used questions:', e.message);
    }
  }

  function reload() {
    try {
      questions = parseQuestions(fs.readFileSync(questionsFile, 'utf8'));
    } catch (e) {
      console.warn('Could not read questions:', e.message);
    }
    if (!questions.length) {
      questions = [{ text: 'Name something you would find in a Christmas stocking.', section: 'Christmas', christmas: true }];
    }
    readUsed();
  }

  /**
   * Draw an unused question. With christmas: true, only Christmas sections are used.
   * When every question in the pool has been asked, that pool starts again.
   */
  function draw(random = Math.random, { christmas = false } = {}) {
    if (!questions.length) reload();
    let pool = christmas ? questions.filter((q) => q.christmas) : questions;
    if (!pool.length) pool = questions; // no Christmas section: fall back to everything
    let fresh = pool.filter((q) => !used.has(q.text));
    if (!fresh.length) {
      for (const q of pool) used.delete(q.text);
      fresh = pool;
    }
    const q = fresh[Math.floor(random() * fresh.length)];
    used.add(q.text);
    writeUsed();
    return q.text;
  }

  return { reload, draw, size: () => questions.length, christmasCount: () => questions.filter((q) => q.christmas).length };
}
