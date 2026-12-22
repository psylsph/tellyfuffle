// The look of the TV and phones: Festive for Christmas and New Year, All Year otherwise.
// Colours live in public/css/base.css under [data-theme]; `colour` here must match its --bg.

import { readSettings, writeSettings } from './ai.js';

export const THEMES = {
  'all-year': { colour: '#ECE9E4', icon: '/img/icon.svg' },
  festive: { colour: '#F6E3D4', icon: '/img/icon-festive.svg' },
};
export const THEME_SETTINGS = ['auto', ...Object.keys(THEMES)];

/** Festive from 1 December to 6 January (Twelfth Night), local time. */
export function themeForDate(date) {
  const month = date.getMonth();
  return month === 11 || (month === 0 && date.getDate() <= 6) ? 'festive' : 'all-year';
}

export function readThemeSetting(dataDir) {
  const saved = readSettings(dataDir).theme;
  return THEME_SETTINGS.includes(saved) ? saved : 'auto';
}

export function saveThemeSetting(dataDir, theme) {
  writeSettings(dataDir, { ...readSettings(dataDir), theme });
}

/** Put the theme into a page before it is sent, so it never flashes the wrong colours. */
export function themePage(html, theme) {
  const t = THEMES[theme];
  return html
    .replace('data-theme="all-year"', `data-theme="${theme}"`)
    .replace(/(<meta name="theme-color" content=")[^"]*/, `$1${t.colour}`)
    .replace('href="/img/icon.svg"', `href="${t.icon}"`);
}
