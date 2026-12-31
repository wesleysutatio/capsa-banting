// A Room is one table: its seats, rules, chat and the match being played.
// All cards live here. Each player is only ever sent their own hand.
import { DurableObject } from 'cloudflare:workers';
import { cleanRules } from '../public/shared/engine.js';
import { BOT_NAMES, LEVELS, chooseMove } from '../public/shared/bots.js';
import {
  DEAL_MS, eventMs, matchView, newMatch, pass, play, repair, timeoutMove,
} from '../public/shared/match.js';
import { AVATARS, parse, secureRandom, send } from './util.js';

const STALE_MS = 11000; // no ping for this long counts as disconnected
const TAKEOVER_MS = 15000; // with the timer off, a bot steps in after this long
const START_MS = 3200;
const PLAYED_MS = 50000; // how often a running match updates "last played"
const EMPTY_MS = 30 * 60 * 1000;
// Insane plays out this many imagined deals. A fixed number, because the clock stands still while a Worker is computing.
const THINK = { maxRuns: 150, budget: 400 };
const EMOTES = ['😂', '😭', '😎', '😡', '🔥', '👏'];

const pick = (a) => a[Math.floor(Math.random() * a.length)];

export class Room extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.talk = new Map();
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair('ping', 'pong'));
    ctx.blockConcurrencyWhile(async () => {
      this.s = (await ctx.storage.get('s')) || null;
      repair(this.s?.match);
    });
  }

  get hub() { return this.env.HUB.get(this.env.HUB.idFromName('hub')); }

  fetch() {
    const { 0: client, 1: server } = new WebSocketPair();
    this.ctx.acceptWebSocket(server);
    server.serializeAttachment({ uid: 0, at: Date.now() });
    return new Response(null, { status: 101, webSocket: client });
  }

  // ---- called by the Hub

  async create(code, host, n, rules) {
    this.s = {
      code, host, n, rules, pending: null, phase: 'lobby', startAt: 0,
      seats: Array(n).fill(null), invited: [], match: null, deadline: 0, botAt: 0, last: null, chat: [], round: 0,
      next: [], bots: 0, // who gets a bot's seat after this match; how many bots were ever added
    };
    await this.save();
  }

  // Returns 'seat' (come in now), 'next' (a bot leaves after this match) or false.
  // Only someone who asked to join (`asked`) can push out a bot.
  async invited(by, guest, asked = false) {
    const user = { ...guest, by };
    const s = this.s;
    if (!s || this.seatOf(by) < 0 || this.seatOf(user.id) >= 0) return false;
    if (s.phase === 'playing') return asked && await this.reserve(user) ? 'next' : false;
    if (s.seats.every(Boolean) && !(asked && this.dropBot())) return false;
    s.invited = [...s.invited.filter((u) => u.id !== user.id), user].slice(-12);
    await this.settle();
    return 'seat';
  }

  // Promises a bot's seat to somebody who arrives while a match is running.
  async reserve(user) {
    const s = this.s;
    s.next ||= [];
    if (s.next.some((u) => u.id === user.id)) return true;
    if (this.spareBots() < 1) return false;
    s.next.push(user);
    await this.save();
    this.toAll({ t: 'note', text: `${user.name} joins next round and takes a bot's seat.` });
    return true;
  }

  async unreserve(uid) {
    const u = this.s?.next?.find((x) => x.id === uid);
    if (!u) return;
    this.s.next = this.s.next.filter((x) => x.id !== uid);
    await this.save();
    this.toAll({ t: 'note', text: `${u.name} can't join next round. The bot stays.` });
  }

  // Bots whose seat nobody has claimed yet.
  spareBots() { return this.s.seats.filter((x) => x?.bot).length - (this.s.next?.length || 0); }

  // Takes away the bot that was added last.
  dropBot() {
    const { seats } = this.s;
    const last = seats.reduce((b, x, i) => (x?.bot && (b < 0 || x.id < seats[b].id) ? i : b), -1);
    if (last < 0) return false;
    seats[last] = null;
    return true;
  }

  // Taking an invitation back: whoever sent it can, and so can the host.
  async uninvited(by, uid) {
    const s = this.s;
    const u = s?.invited.find((x) => x.id === uid);
    if (!u || this.seatOf(by) < 0 || (u.by !== by && s.host !== by)) return false;
    s.invited = s.invited.filter((x) => x.id !== uid);
    await this.save();
    this.broadcast();
    return true;
  }

  async declined(uid) {
    if (!this.s) return;
    const u = this.s.invited.find((x) => x.id === uid);
    if (!u) return;
    this.s.invited = this.s.invited.filter((x) => x.id !== uid);
    await this.save();
    this.toAll({ t: 'note', text: `${u.name} can't join right now.` });
    this.broadcast();
  }

  async drop(uid) { await this.leave(uid); }

  // ---- who is here

  seatOf(uid) { return this.s.seats.findIndex((x) => x && x.id === uid); }

  socketsOf(uid) {
    return this.ctx.getWebSockets().filter((w) => w.readyState === 1 && w.deserializeAttachment()?.uid === uid);
  }

  lastSeen(uid) {
    let t = this.s.seats[this.seatOf(uid)]?.seen || 0;
    for (const w of this.socketsOf(uid)) {
      t = Math.max(t, w.deserializeAttachment().at, this.ctx.getWebSocketAutoResponseTimestamp(w)?.getTime() || 0);
    }
    return t;
  }

  // Bots are always here.
  here(x) { return !!x && (!!x.bot || this.online(x.id)); }

  online(uid) { return this.socketsOf(uid).length > 0 && Date.now() - this.lastSeen(uid) < STALE_MS; }

  // ---- messages from players

  async webSocketMessage(ws, raw) {
    const m = parse(raw);
    if (!m) return;
    const { uid } = ws.deserializeAttachment();
    if (m.t === 'hello') { await this.hello(ws, m); return; }
    if (!uid || !this.s) return;
    const s = this.s;
    const seat = this.seatOf(uid);
    if (seat < 0) return;
    try {
      switch (m.t) {
        case 'play':
        case 'pass': {
          if (s.phase !== 'playing') return;
          s.seats[seat].ai = false;
          const ev = m.t === 'play' ? play(s.match, seat, m.cards) : pass(s.match, seat);
          await this.after(ev);
          return;
        }
        case 'again':
          if (s.phase !== 'lobby') return;
          s.seats[seat].ready = true;
          await this.settle();
          return;
        case 'rules':
          if (uid !== s.host) return;
          if (s.phase === 'lobby') s.rules = cleanRules(m.rules);
          else s.pending = cleanRules(m.rules);
          await this.save();
          this.broadcast();
          return;
        case 'kick': {
          const other = s.seats[m.seat | 0];
          if (uid !== s.host || s.phase === 'playing' || !other || other.id === uid) return;
          if (other.bot) { s.seats[m.seat | 0] = null; await this.settle(); return; }
          if (s.phase !== 'lobby') return;
          for (const w of this.socketsOf(other.id)) send(w, { t: 'closed', text: 'The host removed you from the table.' });
          await this.leave(other.id);
          return;
        }
        case 'bot': {
          const free = s.seats.indexOf(null);
          if (uid !== s.host || s.phase !== 'lobby' || free < 0 || !LEVELS.includes(m.level)) return;
          const names = BOT_NAMES.filter((n) => !s.seats.some((x) => x?.name === `Bot ${n}`));
          const looks = AVATARS.filter((a) => !s.seats.some((x) => x?.avatar === a));
          s.bots = (s.bots || 0) + 1;
          s.seats[free] = {
            id: -s.bots, name: `Bot ${pick(names)}`, avatar: pick(looks), bot: m.level, ready: true, ai: false, left: false, seen: 0,
          };
          await this.settle();
          return;
        }
        case 'chat': {
          const text = String(m.text || '').replace(/\s+/g, ' ').trim().slice(0, 140);
          if (!text || !this.mayTalk(uid)) return;
          const line = { seat, id: uid, name: s.seats[seat].name, avatar: s.seats[seat].avatar, text };
          s.chat = [...s.chat, line].slice(-40);
          await this.ctx.storage.put('s', s);
          this.toAll({ t: 'chat', line });
          return;
        }
        case 'emote':
          if (EMOTES.includes(m.e) && this.mayTalk(uid)) this.toAll({ t: 'emote', seat, e: m.e });
          return;
        case 'nudge': {
          const to = s.match?.turn;
          if (s.phase !== 'playing' || to === seat || !s.seats[to] || s.seats[to].ai || s.seats[to].bot || !this.mayTalk(uid, 'nudge')) return;
          this.toAll({ t: 'nudge', from: seat, to });
          return;
        }
        case 'leave':
          await this.leave(uid);
          return;
        default:
      }
    } catch (e) {
      send(ws, { t: 'error', re: m.t, text: e.message });
      this.sendState(ws, uid, []);
    }
  }

  mayTalk(uid, kind = 'talk') {
    const key = uid + kind;
    const now = Date.now();
    const recent = (this.talk.get(key) || []).filter((t) => now - t < 6000);
    if (recent.length >= (kind === 'nudge' ? 2 : 6)) return false;
    this.talk.set(key, [...recent, now]);
    return true;
  }

  async hello(ws, m) {
    const user = await this.hub.verify(m.token);
    const s = this.s;
    const no = (text) => { send(ws, { t: 'closed', text }); ws.close(1000); };
    if (!user) return no('Please sign in again.');
    if (!s) return no('This table is closed.');
    let seat = this.seatOf(user.id);
    if (seat < 0) {
      if (s.phase === 'playing') {
        const { id, name, avatar } = user;
        if (!await this.reserve({ id, name, avatar, by: s.host })) return no('This match has already started.');
        await this.hub.waits(id, s.code, s.host);
        return no("This round has already started. You take a bot's seat in the next one.");
      }
      if (!s.seats.includes(null)) this.dropBot();
      seat = s.seats.indexOf(null);
      if (seat < 0) return no('This table is full.');
      s.seats[seat] = { ...user, ready: true, ai: false, left: false, seen: 0 };
      // No bot with the same face as the new player.
      const twin = s.seats.find((x) => x?.bot && x.avatar === user.avatar);
      if (twin) twin.avatar = pick(AVATARS.filter((a) => !s.seats.some((x) => x?.avatar === a)));
      s.invited = s.invited.filter((u) => u.id !== user.id);
      if (user.id !== s.host) await this.hub.befriend(user.id, s.host);
      if (this.s !== s) return no('This table is closed.');
    }
    const me = s.seats[seat];
    if (!me || me.id !== user.id) return no('This table is full.');
    const fresh = me.ai || Date.now() > s.deadline;
    Object.assign(me, { name: user.name, avatar: user.avatar, ai: false, left: false });
    s.emptySince = 0;
    ws.serializeAttachment({ uid: user.id, at: Date.now() });
    send(ws, { t: 'chatlog', lines: s.chat });
    await this.hub.seated(user.id, s.code);
    if (this.s !== s) return undefined;
    if (s.phase === 'playing') {
      // Taking over from the bot on your own turn gives you a full clock.
      if (fresh && s.match.turn === seat) this.startClock(0);
      await this.save();
      this.broadcast();
      return undefined;
    }
    return this.settle();
  }

  async leave(uid) {
    const s = this.s;
    if (!s) return;
    const seat = this.seatOf(uid);
    if (seat < 0) return;
    if (s.phase === 'playing') {
      this.notePlayed(true);
      Object.assign(s.seats[seat], { left: true, ai: true });
    }
    else s.seats[seat] = null;
    if (s.host === uid) {
      const next = s.seats.find((x) => x && !x.bot && !x.left && x.id !== uid);
      if (next) s.host = next.id;
    }
    for (const w of this.socketsOf(uid)) { w.serializeAttachment({ uid: 0, at: 0 }); w.close(1000); }
    await this.hub.unseated(uid, s.code);
    if (this.s !== s) return; // the last players left at the same moment
    if (!s.seats.some((x) => x && !x.bot && !x.left)) { await this.close(); return; }
    if (s.phase === 'playing') {
      if (s.match.turn === seat) this.startClock(0);
      await this.save();
      this.broadcast();
    } else await this.settle();
  }

  async webSocketClose(ws) { await this.gone(ws); }
  async webSocketError(ws) { await this.gone(ws); }
  async gone(ws) {
    const at = ws.deserializeAttachment();
    try { ws.close(1000); } catch { /* already closed */ }
    if (!this.s || !at?.uid) return;
    ws.serializeAttachment({ uid: 0, at: 0 });
    const seat = this.s.seats[this.seatOf(at.uid)];
    if (!seat || this.socketsOf(at.uid).length) return;
    seat.seen = Date.now();
    if (this.s.phase === 'starting') { await this.settle(); return; }
    await this.save();
    this.broadcast();
  }

  // ---- lobby and match flow

  // Starts the countdown once every seat is taken by someone who is ready.
  async settle() {
    const s = this.s;
    if (!s) return;
    const full = s.seats.every((x) => x?.ready && this.here(x));
    if (full && s.phase === 'lobby') Object.assign(s, { phase: 'starting', startAt: Date.now() + START_MS });
    else if (!full && s.phase === 'starting') Object.assign(s, { phase: 'lobby', startAt: 0 });
    await this.save();
    this.broadcast();
  }

  async startMatch() {
    const s = this.s;
    s.phase = 'playing';
    s.startAt = 0;
    s.last = null;
    s.invited = [];
    s.round++;
    s.match = newMatch({ n: s.n, rules: s.rules, rng: secureRandom });
    for (const x of s.seats) Object.assign(x, { ready: !!x.bot, ai: !!x.bot, left: false });
    this.startClock(DEAL_MS);
    await this.save();
    this.broadcast([{ e: 'deal' }]);
    this.notePlayed(true);
  }

  // Tells the Hub who is playing right now, without holding up the match.
  notePlayed(now) {
    if (!now && Date.now() - (this.noted || 0) < PLAYED_MS) return;
    this.noted = Date.now();
    const ids = this.s.seats.filter((x) => x && !x.left && !x.ai && !x.bot).map((x) => x.id);
    if (ids.length) this.ctx.waitUntil(this.hub.played(ids).catch(() => {}));
  }

  // Sets when the current player's time ends, or when a bot will move for them.
  startClock(delay) {
    const s = this.s;
    const now = Date.now() + delay;
    const p = s.seats[s.match.turn];
    // Bots take a natural moment, a little less when every person is out and nobody is watching.
    const quick = !s.rules.reveal && s.seats.every((x, i) => x.bot || x.left || s.match.places.includes(i));
    s.botAt = p.ai || p.left ? now + (quick ? 450 : 700 + Math.random() * 700) : 0;
    s.deadline = s.rules.timer && !s.botAt ? now + s.rules.timer * 1000 : 0;
  }

  async after(events) {
    const s = this.s;
    const ms = events.reduce((t, e) => t + eventMs(e), 0);
    this.notePlayed(s.match.over);
    if (s.match.over) {
      s.last = {
        id: `${s.code}-${s.round}`,
        rules: s.rules,
        low: s.match.low,
        places: s.match.places.map((i) => ({
          id: s.seats[i].id, name: s.seats[i].name, avatar: s.seats[i].avatar, left: s.match.hands[i],
        })),
      };
      this.broadcast(events);
      const coming = [];
      while (s.next?.length) { // still 'playing' here, so nobody can start the next match too early
        const wait = s.next;
        s.next = [];
        const on = await this.hub.reachable(wait.map((u) => u.id), s.code);
        if (this.s !== s) return;
        coming.push(...wait.filter((u) => on.includes(u.id)));
        for (const u of wait) if (!on.includes(u.id)) this.toAll({ t: 'note', text: `${u.name} is not online right now. The bot stays.` });
      }
      s.match = null;
      s.phase = 'lobby';
      s.deadline = 0;
      s.botAt = 0;
      if (s.pending) { s.rules = s.pending; s.pending = null; }
      s.seats = s.seats.map((x) => (x.left || (x.ai && !this.here(x)) ? null : { ...x, ready: !!x.bot, ai: false }));
      const gone = s.last.places.filter((p) => !s.seats.some((x) => x && x.id === p.id));
      if (!s.seats.some((x) => x && x.id === s.host)) s.host = s.seats.find((x) => x && !x.bot)?.id ?? s.host;
      // Seats that opened up by themselves go first, then the bots make room.
      const empty = s.seats.filter((x) => !x).length;
      for (let i = empty; i < coming.length; i++) this.dropBot();
      s.invited = coming;
      for (const p of gone) if (p.id > 0) await this.hub.unseated(p.id, s.code);
      if (this.s !== s) return;
      if (!s.seats.some((x) => x && !x.bot)) { await this.close(); return; }
      await this.save();
      this.broadcast();
      if (coming.length) await this.hub.callIn(coming.map((u) => [u.id, u.by]), s.code);
      return;
    }
    this.startClock(ms);
    await this.save();
    this.broadcast(events);
  }

  // Runs at the time worked out in nextAlarm().
  async alarm() {
    const s = this.s;
    if (!s) return;
    const now = Date.now();
    const here = s.seats.some((x) => x && !x.left && this.online(x.id));
    if (!here) {
      const last = Math.max(s.emptySince || 0, 0);
      if (last && now - last >= EMPTY_MS - 1000) { await this.close(); return; }
      s.emptySince ||= now;
      if (s.phase === 'starting') s.phase = 'lobby';
      await this.save();
      return;
    }
    s.emptySince = 0;
    if (s.phase === 'starting') {
      if (now >= s.startAt - 20) {
        if (s.seats.every((x) => this.here(x))) await this.startMatch();
        else await this.settle();
      } else await this.save();
      return;
    }
    if (s.phase !== 'playing') { await this.save(); return; }

    const m = s.match;
    if (m.over) return;
    const seat = m.turn;
    const p = s.seats[seat];
    if (!p.ai) {
      const off = !this.online(p.id);
      const takeover = off && (s.rules.timer
        ? now >= s.deadline - 1100
        : now - this.lastSeen(p.id) >= TAKEOVER_MS - 100);
      if (takeover) {
        p.ai = true;
        s.botAt = now;
        this.toAll({ t: 'note', text: `${p.name} lost connection. A bot is playing for them.` });
      } else if (s.rules.timer && now >= s.deadline + 350) {
        await this.after(timeoutMove(m, seat));
        return;
      }
    }
    if (p.ai && s.botAt && now >= s.botAt - 20) {
      const move = this.think(m, seat, p.bot || 'insane');
      await this.after(move ? play(m, seat, move) : pass(m, seat));
      return;
    }
    if (p.ai && !s.botAt) this.startClock(0);
    await this.save();
  }

  // A bot that someone added plays at its own level. One that steps in for a player is always Insane.
  think(m, seat, level) {
    try { return chooseMove(m, seat, level, THINK); } catch (e) {
      console.error('bot', level, e);
      return chooseMove(m, seat, 'medium');
    }
  }

  nextAlarm() {
    const s = this.s;
    const now = Date.now();
    if (!s.seats.some((x) => x && !x.left && this.online(x.id))) return (s.emptySince || now) + EMPTY_MS;
    if (s.phase === 'starting') return s.startAt;
    if (s.phase !== 'playing' || s.match.over) return now + EMPTY_MS;
    const p = s.seats[s.match.turn];
    if (p.ai) return s.botAt || now + 800;
    if (s.rules.timer) {
      return this.online(p.id) && now < s.deadline - 1100 ? s.deadline - 1000
        : this.online(p.id) ? s.deadline + 400 : Math.max(now + 50, s.deadline - 1000);
    }
    return this.online(p.id) ? now + 6000 : Math.max(now + 50, this.lastSeen(p.id) + TAKEOVER_MS);
  }

  async save() {
    if (!this.s) return;
    this.tellFree();
    await this.ctx.storage.put('s', this.s);
    await this.ctx.storage.setAlarm(Math.max(Date.now() + 10, this.nextAlarm()));
  }

  // Lets the Hub know when the number of seats a friend could get changes, one report at a time.
  tellFree() {
    const s = this.s;
    const free = s.phase === 'lobby' ? s.seats.filter((x) => !x).length : 0;
    const bots = Math.max(0, this.spareBots());
    const playing = s.phase === 'playing';
    const told = [free, bots, playing].join();
    if (s.told === told) return;
    s.told = told;
    this.telling = (this.telling || Promise.resolve())
      .then(() => this.hub.tableFree(s.code, free, bots, playing))
      .catch(() => { s.told = ''; });
    this.ctx.waitUntil(this.telling);
  }

  async close() {
    if (!this.s) return;
    const { code } = this.s;
    this.s = null;
    for (const w of this.ctx.getWebSockets()) { send(w, { t: 'closed', text: 'This table is closed.' }); try { w.close(1000); } catch { /* closed */ } }
    await this.ctx.storage.deleteAlarm();
    await this.ctx.storage.deleteAll();
    await this.telling;
    await this.hub.roomClosed(code);
  }

  // ---- sending

  toAll(msg) {
    for (const w of this.ctx.getWebSockets()) if (w.deserializeAttachment()?.uid) send(w, msg);
  }

  broadcast(events = []) {
    if (!this.s) return;
    for (const w of this.ctx.getWebSockets()) {
      const { uid } = w.deserializeAttachment() || {};
      if (uid && w.readyState === 1) this.sendState(w, uid, events);
    }
  }

  sendState(ws, uid, events) {
    const s = this.s;
    const seat = s ? this.seatOf(uid) : -1;
    if (seat < 0) return;
    const now = Date.now();
    const playing = s.phase === 'playing';
    send(ws, {
      t: 'state',
      events,
      phase: s.phase,
      code: s.code,
      n: s.n,
      me: seat,
      host: s.host === uid,
      hostSeat: this.seatOf(s.host),
      rules: s.rules,
      pending: s.pending,
      seats: s.seats.map((x) => x && {
        id: x.id, name: x.name, avatar: x.avatar, ready: x.ready, ai: x.ai && !x.bot, bot: x.bot || null, online: !x.left && this.here(x),
      }),
      invited: s.invited,
      startIn: s.phase === 'starting' ? s.startAt - now : 0,
      left: playing && s.deadline ? s.deadline - now : 0,
      match: s.match ? matchView(s.match, seat, s.rules.counts) : null,
      last: s.last,
    });
  }
}
