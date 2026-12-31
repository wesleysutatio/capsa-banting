// End-to-end check of the server. Start it first: npx wrangler dev --port 8787
// Then: node test/online.mjs [ws://localhost:8787]
import assert from 'node:assert/strict';
import { legalPlays } from '../public/shared/match.js';

const BASE = process.argv[2] || 'ws://localhost:8787';
const uniq = Date.now().toString(36).slice(-5);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

class Sock {
  constructor(path) {
    this.log = [];
    this.wait = [];
    this.ws = new WebSocket(BASE + path);
    this.ready = new Promise((r) => { this.ws.onopen = r; });
    this.ping = setInterval(() => this.ws.readyState === 1 && this.ws.send('ping'), 3000);
    this.ws.onclose = () => clearInterval(this.ping);
    this.ws.onmessage = (e) => {
      if (e.data === 'pong') return;
      const m = JSON.parse(e.data);
      this.log.push(m);
      if (m.t === 'state') this.state = m;
      if (m.t === 'social') this.social = m;
      this.onmsg?.(m);
      this.wait = this.wait.filter((w) => !(w.ok(m) && (w.done(m), true)));
    };
  }
  async send(m) { await this.ready; this.ws.send(JSON.stringify(m)); }
  next(ok, ms = 8000) {
    const at = new Error().stack.split('\n').slice(2, 5).join(' ').replace(/file:\S*\//g, '');
    return new Promise((done, bad) => {
      const t = setTimeout(() => bad(new Error('timeout waiting for ' + ok + ' ' + at)), ms);
      this.wait.push({ ok, done: (m) => { clearTimeout(t); done(m); } });
    });
  }
  async ask(m, ok) { const p = this.next(ok); await this.send(m); return p; }
  close() { clearInterval(this.ping); this.ws.close(); }
}
const type = (t) => (m) => m.t === t;

async function player(name) {
  const h = new Sock('/ws/hub');
  const m = await h.ask({ t: 'register', name, avatar: 'fox' }, (x) => x.t === 'welcome' || x.t === 'error');
  // The Hub allows 20 sign-ups an hour per network; restart wrangler dev to reset it.
  if (m.t === 'error') throw new Error(`could not register ${name}: ${m.text}`);
  const { me } = m;
  return Object.assign(h, { me });
}
async function sit(p, code) {
  p.room = new Sock('/ws/room/' + code);
  await p.room.ask({ t: 'hello', token: p.me.token }, (m) => m.t === 'state' || m.t === 'closed');
  return p.room;
}
const legal = (st) => legalPlays({ ...st.match, hands: { [st.me]: st.match.hand } }, st.me);
function auto(r, stop = () => false) {
  const act = () => {
    const st = r.state;
    if (st.phase !== 'playing' || st.match.turn !== st.me || stop(st)) return;
    const l = legal(st);
    r.send(l.length ? { t: 'play', cards: l[0].cards } : { t: 'pass' });
  };
  r.onmsg = (m) => m.t === 'state' && act();
  act();
}
const step = (s) => console.log('ok  ' + s);

const tests = {
  async accounts() {
    const a = await player('Ani ' + uniq);
    const dup = await new Sock('/ws/hub').ask({ t: 'register', name: 'ANI ' + uniq }, type('error'));
    assert.match(dup.text, /taken/);
    for (const bad of ['x', '1234', '<b>hi</b>', 'a'.repeat(20)]) {
      assert.match((await new Sock('/ws/hub').ask({ t: 'register', name: bad }, type('error'))).text, /2 to 14/);
    }
    const again = await new Sock('/ws/hub').ask({ t: 'recover', token: a.me.token.replace(/(.{4})/g, '$1-').toLowerCase() }, type('welcome'));
    assert.equal(again.me.id, a.me.id);
    await new Sock('/ws/hub').ask({ t: 'hello', token: 'AAAAAAAAAAAAAAAA' }, type('unknown'));
    step('unique names, IDs and recovery codes');
  },

  async fullMatch() {
    const ps = await Promise.all(['Bo', 'Ci', 'Di', 'Ed'].map((n) => player(n + ' ' + uniq)));
    const [a, b, c, d] = ps;
    const { code } = await a.ask({ t: 'create', n: 4, rules: { timer: 10, triple: false } }, type('room'));
    const ra = await sit(a, code);
    assert.match((await a.ask({ t: 'invite', id: b.me.id }, type('error'))).text, /only invite your friends/);
    const got = b.next((m) => m.t === 'social' && m.requests.length);
    await a.send({ t: 'add', who: '#' + b.me.id });
    await got;
    await a.ask({ t: 'add', who: b.me.name }, type('note'));
    const pal = a.next((m) => m.t === 'social' && m.friends.length === 1);
    await b.send({ t: 'accept', id: a.me.id });
    await pal;
    const inv = b.next(type('invite'));
    await a.send({ t: 'invite', id: b.me.id });
    assert.equal((await inv).room, code);
    step('friend request, accept and invite');

    if (!ra.state.invited.length) await ra.next((m) => m.t === 'state' && m.invited.length);
    assert.equal(ra.state.invited[0].by, a.me.id);
    await c.send({ t: 'uninvite', id: b.me.id }); // a stranger can't
    const calledOff = b.next(type('uninvited'));
    const open = ra.next((m) => m.t === 'state' && !m.invited.length);
    const none = b.next((m) => m.t === 'social' && !m.invites.length);
    await sleep(300);
    assert.equal(ra.state.invited.length, 1);
    await a.send({ t: 'uninvite', id: b.me.id });
    assert.equal((await calledOff).room, code);
    await Promise.all([open, none]);
    const again = b.next(type('invite'));
    await a.send({ t: 'invite', id: b.me.id });
    await again;
    step('an invitation can be taken back and sent again');

    const pal2 = c.next((m) => m.t === 'social' && m.friends.length === 1);
    await sit(b, code);
    await sit(c, code);
    await pal2;
    step('joining by link makes you friends with the host');
    const started = Promise.all(ps.slice(0, 3).map((p) => p.room.next((m) => m.phase === 'playing')));
    await sit(d, code);
    await started;
    await sleep(100);
    const bo = (await a.ask({ t: 'social' }, type('social'))).friends.find((u) => u.id === b.me.id);
    assert.ok(bo.played >= 0 && bo.played < 5000, 'last played: ' + bo.played);
    const hands = ps.map((p) => p.room.state.match.hand);
    assert.equal(new Set(hands.flat()).size, 52);
    for (const p of ps) {
      assert.equal(p.room.state.match.hand.length, 13);
      assert.equal(p.room.state.match.hands, undefined);
      assert.equal(p.room.state.match.leftover, null);
    }
    step('starts by itself, 13 cards each, nobody can see another hand');

    const other = await player('Fi ' + uniq);
    assert.equal((await sit(other, code)).log.at(-1).t, 'closed');
    const turn = ps.find((p) => p.room.state.match.turn !== p.room.state.me);
    assert.match((await turn.room.ask({ t: 'play', cards: [turn.room.state.match.hand[0]] }, type('error'))).text, /not your turn/);
    await b.room.send({ t: 'rules', rules: { bomb: false } });
    const pend = await ra.ask({ t: 'rules', rules: { timer: 20, bomb: false, reveal: true } }, (m) => m.t === 'state' && m.pending);
    assert.equal(pend.rules.bomb, true);
    assert.equal(pend.pending.bomb, false);
    const heard = d.room.next(type('chat'));
    await a.room.send({ t: 'chat', text: '  hello <b>all</b> ' });
    assert.equal((await heard).line.text, 'hello <b>all</b>');
    step('only the host changes rules, and only for the next game; chat works');

    const over = Promise.all(ps.map((p) => p.room.next((m) => m.t === 'state' && m.last && m.phase === 'lobby', 30000)));
    ps.forEach((p) => auto(p.room));
    const [end] = await over;
    assert.ok(ps.every((p) => p.room.log.every((m) => !m.match?.open)), 'rule off: no open hands');
    assert.equal(end.last.places.length, 4);
    assert.equal(typeof end.last.low, 'boolean');
    assert.equal(end.last.places.slice(0, 3).every((x) => !x.left.length), true);
    assert.ok(end.last.places[3].left.length);
    assert.equal(end.rules.bomb, false);
    assert.equal(end.pending, null);
    step('match plays to 4th place and the new rules are active');

    ps.forEach((p) => { p.room.onmsg = null; });
    const re = Promise.all(ps.map((p) => p.room.next((m) => m.phase === 'playing')));
    for (const p of ps) await p.room.send({ t: 'again' });
    await re;
    step('Play again starts a new match at the same table');

    const from = ps.map((p) => p.room.log.length - 1);
    const over2 = Promise.all(ps.map((p) => p.room.next((m) => m.t === 'state' && m.last && m.phase === 'lobby', 30000)));
    ps.forEach((p) => auto(p.room));
    await over2;
    let watched = 0;
    ps.forEach((p, i) => p.room.log.slice(from[i]).forEach(({ match: m }) => {
      if (!m || m.over) return;
      assert.equal(!!m.open, m.places.includes(m.me), 'only players who are out see the other hands');
      assert.equal(m.leftover, null);
      if (m.open) { watched++; assert.deepEqual(m.open.map((h) => h.length), m.counts); }
    }));
    assert.ok(watched > 3);
    step('Show Opponent Remaining Cards: only for players who have finished');
    ps.forEach((p) => p.room.send({ t: 'leave' }));
    const s = await a.next((m) => m.t === 'social' && !m.room);
    assert.equal(s.room, null);
    [...ps, other].forEach((p) => { p.close(); p.room.close(); });
    step('leaving closes the table');
  },

  async joinRequests() {
    const [a, b, c] = await Promise.all(['Ka', 'La', 'Ma'].map((n) => player(n + ' ' + uniq)));
    const pal = (p, id) => p.social.friends.find((u) => u.id === id);
    const social = (p, ok) => (p.social && ok(p.social) ? p.social : p.next((m) => m.t === 'social' && ok(m)));
    const befriend = async (x, y) => {
      await x.send({ t: 'add', who: y.me.name });
      await social(y, (m) => m.requests.some((u) => u.id === x.me.id));
      await y.send({ t: 'accept', id: x.me.id });
      await social(x, (m) => m.friends.some((u) => u.id === y.me.id));
    };
    assert.match((await b.ask({ t: 'ask', id: a.me.id }, type('error'))).text, /your friends/);
    await befriend(b, a);
    await befriend(c, a);
    assert.match((await b.ask({ t: 'ask', id: a.me.id }, type('error'))).text, /no empty seat/);

    const { code } = await a.ask({ t: 'create', n: 2, rules: { timer: 0 } }, type('room'));
    await sit(a, code);
    await social(b, (m) => m.friends.some((u) => u.id === a.me.id && u.free === 1));
    await b.send({ t: 'ask', id: a.me.id });
    await social(a, (m) => m.asks.some((u) => u.id === b.me.id));
    assert.deepEqual((await social(b, (m) => m.asked.length)).asked, [a.me.id]);
    const no = b.next((m) => m.t === 'note' && /can't let you in/.test(m.text));
    await a.send({ t: 'refuse', id: b.me.id });
    await no;
    await social(b, (m) => !m.asked.length);
    assert.match((await b.ask({ t: 'ask', id: a.me.id }, type('error'))).text, /wait a moment/);
    step('join request: only friends, only with a free seat, can be refused');

    await sleep(8100);
    await b.send({ t: 'ask', id: a.me.id });
    await c.send({ t: 'ask', id: a.me.id });
    await social(a, (m) => m.asks.length === 2);
    const yes = b.next(type('invite'));
    await a.send({ t: 'invite', id: b.me.id });
    const inv = await yes;
    assert.equal(inv.asked, true);
    assert.equal(inv.room, code);
    await social(a, (m) => !m.asks.some((u) => u.id === b.me.id));
    const full = social(c, (m) => !m.asked.length && !m.friends.find((u) => u.id === a.me.id).free);
    await sit(b, inv.room);
    await full;
    await social(a, (m) => !m.asks.length);
    assert.equal(pal(c, a.me.id).playing, true);
    assert.match((await c.ask({ t: 'ask', id: a.me.id }, type('error'))).text, /no empty seat/);
    step('join request: accepted player gets the seat, others are cleared once it is full');
    b.room.send({ t: 'leave' });
    await social(c, (m) => m.friends.find((u) => u.id === a.me.id).free === 1);
    a.room.send({ t: 'leave' });
    await social(c, (m) => !m.friends.find((u) => u.id === a.me.id).playing);
    step('the open seat shows up again when somebody leaves, and goes away with the table');
    [a, b, c].forEach((p) => { p.close(); p.room?.close(); });
  },

  async bots() {
    const [a, b, c, d] = await Promise.all(['Na', 'Oa', 'Pa', 'Qa'].map((n) => player(n + ' ' + uniq)));
    const social = (p, ok) => (p.social && ok(p.social) ? p.social : p.next((m) => m.t === 'social' && ok(m)));
    const state = (p, ok, ms) => (ok(p.room.state) ? p.room.state : p.room.next((m) => m.t === 'state' && ok(m), ms));
    for (const p of [b, c, d]) {
      await p.send({ t: 'add', who: a.me.name });
      await social(a, (m) => m.requests.some((u) => u.id === p.me.id));
      await a.send({ t: 'accept', id: p.me.id });
      await social(p, (m) => m.friends.length === 1);
    }
    const { code } = await a.ask({ t: 'create', n: 3, rules: { timer: 0 } }, type('room'));
    await sit(a, code);
    await a.room.send({ t: 'bot', level: 'genius' }); // no such level
    await a.room.send({ t: 'bot', level: 'insane' });
    await state(a, (m) => m.seats.filter(Boolean).length === 2);
    await a.room.send({ t: 'kick', seat: 1 });
    await state(a, (m) => !m.seats[1]);
    await a.room.send({ t: 'bot', level: 'insane' });
    await a.room.send({ t: 'bot', level: 'easy' });
    const st = await state(a, (m) => m.phase === 'playing');
    assert.deepEqual(st.seats.map((x) => x.bot), [null, 'insane', 'easy']);
    assert.ok(st.seats.every((x) => x.online && !x.ai));
    assert.equal(new Set(st.seats.map((x) => x.name)).size, 3);
    step('bots: the host adds and removes them, and the match starts by itself');

    await social(b, (m) => m.friends[0].bots === 2 && !m.friends[0].free);
    await b.send({ t: 'ask', id: a.me.id });
    assert.equal((await social(a, (m) => m.asks.length)).asks[0].seat, 'next');
    const yes = b.next((m) => m.t === 'note' && /said yes/.test(m.text));
    await a.send({ t: 'invite', id: b.me.id });
    await yes;
    assert.equal((await social(b, (m) => m.next)).next.id, a.me.id);
    assert.equal(a.room.state.phase, 'playing');
    assert.match((await b.ask({ t: 'ask', id: a.me.id }, type('error'))).text, /already have a seat/);
    await sit(c, code); // by link
    assert.match(c.room.log.at(-1).text, /seat in the next one/);
    await social(c, (m) => m.next);
    await social(d, (m) => !m.friends[0].bots);
    assert.match((await d.ask({ t: 'ask', id: a.me.id }, type('error'))).text, /no empty seat/);
    await c.send({ t: 'unwait' });
    await social(c, (m) => !m.next);
    await social(d, (m) => m.friends[0].bots === 1);
    await d.send({ t: 'ask', id: a.me.id });
    await social(a, (m) => m.asks.length);
    await a.send({ t: 'invite', id: d.me.id });
    await social(d, (m) => m.next);
    d.close(); // offline when the match ends, so this bot stays
    step('bots: friends can claim their seats for the next round, change their mind, and no more than there are bots');

    const call = b.next(type('invite'), 60000);
    auto(a.room);
    const inv = await call;
    a.room.onmsg = null;
    assert.equal(inv.asked, true);
    assert.equal(inv.room, code);
    await sit(b, code);
    const after = await state(a, (m) => m.seats.every(Boolean));
    assert.deepEqual(after.seats.map((x) => x.bot), [null, 'insane', null]);
    assert.equal(after.phase, 'lobby');
    assert.ok(a.room.log.some((m) => m.t === 'note' && /not online/.test(m.text)));
    await social(b, (m) => !m.next && m.room === code);
    step('bots: after the match one bot leaves and the new player sits down');

    await c.send({ t: 'ask', id: a.me.id }); // between two matches
    assert.equal((await social(a, (m) => m.asks.length)).asks[0].seat, 'bot');
    const now = c.next(type('invite'));
    await a.send({ t: 'invite', id: c.me.id });
    await now;
    await sit(c, code);
    await a.room.send({ t: 'again' });
    const all = await state(a, (m) => m.phase === 'playing');
    assert.ok(all.seats.every((x) => !x.bot));
    assert.equal(new Set([a, b, c].flatMap((p) => p.room.state.match?.hand || [])).size, 39);
    step('bots: between matches a bot makes room at once, and the next match is only people');
    [a, b, c].forEach((p) => { p.close(); p.room.close(); });
  },

  async timerRunsOut() {
    const [a, b] = await Promise.all(['Gu', 'Hu'].map((n) => player(n + ' ' + uniq)));
    const { code } = await a.ask({ t: 'create', n: 2, rules: { timer: 10 } }, type('room'));
    await sit(a, code);
    const go = a.room.next((m) => m.phase === 'playing');
    await sit(b, code);
    const st = await go;
    const lead = [a, b][st.match.turn];
    assert.ok(st.left > 11000 && st.left <= 12400, 'clock waits for the deal: ' + st.left);
    const t = Date.now();
    const ev = await a.room.next((m) => m.events?.some((e) => e.e === 'play'), 16000);
    assert.equal(ev.events[0].cards[0], lead.room.state === undefined ? -1 : st.match.first);
    assert.ok(Date.now() - t > 11000 && Date.now() - t < 14000);
    assert.ok(!ev.seats.some((x) => x.ai));
    step('timer: an idle leader plays the lowest card, no bot involved');
    // The other player drops out: the bot must step in just before time is up.
    const gone = [a, b][ev.match.turn];
    const stay = gone === a ? b : a;
    gone.room.close();
    const ai = await stay.room.next((m) => m.t === 'state' && m.seats[1 - m.me].ai, 14000);
    assert.ok(ai);
    const back = await sit(gone, code);
    assert.equal(back.state.seats[back.state.me].ai, false);
    step('timer: a bot replaces a disconnected player, who gets the seat back');
    [a, b].forEach((p) => { p.close(); p.room.close(); });
  },

  async noTimer() {
    const [a, b] = await Promise.all(['Iv', 'Jo'].map((n) => player(n + ' ' + uniq)));
    const { code } = await a.ask({ t: 'create', n: 2, rules: { timer: 0, counts: false } }, type('room'));
    await sit(a, code);
    const go = a.room.next((m) => m.phase === 'playing');
    await sit(b, code);
    const st = await go;
    assert.equal(st.left, 0);
    assert.equal(st.match.counts[1 - st.me], null);
    const [cur, wait] = st.match.turn === st.me ? [a, b] : [b, a];
    const n = cur.room.next(type('nudge'));
    await wait.room.send({ t: 'nudge' });
    await n;
    step('timer off: nudge arrives, card counts stay hidden');
    const t = Date.now();
    cur.room.close();
    await wait.room.next((m) => m.t === 'state' && m.seats[1 - m.me].ai, 20000);
    const took = Date.now() - t;
    assert.ok(took > 14000 && took < 18000, 'took ' + took);
    step(`timer off: the bot took over after ${(took / 1000).toFixed(1)}s`);
    const over = wait.room.next((m) => m.t === 'state' && m.last && m.phase === 'lobby', 90000);
    auto(wait.room);
    const end = await over;
    assert.equal(end.seats.filter(Boolean).length, 1);
    step('the bot finishes the match and the empty seat opens up again');
    [a, b].forEach((p) => { p.close(); p.room.close(); });
  },
};

const pick = process.argv[3] ? [process.argv[3]] : Object.keys(tests);
const res = await Promise.allSettled(pick.map((k) => tests[k]()));
res.forEach((r, i) => { if (r.status === 'rejected') { console.error('FAILED', pick[i], r.reason); process.exitCode = 1; } });
if (!process.exitCode) console.log('All online tests passed.');
process.exit();
