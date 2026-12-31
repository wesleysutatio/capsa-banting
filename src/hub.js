// The Hub keeps accounts, friendships, who is online, and table invitations.
// There is one Hub for the whole game.
import { DurableObject } from 'cloudflare:workers';
import { cleanRules } from '../public/shared/engine.js';
import { AVATARS, parse, randomCode, send, sha256 } from './util.js';

const INVITE_MS = 10 * 60 * 1000;
const ASK_AGAIN_MS = 8000; // pause between two join requests to the same friend
const NAME_RE = /^(?=.*\p{L})[\p{L}\p{N}](?:[\p{L}\p{N} _.-]{0,12}[\p{L}\p{N}])$/u;

export class Hub extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.sql = ctx.storage.sql;
    this.sql.exec(`
      CREATE TABLE IF NOT EXISTS users(id INTEGER PRIMARY KEY, name TEXT NOT NULL, key TEXT NOT NULL UNIQUE,
        avatar TEXT NOT NULL, hash TEXT NOT NULL UNIQUE, room TEXT, created INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS friends(a INTEGER, b INTEGER, PRIMARY KEY(a, b)) WITHOUT ROWID;
      CREATE TABLE IF NOT EXISTS requests(src INTEGER, dst INTEGER, PRIMARY KEY(src, dst)) WITHOUT ROWID;
      CREATE TABLE IF NOT EXISTS invites(dst INTEGER, room TEXT, src INTEGER, at INTEGER, PRIMARY KEY(dst, room)) WITHOUT ROWID;
      CREATE TABLE IF NOT EXISTS tables(code TEXT PRIMARY KEY, free INTEGER NOT NULL) WITHOUT ROWID;
      CREATE TABLE IF NOT EXISTS asks(src INTEGER, dst INTEGER, room TEXT, at INTEGER, PRIMARY KEY(src, dst)) WITHOUT ROWID;
      CREATE TABLE IF NOT EXISTS bots(code TEXT PRIMARY KEY, n INTEGER NOT NULL, playing INTEGER NOT NULL) WITHOUT ROWID;
      CREATE TABLE IF NOT EXISTS waits(id INTEGER PRIMARY KEY, room TEXT NOT NULL, src INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS plays(id INTEGER PRIMARY KEY, at INTEGER NOT NULL);
      CREATE INDEX IF NOT EXISTS req_dst ON requests(dst);
    `);
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair('ping', 'pong'));
  }

  fetch(request) {
    const { 0: client, 1: server } = new WebSocketPair();
    this.ctx.acceptWebSocket(server);
    server.serializeAttachment({ uid: 0, ip: request.headers.get('CF-Connecting-IP') || 'local', made: 0 });
    return new Response(null, { status: 101, webSocket: client });
  }

  // ---- lookups

  one(q, ...args) { return this.sql.exec(q, ...args).toArray()[0] || null; }
  user(id) { return this.one('SELECT id, name, avatar, room FROM users WHERE id = ?', id); }
  friendIds(id) { return this.sql.exec('SELECT b FROM friends WHERE a = ?', id).toArray().map((r) => r.b); }
  // Empty seats at a table that can still be joined.
  free(room) { return (room && this.one('SELECT free FROM tables WHERE code = ?', room)?.free) || 0; }
  // Seats held by bots, which make room for a friend. `playing`: only after the current match.
  bots(room) { return (room && this.one('SELECT n, playing FROM bots WHERE code = ?', room)) || { n: 0, playing: 0 }; }
  room(code) { return this.env.ROOM.get(this.env.ROOM.idFromName(code)); }
  isFriend(a, b) { return !!this.one('SELECT 1 AS x FROM friends WHERE a = ? AND b = ?', a, b); }
  sockets(uid) {
    return this.ctx.getWebSockets().filter((w) => w.deserializeAttachment()?.uid === uid && w.readyState === 1);
  }
  push(uid, msg) { for (const w of this.sockets(uid)) send(w, msg); }

  online() {
    const now = Date.now();
    const set = new Set();
    for (const w of this.ctx.getWebSockets()) {
      const a = w.deserializeAttachment();
      if (!a?.uid || w.readyState !== 1) continue;
      const last = Math.max(a.at || 0, this.ctx.getWebSocketAutoResponseTimestamp(w)?.getTime() || 0);
      if (now - last < 70000) set.add(a.uid);
    }
    return set;
  }

  social(uid) {
    const on = this.online();
    const mine = this.user(uid).room;
    const row = (id) => { const { room, ...u } = this.user(id); return { ...u, online: on.has(id), playing: !!room }; };
    const now = Date.now();
    // Friends also see whether there is a seat for them at your table, and how long ago you played.
    const pal = (id) => {
      const { room } = this.user(id);
      const at = this.one('SELECT at FROM plays WHERE id = ?', id)?.at;
      const open = on.has(id) && room !== mine;
      return { ...row(id), free: open ? this.free(room) : 0, bots: open ? this.bots(room).n : 0, played: at ? Math.max(0, now - at) : null };
    };
    this.sql.exec('DELETE FROM invites WHERE at < ?', now - INVITE_MS);
    this.sql.exec('DELETE FROM asks WHERE at < ?', now - INVITE_MS);
    // What saying yes to a join request means right now: an empty seat, a bot leaving, or a bot leaving after the match.
    const seat = this.free(mine) ? 'free' : this.bots(mine).playing ? 'next' : 'bot';
    const wait = this.one('SELECT src FROM waits WHERE id = ?', uid);
    return {
      t: 'social',
      friends: this.friendIds(uid).map(pal)
        .sort((a, b) => b.online - a.online || a.name.localeCompare(b.name)),
      requests: this.sql.exec('SELECT src FROM requests WHERE dst = ?', uid).toArray().map((r) => row(r.src)),
      sent: this.sql.exec('SELECT dst FROM requests WHERE src = ?', uid).toArray().map((r) => row(r.dst)),
      invites: this.sql.exec('SELECT room, src FROM invites WHERE dst = ? ORDER BY at DESC', uid).toArray()
        .map((r) => ({ room: r.room, from: row(r.src) })),
      asks: this.sql.exec('SELECT src FROM asks WHERE dst = ? AND room = ? ORDER BY at', uid, mine).toArray().map((r) => ({ ...row(r.src), seat })),
      next: wait && { id: wait.src, name: this.user(wait.src).name }, // whose table has a seat for you after this match
      asked: this.sql.exec('SELECT dst FROM asks WHERE src = ?', uid).toArray().map((r) => r.dst),
      room: mine,
    };
  }

  refresh(...uids) {
    for (const uid of new Set(uids)) if (this.sockets(uid).length) this.push(uid, this.social(uid));
  }

  // ---- messages from players

  async webSocketMessage(ws, raw) {
    const m = parse(raw);
    if (!m) return;
    const at = ws.deserializeAttachment();
    const fail = (text) => send(ws, { t: 'error', re: m.t, text });
    try {
      if (!at.uid) {
        if (m.t === 'register') return await this.register(ws, at, m, fail);
        if (m.t === 'hello' || m.t === 'recover') return await this.login(ws, at, m, fail);
        return fail('Please sign in first.');
      }
      const uid = at.uid;
      switch (m.t) {
        case 'social': return this.refresh(uid);
        case 'played': return m.ago >= 0 && m.ago < 1e12 ? this.played([uid], +m.ago) : undefined; // Singleplayer
        case 'profile': return this.profile(uid, m, fail);
        case 'add': return this.addFriend(uid, String(m.who || ''), ws, fail);
        case 'accept': return this.accept(uid, m.id | 0);
        case 'reject': {
          this.sql.exec('DELETE FROM requests WHERE (src = ? AND dst = ?) OR (src = ? AND dst = ?)', m.id | 0, uid, uid, m.id | 0);
          return this.refresh(uid, m.id | 0);
        }
        case 'unfriend': {
          this.sql.exec('DELETE FROM friends WHERE (a = ? AND b = ?) OR (a = ? AND b = ?)', uid, m.id | 0, m.id | 0, uid);
          this.dropAsks('(src = ? AND dst = ?) OR (src = ? AND dst = ?)', uid, m.id | 0, m.id | 0, uid);
          return this.refresh(uid, m.id | 0);
        }
        case 'ask': return this.ask(uid, m.id | 0, fail);
        case 'unask': return this.dropAsks('src = ? AND dst = ?', uid, m.id | 0);
        case 'unwait': return await this.unwait(uid);
        case 'refuse': return this.refuse(uid, m.id | 0);
        case 'create': return await this.createRoom(uid, m, ws, fail);
        case 'invite': return await this.invite(uid, m.id | 0, fail);
        case 'uninvite': return await this.uninvite(uid, m.id | 0);
        case 'decline': return await this.decline(uid, String(m.room || ''));
        default: return undefined;
      }
    } catch (e) {
      console.error('hub', m.t, e);
      return fail('Something went wrong. Please try again.');
    }
  }

  cleanName(raw) {
    const name = String(raw || '').normalize('NFKC').replace(/\s+/g, ' ').trim();
    return NAME_RE.test(name) ? name : null;
  }

  async register(ws, at, m, fail) {
    const name = this.cleanName(m.name);
    if (!name) return fail('Use 2 to 14 letters or numbers.');
    const key = name.toLowerCase();
    if (this.one('SELECT 1 AS x FROM users WHERE key = ?', key)) return fail('That name is taken. Try another one.');
    // A light brake on mass sign-ups from one address.
    this.signups ||= new Map();
    const recent = (this.signups.get(at.ip) || []).filter((t) => Date.now() - t < 3600000);
    if (recent.length >= 20) return fail('Too many new players from this network. Try again later.');
    const token = randomCode(16);
    const hash = await sha256(token);
    let id;
    do { id = 1000 + (crypto.getRandomValues(new Uint32Array(1))[0] % 9000) * (this.size() > 4000 ? 97 : 1); } while (this.user(id));
    // The name may have been taken while we were hashing.
    if (this.one('SELECT 1 AS x FROM users WHERE key = ?', key)) return fail('That name is taken. Try another one.');
    this.signups.set(at.ip, [...recent, Date.now()]);
    this.sql.exec('INSERT INTO users(id, name, key, avatar, hash, created) VALUES (?, ?, ?, ?, ?, ?)',
      id, name, key, AVATARS.includes(m.avatar) ? m.avatar : 'cat', hash, Date.now());
    return this.enter(ws, at, id, token);
  }

  size() { return this.one('SELECT COUNT(*) AS n FROM users').n; }

  async login(ws, at, m, fail) {
    const token = String(m.token || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
    const row = token.length === 16 && this.one('SELECT id FROM users WHERE hash = ?', await sha256(token));
    if (!row) {
      return m.t === 'hello' ? send(ws, { t: 'unknown' }) : fail('That code does not match any player.');
    }
    return this.enter(ws, at, row.id, token);
  }

  enter(ws, at, uid, token) {
    ws.serializeAttachment({ ...at, uid, at: Date.now() });
    const { room, ...me } = this.user(uid);
    send(ws, { t: 'welcome', me: { ...me, token } });
    send(ws, this.social(uid));
    this.refresh(...this.friendIds(uid));
  }

  async profile(uid, m, fail) {
    const name = this.cleanName(m.name);
    if (!name) return fail('Use 2 to 14 letters or numbers.');
    const key = name.toLowerCase();
    if (this.one('SELECT 1 AS x FROM users WHERE key = ? AND id <> ?', key, uid)) return fail('That name is taken. Try another one.');
    this.sql.exec('UPDATE users SET name = ?, key = ?, avatar = ? WHERE id = ?',
      name, key, AVATARS.includes(m.avatar) ? m.avatar : 'cat', uid);
    const { room, ...me } = this.user(uid);
    this.push(uid, { t: 'me', me });
    return this.refresh(...this.friendIds(uid));
  }

  addFriend(uid, who, ws, fail) {
    const text = who.normalize('NFKC').replace(/\s+/g, ' ').trim();
    const id = text.match(/^#?(\d{4,7})$/);
    const u = (id && this.user(+id[1])) || this.one('SELECT id, name FROM users WHERE key = ?', text.toLowerCase());
    if (!u) return fail('No player with that name or ID.');
    if (u.id === uid) return fail('That is you!');
    if (this.isFriend(uid, u.id)) return fail(`You and ${u.name} are already friends.`);
    if (this.one('SELECT 1 AS x FROM requests WHERE src = ? AND dst = ?', u.id, uid)) return this.accept(uid, u.id);
    this.sql.exec('INSERT OR IGNORE INTO requests(src, dst) VALUES (?, ?)', uid, u.id);
    send(ws, { t: 'note', text: `Friend request sent to ${u.name}.` });
    this.push(u.id, { t: 'note', text: `${this.user(uid).name} wants to be your friend.`, ping: true });
    return this.refresh(uid, u.id);
  }

  accept(uid, other) {
    if (!this.one('SELECT 1 AS x FROM requests WHERE src = ? AND dst = ?', other, uid)) return;
    this.befriend(uid, other);
    this.push(other, { t: 'note', text: `${this.user(uid).name} accepted your friend request.`, ping: true });
  }

  // Also called by a Room when somebody joins through the host's invite link.
  befriend(a, b) {
    if (a === b || !this.user(a) || !this.user(b)) return;
    this.sql.exec('DELETE FROM requests WHERE (src = ? AND dst = ?) OR (src = ? AND dst = ?)', a, b, b, a);
    this.sql.exec('INSERT OR IGNORE INTO friends(a, b) VALUES (?, ?), (?, ?)', a, b, b, a);
    this.refresh(a, b);
  }

  async createRoom(uid, m, ws, fail) {
    const n = [2, 3, 4].includes(m.n) ? m.n : 0;
    if (!n) return fail('Choose 2, 3 or 4 players.');
    const code = randomCode(8);
    await this.room(code).create(code, uid, n, cleanRules(m.rules));
    return send(ws, { t: 'room', code });
  }

  async invite(uid, friend, fail) {
    const me = this.user(uid);
    if (!me.room) return fail('Open a table first.');
    if (!this.isFriend(uid, friend)) return fail('You can only invite your friends.');
    const u = this.user(friend);
    // Saying yes to a join request is an invitation that the other side has already accepted.
    const asked = !!this.one('SELECT 1 AS x FROM asks WHERE src = ? AND dst = ? AND room = ?', friend, uid, me.room);
    const ok = await this.room(me.room).invited(uid, { id: u.id, name: u.name, avatar: u.avatar }, asked);
    if (!ok) return fail('This table has no empty seat.');
    if (ok === 'next') {
      await this.waits(friend, me.room, uid);
      this.push(friend, { t: 'note', text: `${me.name} said yes! You join when this round is over.`, ping: true });
      return undefined;
    }
    this.sql.exec('INSERT OR REPLACE INTO invites(dst, room, src, at) VALUES (?, ?, ?, ?)', friend, me.room, uid, Date.now());
    this.push(friend, { t: 'invite', room: me.room, asked, from: { id: me.id, name: me.name, avatar: me.avatar } });
    this.dropAsks('src = ?', friend);
    return this.refresh(friend, uid);
  }

  async uninvite(uid, friend) {
    const { room } = this.user(uid);
    if (!room) return;
    if (await this.room(room).uninvited(uid, friend)) {
      this.sql.exec('DELETE FROM invites WHERE dst = ? AND room = ?', friend, room);
      this.push(friend, { t: 'uninvited', room });
    }
    this.refresh(friend, uid);
  }

  // ---- asking to join a friend's table

  ask(uid, friend, fail) {
    if (!this.isFriend(uid, friend)) return fail('You can only join tables of your friends.');
    const me = this.user(uid);
    const u = this.user(friend);
    if (u.room && u.room === me.room) return fail('You are already at that table.');
    if (u.room && this.one('SELECT 1 AS x FROM waits WHERE id = ? AND room = ?', uid, u.room)) return fail('You already have a seat in the next round.');
    if (!(this.free(u.room) || this.bots(u.room).n) || !this.online().has(friend)) return fail(`${u.name}'s table has no empty seat right now.`);
    const now = Date.now();
    this.asked ||= new Map();
    const key = `${uid}:${friend}`;
    if (now - (this.asked.get(key) || 0) < ASK_AGAIN_MS) return fail('Please wait a moment before you ask again.');
    this.asked.set(key, now);
    this.sql.exec('INSERT OR REPLACE INTO asks(src, dst, room, at) VALUES (?, ?, ?, ?)', uid, friend, u.room, now);
    return this.refresh(uid, friend);
  }

  refuse(uid, other) {
    if (!this.one('SELECT 1 AS x FROM asks WHERE src = ? AND dst = ?', other, uid)) return;
    this.dropAsks('src = ? AND dst = ?', other, uid);
    this.push(other, { t: 'note', text: `${this.user(uid).name} can't let you in right now.` });
  }

  // Removes join requests and tells everyone involved.
  dropAsks(where, ...args) {
    const gone = this.sql.exec(`SELECT src, dst FROM asks WHERE ${where}`, ...args).toArray();
    if (!gone.length) return;
    this.sql.exec(`DELETE FROM asks WHERE ${where}`, ...args);
    this.refresh(...gone.flatMap((r) => [r.src, r.dst]));
  }

  // ---- waiting for the next round, when a bot leaves its seat to you

  async waits(uid, room, src) {
    const old = this.one('SELECT room FROM waits WHERE id = ?', uid)?.room;
    this.sql.exec('INSERT OR REPLACE INTO waits(id, room, src) VALUES (?, ?, ?)', uid, room, src);
    this.sql.exec('DELETE FROM invites WHERE dst = ? AND room = ?', uid, room);
    this.dropAsks('src = ?', uid);
    this.refresh(uid);
    if (old && old !== room) await this.room(old).unreserve(uid);
  }

  async unwait(uid) {
    const w = this.one('SELECT room FROM waits WHERE id = ?', uid);
    if (!w) return;
    this.sql.exec('DELETE FROM waits WHERE id = ?', uid);
    this.refresh(uid);
    await this.room(w.room).unreserve(uid);
  }

  // The match is over: which of the waiting players can come right now?
  reachable(uids, room) {
    const on = this.online();
    const waiting = uids.filter((id) => this.one('SELECT 1 AS x FROM waits WHERE id = ? AND room = ?', id, room));
    for (const id of waiting) this.sql.exec('DELETE FROM waits WHERE id = ?', id);
    this.refresh(...waiting);
    return waiting.filter((id) => on.has(id));
  }

  // Their seats are empty now, so bring them in. `list` holds [player, who let them in].
  callIn(list, room) {
    for (const [uid, src] of list) {
      const { room: at, ...from } = this.user(src);
      this.sql.exec('INSERT OR REPLACE INTO invites(dst, room, src, at) VALUES (?, ?, ?, ?)', uid, room, src, Date.now());
      this.push(uid, { t: 'invite', room, asked: true, from });
      this.refresh(uid);
    }
  }

  // A Room reports how many seats can still be taken, and how many bots could make room.
  tableFree(code, free, bots, playing) {
    this.sql.exec('INSERT OR REPLACE INTO tables(code, free) VALUES (?, ?)', code, free);
    this.sql.exec('INSERT OR REPLACE INTO bots(code, n, playing) VALUES (?, ?, ?)', code, bots, +playing);
    if (!free && !bots) this.dropAsks('room = ?', code);
    const seated = this.sql.exec('SELECT id FROM users WHERE room = ?', code).toArray();
    this.refresh(...seated.flatMap((r) => [r.id, ...this.friendIds(r.id)]));
  }

  async decline(uid, room) {
    if (!this.one('SELECT 1 AS x FROM invites WHERE dst = ? AND room = ?', uid, room)) return;
    this.sql.exec('DELETE FROM invites WHERE dst = ? AND room = ?', uid, room);
    await this.room(room).declined(uid);
    this.refresh(uid);
  }

  // ---- called by Rooms

  // Remembers when these players last played. A later time always wins.
  played(uids, ago = 0) {
    for (const uid of uids) {
      this.sql.exec('INSERT INTO plays(id, at) VALUES (?, ?) ON CONFLICT(id) DO UPDATE SET at = MAX(at, excluded.at)', uid, Math.floor(Date.now() - ago));
    }
  }

  async verify(token) {
    if (typeof token !== 'string' || token.length !== 16) return null;
    const row = this.one('SELECT id, name, avatar FROM users WHERE hash = ?', await sha256(token));
    return row;
  }

  // Remembers where a player is sitting so they can return after closing the app.
  async seated(uid, room) {
    const u = this.user(uid);
    if (!u) return;
    if (u.room !== room) {
      this.sql.exec('UPDATE users SET room = ? WHERE id = ?', room, uid);
      if (u.room) await this.room(u.room).drop(uid);
    }
    this.sql.exec('DELETE FROM invites WHERE dst = ? AND room = ?', uid, room);
    this.dropAsks('src = ? OR (dst = ? AND room <> ?)', uid, uid, room);
    await this.unwait(uid);
    this.refresh(uid, ...this.friendIds(uid));
  }

  unseated(uid, room) {
    if (this.user(uid)?.room !== room) return;
    this.sql.exec('UPDATE users SET room = NULL WHERE id = ?', uid);
    this.dropAsks('dst = ?', uid);
    this.refresh(uid, ...this.friendIds(uid));
  }

  roomClosed(room) {
    const uids = this.sql.exec('SELECT id FROM users WHERE room = ?', room).toArray().map((r) => r.id);
    const guests = this.sql.exec('SELECT dst FROM invites WHERE room = ?', room).toArray().map((r) => r.dst);
    this.sql.exec('UPDATE users SET room = NULL WHERE room = ?', room);
    this.sql.exec('DELETE FROM invites WHERE room = ?', room);
    this.sql.exec('DELETE FROM tables WHERE code = ?', room);
    this.sql.exec('DELETE FROM bots WHERE code = ?', room);
    const waiting = this.sql.exec('SELECT id FROM waits WHERE room = ?', room).toArray().map((r) => r.id);
    this.sql.exec('DELETE FROM waits WHERE room = ?', room);
    for (const id of waiting) this.push(id, { t: 'note', text: 'The table you were waiting for has closed.' });
    this.dropAsks('room = ?', room);
    this.refresh(...uids, ...guests, ...waiting);
  }

  webSocketClose(ws) { this.gone(ws); }
  webSocketError(ws) { this.gone(ws); }
  gone(ws) {
    const uid = ws.deserializeAttachment()?.uid;
    ws.serializeAttachment({ uid: 0 });
    try { ws.close(1000); } catch { /* already closed */ }
    if (uid) this.refresh(...this.friendIds(uid));
  }
}
