import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { startServer } from '../server.js';
import { THEMES, themeForDate } from '../hub/theme.js';

const root = path.resolve(import.meta.dirname, '..');
const JULY = () => new Date(2027, 6, 1).getTime();
const start = (o = {}) => startServer({ ai: null, port: 0, dataDir: null, quiet: true, bindHost: '127.0.0.1', now: JULY, ...o });

test('Auto is festive from 1 December to 6 January', () => {
  for (const [m, d, want] of [[10, 30, 'all-year'], [11, 1, 'festive'], [11, 31, 'festive'], [0, 1, 'festive'], [0, 6, 'festive'], [0, 7, 'all-year'], [6, 1, 'all-year']]) {
    assert.equal(themeForDate(new Date(2027, m, d, 12)), want, `${d}/${m + 1}`);
  }
});

test('the captain sets the theme; it reaches the TV and pages, and survives a restart', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bsg-theme-'));
  fs.writeFileSync(path.join(dir, 'settings.json'), JSON.stringify({ ai: { model: 'x' } }));
  let app = await start({ dataDir: dir });
  try {
    const { room } = app;
    const captain = room.join('One').token;
    const other = room.join('Two').token;
    assert.equal(room.viewFor('tv').theme.id, 'all-year');
    assert.ok(room.action(other, 'theme', { theme: 'festive' }).error);
    assert.ok(room.action('tv', 'theme', { theme: 'festive' }).error);
    assert.ok(room.action(captain, 'theme', { theme: 'nope' }).error);
    assert.equal(room.action(captain, 'theme', { theme: 'festive' }), true);
    assert.equal(room.viewFor('tv').theme.id, 'festive');
    for (const p of ['/', '/join']) {
      const html = await (await fetch(`http://127.0.0.1:${app.port}${p}`)).text();
      assert.match(html, /data-theme="festive"/);
      assert.ok(html.includes(`content="${THEMES.festive.colour}"`));
      assert.ok(html.includes(THEMES.festive.icon));
    }
    await app.close();
    app = await start({ dataDir: dir });
    assert.equal(app.room.theme.setting, 'festive');
    assert.equal(JSON.parse(fs.readFileSync(path.join(dir, 'settings.json'), 'utf8')).ai.model, 'x', 'other settings kept');
  } finally {
    await app.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('theme colours match the stylesheet, and the icons exist', () => {
  const css = fs.readFileSync(path.join(root, 'public/css/base.css'), 'utf8');
  const bgs = [...css.matchAll(/--bg: (#\w{6});/g)].map((m) => m[1]);
  assert.deepEqual(bgs, [THEMES['all-year'].colour, THEMES.festive.colour]);
  for (const t of Object.values(THEMES)) assert.ok(fs.existsSync(path.join(root, 'public', t.icon)));
});
