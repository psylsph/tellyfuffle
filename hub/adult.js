// The optional adult content pack. It lives outside this repository, in the folder named by the
// ADULT_CONTENT_DIR environment variable, and is never copied into an image or a build.
// Desktop and store builds must never read that variable.

import fs from 'node:fs';
import path from 'node:path';

/** The adult statements file in `dir`, or null if `dir` is unset or has no naughty.txt. */
export function adultStatementsFile(dir) {
  if (!dir) return null;
  const file = path.join(dir, 'naughty.txt');
  try {
    return fs.statSync(file).isFile() ? file : null;
  } catch {
    return null;
  }
}
