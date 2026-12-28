// Everything remembered on this device.
const read = (k, d) => { try { return JSON.parse(localStorage.getItem('capsa.' + k)) ?? d; } catch { return d; } };
const write = (k, v) => { try { localStorage.setItem('capsa.' + k, JSON.stringify(v)); } catch { /* storage full or blocked */ } };

// The sign-in code is also kept in a cookie, because a game added to the Home
// Screen may start with empty storage but a copy of the browser's cookies.
const cookie = () => document.cookie.match(/(?:^|; )capsa=([A-Z0-9]{16})/)?.[1] || null;

export const store = {
  read, write,
  get token() { return read('token', null) || cookie(); },
  set token(t) {
    write('token', t);
    document.cookie = t ? `capsa=${t}; max-age=34000000; path=/; samesite=strict${location.protocol === 'https:' ? '; secure' : ''}` : 'capsa=; max-age=0; path=/';
  },
  get me() { return read('me', null); },
  set me(m) { write('me', m); },
  get history() { return read('history', []); },
  addHistory(h) {
    const all = this.history;
    if (all.some((x) => x.id === h.id)) return;
    write('history', [h, ...all].slice(0, 200));
  },
};
