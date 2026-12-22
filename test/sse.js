// A minimal Server-Sent Events client for tests.

/** A minimal SSE client over fetch. */
export class Stream {
  constructor(url) {
    this.url = url;
    this.states = [];
    this.gone = null;
    this.waiters = [];
    this.ctrl = new AbortController();
    this.done = this.run();
  }

  async run() {
    try {
      const res = await fetch(this.url, { signal: this.ctrl.signal });
      const reader = res.body.getReader();
      const dec = new TextDecoder();
      let buf = '';
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        buf += dec.decode(value, { stream: true });
        let i;
        while ((i = buf.indexOf('\n\n')) >= 0) {
          const block = buf.slice(0, i);
          buf = buf.slice(i + 2);
          this.handle(block);
        }
      }
    } catch (e) {
      if (e.name !== 'AbortError') throw e;
    }
  }

  handle(block) {
    let event = 'message';
    let data = '';
    for (const line of block.split('\n')) {
      if (line.startsWith('event: ')) event = line.slice(7);
      else if (line.startsWith('data: ')) data += line.slice(6);
    }
    if (!data) return;
    const obj = JSON.parse(data);
    if (event === 'gone') this.gone = obj.reason;
    else this.states.push(obj);
    this.waiters = this.waiters.filter((w) => !w());
  }

  last() { return this.states.at(-1); }

  /** Wait until pred(lastState) is true. */
  until(pred, ms = 3000) {
    return new Promise((resolve, reject) => {
      const check = () => {
        const s = this.last();
        if (s && pred(s)) { clearTimeout(t); resolve(s); return true; }
        return false;
      };
      const t = setTimeout(() => reject(new Error('timed out waiting; last phase ' + this.last()?.game?.phase)), ms);
      if (!check()) this.waiters.push(check);
    });
  }

  close() { this.ctrl.abort(); }
}
