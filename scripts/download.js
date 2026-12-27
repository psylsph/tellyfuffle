// Download one file, checking its SHA-256 before it takes its final name.

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { Readable, Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';

/**
 * @param {object} o
 * @param {string} o.url
 * @param {string} o.dest
 * @param {string} o.sha256
 * @param {(got: number, total: number) => void} [o.onProgress]
 */
export async function download({ url, dest, sha256, onProgress = () => {} }) {
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  const part = `${dest}.part`;
  try {
    const res = await fetch(url);
    if (!res.ok) {
      await res.body?.cancel();
      throw new Error(`the server answered ${res.status}`);
    }
    const total = Number(res.headers.get('content-length')) || 0;
    const hash = crypto.createHash('sha256');
    let got = 0;
    await pipeline(Readable.fromWeb(res.body), new Transform({
      transform(chunk, _enc, done) {
        hash.update(chunk);
        got += chunk.length;
        onProgress(got, total);
        done(null, chunk);
      },
    }), fs.createWriteStream(part));
    if (hash.digest('hex') !== sha256) throw new Error("the file isn't the one we expected (wrong checksum)");
    fs.renameSync(part, dest);
  } finally {
    fs.rmSync(part, { force: true });
  }
}
