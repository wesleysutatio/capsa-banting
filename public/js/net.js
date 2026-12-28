// A WebSocket that keeps itself alive and reconnects.
export class Line {
  constructor(path, { hello, message, status }) {
    Object.assign(this, { path, hello, message, status, tries: 0, open: false, dead: false, queue: [] });
    this.wake = () => { if (!document.hidden) this.check(true); };
    document.addEventListener('visibilitychange', this.wake);
    window.addEventListener('online', this.wake);
    this.timer = setInterval(() => this.check(), 4000);
    this.connect();
  }

  connect() {
    if (this.dead) return;
    clearTimeout(this.retry);
    const ws = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}${this.path}`);
    this.ws = ws;
    this.heard = Date.now();
    ws.onopen = () => {
      if (ws !== this.ws) return;
      this.open = true;
      this.tries = 0;
      const first = this.hello?.();
      if (first) ws.send(JSON.stringify(first));
      for (const m of this.queue.splice(0)) ws.send(JSON.stringify(m));
      this.status?.(true);
    };
    ws.onmessage = (e) => {
      if (ws !== this.ws) return;
      this.heard = Date.now();
      if (e.data !== 'pong') this.message(JSON.parse(e.data));
    };
    ws.onclose = () => { if (ws === this.ws) this.lost(); };
  }

  lost() {
    if (this.open) this.status?.(false);
    this.open = false;
    this.ws = null;
    if (this.dead) return;
    this.tries++;
    if (this.tries === 2) this.status?.(false);
    clearTimeout(this.retry);
    this.retry = setTimeout(() => this.connect(), Math.min(8000, 400 * 1.7 ** this.tries));
  }

  // Pings, and notices a connection that died without telling us.
  check(now) {
    if (this.dead) return;
    if (!this.ws) { if (now) this.connect(); return; }
    if (Date.now() - this.heard > 11000) {
      const old = this.ws;
      old.onclose = null;
      this.lost();
      try { old.close(); } catch { /* already gone */ }
      if (now) this.connect();
      return;
    }
    if (this.ws.readyState === 1) this.ws.send('ping');
  }

  send(m) {
    if (this.ws?.readyState === 1 && this.open) this.ws.send(JSON.stringify(m));
    else if (this.queue.length < 5) this.queue.push(m);
  }

  close() {
    this.dead = true;
    clearInterval(this.timer);
    clearTimeout(this.retry);
    document.removeEventListener('visibilitychange', this.wake);
    window.removeEventListener('online', this.wake);
    try { this.ws?.close(); } catch { /* already gone */ }
  }
}
