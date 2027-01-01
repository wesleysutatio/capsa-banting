// A singleplayer table. It speaks the same messages as the online one,
// so the table screen does not need to know the difference.
import { BOT_NAMES, chooseMove } from '../shared/bots.js';
import { cleanRules } from '../shared/engine.js';
import {
  DEAL_MS, eventMs, matchView, newMatch, pass, play, repair,
} from '../shared/match.js';
import { AVATARS } from './art.js';
import { store } from './store.js';

const pick = (a) => a.splice(Math.floor(Math.random() * a.length), 1)[0];

export class LocalTable {
  constructor({ n, rules, me, saved }, message) {
    this.message = message;
    if (saved) {
      Object.assign(this, saved);
      repair(this.match);
    } else {
      const names = [...BOT_NAMES];
      const looks = AVATARS.filter((a) => a !== me.avatar);
      Object.assign(this, {
        n, rules: cleanRules(rules), pending: null, match: null, last: null, phase: 'lobby',
        seats: Array.from({ length: n }, (_, i) => (i
          ? { id: -i, name: `Bot ${pick(names)}`, avatar: pick(looks), bot: true }
          : { id: me.id, name: me.name, avatar: me.avatar })),
      });
    }
    try {
      this.worker = new Worker('/js/botworker.js', { type: 'module' });
      this.worker.onmessage = ({ data }) => { if (data.id === this.thinking) this.done?.(data.move); };
      this.worker.onerror = () => { this.worker = null; };
    } catch { this.worker = null; }
  }

  static saved() { return store.read('solo', null); }

  start() {
    if (this.match) { this.emit([]); this.next(300); } else this.deal();
  }

  deal() {
    if (this.pending) { this.rules = this.pending; this.pending = null; }
    this.match = newMatch({ n: this.n, rules: this.rules });
    this.phase = 'playing';
    this.last = null;
    this.emit([{ e: 'deal' }]);
    this.next(DEAL_MS);
  }

  emit(events) {
    const { n, rules, pending, match, last, phase, seats } = this;
    store.write('solo', phase === 'playing' ? { n, rules, pending, match, last, phase, seats } : null);
    this.message(structuredClone({
      t: 'state', solo: true, events, phase, n, me: 0, host: true, hostSeat: 0, rules, pending, last, left: 0, startIn: 0, invited: [],
      seats: seats.map((s) => ({ ...s, online: true, ai: false, ready: true })),
      match: match && matchView(match, 0, true),
    }));
  }

  after(events) {
    const m = this.match;
    if (!m.over) {
      this.emit(events);
      this.next(events.reduce((t, e) => t + eventMs(e), 0));
      return;
    }
    this.emit(events);
    this.last = {
      id: `solo-${Date.now()}`,
      rules: this.rules,
      low: m.low,
      places: m.places.map((i) => ({ id: this.seats[i].id, name: this.seats[i].name, avatar: this.seats[i].avatar, left: m.hands[i] })),
    };
    if (this.pending) { this.rules = this.pending; this.pending = null; }
    this.match = null;
    this.phase = 'lobby';
    this.emit([]);
  }

  async next(wait) {
    const m = this.match;
    if (!m || m.over || m.turn === 0) return;
    const seat = m.turn;
    const t0 = performance.now();
    const move = await this.think(m, seat);
    // Bots do not rush: they take a natural moment, a little less once you are out.
    const pace = m.places.includes(0) && !m.rules.reveal ? 450 : 650 + Math.random() * 650;
    await new Promise((r) => { this.timer = setTimeout(r, Math.max(60, wait + pace - (performance.now() - t0))); });
    if (this.stopped || this.match !== m) return;
    this.after(move ? play(m, seat, move) : pass(m, seat));
  }

  think(m, seat) {
    if (!this.worker) return Promise.resolve(chooseMove(m, seat, this.rules.ai, { budget: 200 }));
    this.thinking = (this.thinking || 0) + 1;
    return new Promise((done) => {
      const id = this.thinking;
      const backup = setTimeout(() => { if (this.thinking === id) { this.thinking++; done(chooseMove(m, seat, 'medium')); } }, 4000);
      this.done = (move) => { clearTimeout(backup); done(move); };
      this.worker.postMessage({ id, m, seat, level: this.rules.ai });
    });
  }

  send(msg) {
    try {
      if (msg.t === 'play') this.after(play(this.match, 0, msg.cards));
      else if (msg.t === 'pass') this.after(pass(this.match, 0));
      else if (msg.t === 'again') this.deal();
      else if (msg.t === 'skip') { clearTimeout(this.timer); this.deal(); } // leaves the running match unfinished
      else if (msg.t === 'rules') {
        if (this.phase === 'playing') this.pending = cleanRules(msg.rules); else this.rules = cleanRules(msg.rules);
        this.emit([]);
      } else if (msg.t === 'leave') this.close();
    } catch (e) {
      this.message({ t: 'error', re: msg.t, text: e.message });
    }
  }

  close(keep) {
    this.stopped = true;
    clearTimeout(this.timer);
    this.worker?.terminate();
    if (!keep) store.write('solo', null);
  }
}
