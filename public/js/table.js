// The table: lobby, the match itself and the results.
import {
  T, TWO, TYPE_NAMES, allCombos, classify, options, rankValue, RANKS, sortHand,
} from '../shared/engine.js';
import { legalPlays, whyNot } from '../shared/match.js';
import { avatar, cardEl, cardLabel, icon, kawung } from './art.js';
import { sfx } from './audio.js';
import * as fx from './fx.js';
import { LEVELS, chatPanel, ruleChanges, ruleChips, rulesForm, soundPanel } from './panels.js';
import { store } from './store.js';
import {
  $, $$, ask, calm, el, esc, modal, onResize, sleep, toStage, toast, view,
} from './ui.js';

const PLACE = ['1st', '2nd', '3rd', '4th'];
const SHORT = { [T.TRIPLE]: 'Three of a Kind' };
const typeName = (t) => SHORT[t] || TYPE_NAMES[t];

export class TableScreen {
  constructor({ solo, exit, addFriend, changed, uninvite, shareLink }) {
    Object.assign(this, {
      solo, exit, addFriend, changed, uninvite, shareLink, st: null, queue: [], busy: false, lines: [], unread: false,
      order: [], groups: null, sort: store.read('sort', 'rank'), picked: new Set(), cards: new Map(), pile: [], step: null,
    });
    this.el = el(`<div class="tbl">
      <div class="wood"><div class="felt">${kawung()}</div></div>
      <div class="seats"></div><div class="pile"></div>
      <div class="label"></div><div class="middle"></div>
      <div class="low" hidden></div>
      <button class="nudge btn" hidden>Nudge</button>
      <div class="combos" role="group" aria-label="Your combinations"></div>
      <div class="sort seg" role="group" aria-label="Arrange cards"><button data-s="rank" data-quiet>Rank</button><button data-s="suit" data-quiet>Suit</button><button data-s="combos" data-quiet>Combos</button></div>
      <button class="reset" data-quiet aria-label="Reset your cards to rank order">${icon('reset')}<span>Reset</span></button>
      <div class="peeks"></div><div class="watch" hidden></div>
      <div class="glow"></div><div class="hand" aria-label="Your cards"></div>
      <div class="turnpill">Your turn</div>
      <div class="self"></div><div class="picked"></div>
      <button class="btn red pass" data-quiet>PASS</button><button class="btn play" data-quiet>PLAY</button>
      <div class="over"></div>
      <div class="bar"><button class="ico exit" aria-label="Leave the table">${icon('exit')}</button><button class="ico rulesb" aria-label="Rule settings" hidden>${icon('rules')}</button><i></i>
        <button class="newb" hidden>${icon('fresh')}New Game</button><button class="ico chatb" aria-label="Chat" ${solo ? 'hidden' : ''}>${icon('chat')}</button><button class="ico soundb" aria-label="Sound">${icon('sound')}</button></div>
      <div class="offline" hidden>Reconnecting...</div>
    </div>`);
    const q = (s) => $(s, this.el);
    this.ui = Object.fromEntries(['seats', 'pile', 'label', 'middle', 'low', 'nudge', 'combos', 'sort', 'reset', 'peeks', 'watch', 'glow', 'turnpill', 'hand', 'self', 'picked', 'pass', 'play', 'over', 'exit', 'rulesb', 'newb', 'chatb', 'soundb', 'offline', 'wood']
      .map((k) => [k, q('.' + k)]));
    fx.mount(this.el);
    const u = this.ui;
    u.exit.onclick = () => this.leave();
    u.rulesb.onclick = () => this.openRules();
    u.newb.onclick = () => this.newGame();
    u.soundb.onclick = soundPanel;
    u.chatb.onclick = () => this.toggleChat();
    u.pass.onclick = () => this.act('pass');
    u.play.onclick = () => this.act('play');
    u.nudge.onclick = () => { this.ctrl.send({ t: 'nudge' }); u.nudge.disabled = true; setTimeout(() => { u.nudge.disabled = false; }, 3000); };
    u.sort.onclick = (e) => { const b = e.target.closest('[data-s]'); if (b) this.arrange(b.dataset.s, true); };
    u.reset.onclick = () => this.reset();
    u.combos.onclick = (e) => { const b = e.target.closest('[data-t]'); if (b) this.stepCombo(+b.dataset.t); };
    u.seats.onclick = (e) => {
      if (e.target.closest('.plus')) this.addFriend();
      const k = e.target.closest('[data-kick]');
      if (k) this.kick(+k.dataset.kick);
      const un = e.target.closest('[data-uninvite]');
      if (un) this.uninvite(+un.dataset.uninvite);
    };
    this.dragging();
    this.bubbles = new Map();
    this.open = new Map(); // hands you may watch after finishing: seat -> { el, tray, cards, order }
    this.off = onResize(() => this.place());
    this.clock = setInterval(() => this.tick(), 200);
    this.keys = (e) => {
      if (e.target.tagName === 'INPUT' || $('.veil')) return;
      if (e.key === 'Enter' && !u.play.disabled) { e.preventDefault(); u.play.click(); }
      if (e.key.toLowerCase() === 'p' && !u.pass.disabled) u.pass.click();
    };
    window.addEventListener('keydown', this.keys);
    // Pressing anywhere except a button or a card lets go of the selected cards.
    // (pointerup, because iPhones do not send clicks for empty areas)
    this.away = (e) => {
      if (e.button || !this.picked.size || e.target.closest?.('button, input, .hand, .chat, .veil, .knock')) return;
      this.deselect();
    };
    window.addEventListener('pointerup', this.away);
    this.wake = async () => { try { if (!document.hidden) this.lock = await navigator.wakeLock?.request('screen'); } catch { /* battery saver */ } };
    this.wake();
    document.addEventListener('visibilitychange', this.wake);
  }

  destroy() {
    this.gone = true;
    this.off();
    clearInterval(this.clock);
    window.removeEventListener('keydown', this.keys);
    window.removeEventListener('pointerup', this.away);
    document.removeEventListener('visibilitychange', this.wake);
    this.lock?.release?.().catch(() => {});
    this.ctrl?.close(true);
  }

  // ---------------------------------------------------------------- messages

  message(m) {
    if (this.gone) return;
    switch (m.t) {
      case 'state':
        m.at = performance.now();
        this.queue.push(m);
        this.run();
        break;
      case 'chatlog': this.lines = m.lines; break;
      case 'chat': this.heard(m.line); break;
      case 'emote': this.emote(m.seat, m.e); break;
      case 'nudge': this.nudged(m); break;
      case 'note': toast(m.text); break;
      case 'error':
        toast(m.text, { kind: 'bad' });
        if (this.st && !this.running) this.sync({ ...this.st, events: [] });
        break;
      case 'closed': toast(m.text, { ms: 4500 }); this.exit(); break;
      default:
    }
  }

  offline(yes) { this.ui.offline.hidden = !yes; }

  async run() {
    if (this.running) return;
    this.running = true;
    while (this.queue.length && !this.gone) {
      const st = this.queue.shift();
      if (!this.st || document.hidden || this.queue.length > 3) { this.sync(st); continue; }
      try { for (const ev of st.events) await this.animate(ev, st); } catch (e) { console.error(e); }
      if (!this.gone) this.sync(st);
    }
    this.running = false;
  }

  async animate(ev, st) {
    const u = this.ui;
    if (ev.e === 'deal') return this.dealIn(st);
    if (ev.e === 'play') {
      this.stopClock();
      const n = ev.cards.length;
      this.fly(ev.seat, ev.cards, st);
      sfx(n >= 5 ? 'riffle' : 'snap', n >= 5 ? { rate: 1.25, gain: 0.7 } : {});
      if (n > 1) sfx('snap', { delay: 0.22 });
      this.count(ev.seat, -n);
      await sleep(calm.matches ? 120 : 260);
      if (ev.shock) this.ui.label.classList.remove('on'); else this.label(ev.type, ev.seat, st);
      if (ev.type >= T.STRAIGHT && !ev.shock) sfx('shock1', { gain: 0.35, rate: 1.4 });
      const ms = await fx.shock(this.el, ev, this.pile, [view.W / 2, this.g.pileY + this.g.pw * 0.7]);
      if (ms) { await sleep(ms); this.label(ev.type, ev.seat, st); }
      if (ev.flip && this.st.match) { this.st.match.low = ev.low; this.showLow(ev.low); this.frost(); if (this.sort !== 'own') this.arrange(this.sort); }
      await sleep(160);
    } else if (ev.e === 'pass') {
      this.stopClock();
      sfx('pass');
      this.seatEl(ev.seat)?.classList.add('passed');
      this.open.get(ev.seat)?.el.classList.add('passed');
      await sleep(260);
    } else if (ev.e === 'finish') {
      sfx(ev.seat === st.me ? 'win' : 'finish');
      if (ev.seat === st.me) { fx.celebrate(); if (!st.match?.open) toast(`You finished ${PLACE[ev.place - 1]}!`); } else toast(`${st.seats[ev.seat].name} finished ${PLACE[ev.place - 1]}`);
      await sleep(900);
    } else if (ev.e === 'round') {
      await sleep(450);
      this.sweep();
      u.label.classList.remove('on');
      $$('.passed', this.el).forEach((x) => x.classList.remove('passed'));
      await sleep(200);
    } else if (ev.e === 'over') await sleep(900);
    return undefined;
  }

  // ---------------------------------------------------------------- state to screen

  sync(st) {
    const was = this.st;
    this.st = st;
    this.busy = false;
    this.sent = null;
    const { match } = st;
    this.el.dataset.phase = st.phase;
    this.el.classList.toggle('playing', !!match);
    this.ui.newb.hidden = !(this.solo && match && !match.over);
    this.ui.rulesb.hidden = !(st.host && (match || (st.last && !this.solo)));
    // The table makes room for the open hands, so the seats glide to their new spots.
    const open = match?.open || (match?.over && this.open.size ? match.leftover : null);
    const spots = open && !this.watching && was?.match ? new Map($$('.seat', this.el).map((s) => [s.dataset.seat, [parseFloat(s.style.left), parseFloat(s.style.top)]])) : null;
    this.watch(open);
    this.seats();
    this.place();
    if (spots && !calm.matches) {
      for (const s of $$('.seat', this.el)) {
        const [x, y] = spots.get(s.dataset.seat) || [];
        const [dx, dy] = [x - parseFloat(s.style.left), y - parseFloat(s.style.top)];
        if (dx || dy) s.animate([{ translate: `${dx}px ${dy}px` }, { translate: '0px 0px' }], { duration: 450, easing: 'cubic-bezier(.2,.9,.3,1)' });
      }
    }
    if (match) {
      this.middle('');
      this.setHand(match.hand);
      const same = match.table && this.pileKey === match.table.cards.join();
      if (!match.table) this.sweep();
      else if (!same) this.fly(match.table.by, match.table.cards, st, true);
      if (match.table) this.label(match.table.type, match.table.by, st); else this.ui.label.classList.remove('on');
      this.showLow(match.low);
      this.legal = match.turn === match.me ? legalPlays(this.asMatch(match), match.me) : null;
      this.keepPicks(match.turn === match.me && was?.match?.turn !== match.me);
      this.startClock();
      if (match.turn === match.me && (!was?.match || was.match.turn !== match.me || st.events.length)) this.myTurn();
      this.lead();
    } else {
      this.setHand([]);
      this.sweep();
      this.showLow(false);
      this.ui.label.classList.remove('on');
      this.stopClock();
      this.legal = null;
      this.lobby();
    }
    this.results();
    this.place();
    this.controls();
    this.changed?.();
  }

  // ---------------------------------------------------------------- watching after you finish

  // `hands` are the cards of everyone still playing, or null when you may not see them.
  watch(hands) {
    const { st } = this;
    const m = st.match;
    this.watching = !!hands;
    this.el.classList.toggle('watching', this.watching);
    this.ui.watch.hidden = !hands;
    for (const [seat, h] of this.open) if (!hands?.[seat]?.length) { h.el.remove(); this.open.delete(seat); }
    if (!hands) { this.ui.watch.innerHTML = ''; return; }
    const place = m.places.indexOf(st.me);
    const html = `<span class="face">${avatar(st.seats[st.me].avatar)}</span><div><b>You finished ${PLACE[place]}</b><small>${icon('eye')}Watching everyone's cards</small></div>`;
    if (this.watchHtml !== html || !this.ui.watch.innerHTML) { this.watchHtml = html; this.ui.watch.innerHTML = html; }
    let fresh = 0;
    hands.forEach((hand, seat) => {
      if (seat === st.me || !hand.length) return;
      let h = this.open.get(seat);
      if (!h) {
        const box = el('<div class="peek" role="img"><i class="tray"></i></div>');
        this.ui.peeks.append(box);
        h = { el: box, tray: $('.tray', box), cards: new Map(), order: [] };
        this.open.set(seat, h);
        fresh++;
      }
      [h.order] = sortHand(hand, 'rank', m.low, st.rules);
      for (const [c, d] of h.cards) if (!hand.includes(c)) { d.remove(); h.cards.delete(c); }
      for (const c of h.order) {
        if (!h.cards.has(c)) { const d = cardEl(c); h.cards.set(c, d); h.el.append(d); }
        h.cards.get(c).classList.toggle('ice', c >> 2 === TWO && m.low);
      }
      h.el.classList.toggle('passed', m.passed[seat]);
      h.el.setAttribute('aria-label', `${st.seats[seat].name} has ${h.order.map(cardLabel).join(', ')}`);
    });
    if (fresh) sfx('riffle', { gain: 0.8 });
  }

  // Each open hand lies next to its player, as large as the free space allows.
  placeOpen() {
    const { W, land } = view;
    const { g } = this;
    if (!this.watching) return;
    const mid = g.pw * 1.98 + 26; // half of a five-card pile, plus some air
    for (const [seat, h] of this.open) {
      const s = this.seatEl(seat);
      const spot = this.spot(seat);
      const n = h.order.length;
      const w = g.ow;
      const top = parseFloat(s.style.top);
      const [x0, x1] = spot === 'top' ? (land ? [W / 2 - Math.max(150, W * 0.19), W / 2 + Math.max(150, W * 0.19)] : [16, W - 16])
        : spot === 'left' ? (land ? [18, W / 2 - mid] : [122, W - 18]) : land ? [W / 2 + mid, W - 18] : [18, W - 122];
      const y = top + (land || spot === 'top' ? 100 : 4);
      // Many cards at the side of a wide screen lie in two rows, so every number stays readable.
      const row = land && spot !== 'top' && n > 8 ? Math.ceil(n / 2) : n;
      const drop = row < n ? w * 0.7 : 0;
      const step = n > 1 ? Math.min(w * 0.72, (x1 - x0 - w) / (row - 1)) : 0;
      const width = step * (row - 1) + w;
      const x = spot === 'top' ? (x0 + x1 - width) / 2 : spot === 'left' ? x0 : x1 - width;
      Object.assign(h.tray.style, { left: `${x - 7}px`, top: `${y - 7}px`, width: `${width + 14}px`, height: `${w * 1.42 + drop + 14}px` });
      h.order.forEach((c, i) => {
        const d = h.cards.get(c);
        const first = d.at === undefined;
        const [cx, cy] = i < row ? [x + i * step, y] : [x + (i - row) * step, y + drop];
        d.at = [cx, cy, w];
        d.style.setProperty('--w', `${w}px`);
        d.style.zIndex = i + 1;
        if (first) d.style.transition = 'none';
        this.setPos(d, cx, cy);
        if (!first) return;
        void d.offsetWidth;
        d.style.transition = '';
        const to = d.style.transform;
        if (!calm.matches) d.animate([{ transform: `${to} translateY(-12px) scaleX(.05)`, opacity: 0 }, { transform: to, opacity: 1 }], { duration: 300, delay: 150 + i * 40, fill: 'backwards', easing: 'cubic-bezier(.2,.9,.3,1)' });
      });
    }
  }

  asMatch(m) { return { ...m, hands: { [m.me]: m.hand } }; }

  // Position of a seat around the table: 0 is you, then clockwise.
  rel(seat) { return (seat - this.st.me + this.st.n) % this.st.n; }
  spot(seat) {
    const k = this.rel(seat);
    if (!k) return 'mine';
    return { 2: ['top'], 3: ['left', 'right'], 4: ['left', 'top', 'right'] }[this.st.n][k - 1];
  }
  seatEl(seat) { return $(`[data-seat="${seat}"]`, this.el); }

  seats() {
    const { st } = this;
    const m = st.match;
    const guests = [...st.invited];
    const myId = st.seats[st.me]?.id;
    this.ui.seats.innerHTML = st.seats.map((s, i) => {
      if (i === st.me && m) return '';
      const pos = this.spot(i);
      if (!s) {
        const g = guests.shift();
        return `<div class="seat ${pos} empty">${g ? `<span class="av wait"><span class="face">${avatar(g.avatar)}</span>${g.by === myId || st.host ? `<button class="kick" data-uninvite="${g.id}" aria-label="Cancel the invitation for ${esc(g.name)}">${icon('close')}</button>` : ''}</span><span class="nm">${esc(g.name)} <em>invited</em></span>`
          : `<button class="plus" aria-label="${st.host ? 'Add a friend or a bot' : 'Add a friend'}">${icon('plus')}</button><span class="nm">${st.host ? 'Friend or bot' : 'Add friend'}</span>`}</div>`;
      }
      const place = m ? m.places.indexOf(i) : -1;
      const c = m?.counts[i];
      const sees = place >= 0 && m.rules.reveal && !m.over && !this.solo && !s.ai && !s.bot && i !== st.me;
      const tag = place >= 0 ? `<span class="tag gold"${sees ? ' title="Can see the remaining cards"' : ''}>${PLACE[place]}${sees ? icon('eye') : ''}</span>` : '<span class="tag pz">PASS</span>';
      const host = !m && i === st.hostSeat ? ' (host)' : '';
      const wait = !m && s.bot && !this.solo ? `<span class="tag on">${LEVELS.find((l) => l[0] === s.bot)?.[1]}</span>` : !m && !s.ready ? '<span class="tag on">Deciding</span>' : !s.online && !s.ai ? '<span class="tag on">Offline</span>' : '';
      return `<div class="seat ${pos}${m?.passed[i] ? ' passed' : ''}${place >= 0 ? ' done' : ''}${s.online ? '' : ' away'}" data-seat="${i}">
        <span class="av">${this.ring()}<span class="face">${avatar(s.avatar)}</span>${c ? `<b class="cnt${c <= 2 ? ' few' : ''}">${c}</b>` : ''}${s.ai ? '<b class="ai">AI</b>' : ''}
        ${st.host && !m && i !== st.me && !this.solo ? `<button class="kick" data-kick="${i}" aria-label="Remove ${esc(s.name)}">${icon('close')}</button>` : ''}</span>
        <span class="nm">${i === st.me ? 'You' : esc(s.name)}${host}</span>${m ? tag : ''}${wait}</div>`;
    }).join('');
    const me = st.seats[st.me];
    this.ui.self.innerHTML = m ? `<div data-seat="${st.me}" class="${m.passed[st.me] ? 'passed' : ''}"><span class="av">${this.ring()}<span class="face">${avatar(me.avatar)}</span></span><b class="secs"></b><span class="tag pz">PASS</span></div>` : '';
  }

  ring() { return '<svg class="tm" viewBox="0 0 58 58"><circle cx="29" cy="29" r="27"/><circle class="run" cx="29" cy="29" r="27" pathLength="100"/></svg>'; }

  count(seat, by) {
    const b = $('.cnt', this.seatEl(seat) || document.createElement('i'));
    if (!b) return;
    const n = +b.textContent + by;
    if (n > 0) b.textContent = n; else b.remove();
    b.classList.toggle('few', n <= 2);
  }

  middle(html) {
    if (this.midHtml === html) return;
    this.midHtml = html;
    this.ui.middle.innerHTML = html;
  }

  lead() {
    const m = this.st.match;
    if (m.table) { this.middle(''); return; }
    const mine = m.turn === m.me;
    const name = mine ? 'Your lead' : `${esc(this.st.seats[m.turn].name)} leads`;
    const why = !mine ? '' : m.first !== null ? `You hold the lowest card. Start with the ${cardLabel(m.first)}.`
      : this.legal.length ? 'Start the round with anything you like' : 'You only have 2s left, so you have to pass';
    this.middle(`<h1>${name}</h1><p>${why}</p>`);
  }

  lobby() {
    const { st } = this;
    if (this.solo) return;
    if (st.phase === 'starting') {
      const until = performance.now() + st.startIn;
      clearInterval(this.count3);
      const show = () => {
        const n = Math.max(1, Math.ceil((until - performance.now()) / 1000));
        if (this.st.phase !== 'starting' || this.gone) { clearInterval(this.count3); return; }
        if (this.lastN !== n) sfx('turn', { rate: 0.9 + 0.1 * (3 - n) });
        this.lastN = n;
        this.middle(`<h1 class="big">${Math.min(3, n)}</h1><p>Everyone is here. Shuffling the cards...</p>`);
      };
      this.lastN = 0;
      show();
      this.count3 = setInterval(show, 100);
      return;
    }
    const here = st.seats.filter(Boolean).length;
    if (this.hereBefore && here > this.hereBefore) sfx('join');
    this.hereBefore = here;
    const names = st.seats.filter((s) => s && (!s.ready || !s.online)).map((s) => esc(s.name));
    this.middle(`<h1>${here === st.n ? 'Almost ready' : `${here} of ${st.n} seated`}</h1>
      <p>${here === st.n ? `Waiting for ${names.join(' and ') || 'everyone'}` : 'The game starts by itself when every seat is taken'}</p>
      ${here < st.n ? '<button class="btn link">Share invite link</button>' : ''}<div class="chips">${ruleChips(st.rules, false)}</div>`);
    const b = $('.link', this.ui.middle);
    if (b) b.onclick = () => this.shareLink(st.code);
  }

  async kick(seat) {
    const s = this.st.seats[seat];
    if (s?.bot) { this.ctrl.send({ t: 'kick', seat }); return; } // one tap brings a bot back
    if (s && await ask(`Remove ${s.name}?`, 'They will leave the table and the seat opens up again.', 'Remove')) this.ctrl.send({ t: 'kick', seat });
  }

  showLow(low) {
    const box = this.ui.low;
    if (!box.innerHTML) {
      const r = [RANKS[TWO], ...RANKS.slice(0, TWO)];
      box.innerHTML = `<b>2 is the lowest card</b><div>${r.map((x) => `<span>${x}</span>`).join('')}</div>`;
    }
    box.hidden = !low;
    this.el.classList.toggle('icy', !!low);
  }

  // ---------------------------------------------------------------- layout

  place() {
    if (!this.st) return;
    const { W, H, land } = view;
    const u = this.ui;
    const big = land ? Math.max(0, H - 390) : Math.max(0, Math.min(W * 1.4, H) - 700);
    const n = this.order.length;
    const g = {};
    if (land) {
      g.hw = Math.min(84, 58 + big * 0.12);
      g.handY = H - 8 - g.hw * 1.42;
      g.rowY = g.handY - 58;
      g.x0 = 146;
      g.x1 = W - 146;
      g.pw = Math.min(96, 60 + big * 0.14);
      g.pileY = 96 + (g.rowY - 242) * 0.45;
      g.ow = 46 + Math.min(12, big * 0.06);
      if (this.watching) g.pw = 60 + Math.min(10, big * 0.05); // leaves the width to the open hands
      if (this.watching && this.st.n === 4) g.pileY = 104 + g.ow * 1.42 + 14 + big * 0.12; // below the top player's cards
      g.wood = [58, 40, 58, -90];
    } else {
      g.hw = Math.min(78, 60 + big * 0.06);
      g.handY = H - 74 - g.hw * 1.42;
      g.rowY = g.handY - 92;
      g.x0 = 7;
      g.x1 = W - 7;
      g.pw = Math.min(100, 62 + big * 0.08);
      const top = 66;
      const bottom = this.st.match ? g.rowY - 14 : H - 70;
      g.wood = [12, top, 12, H - bottom];
      g.pileY = top + 118 + Math.max(0, bottom - top - 118 - 40 - g.pw * 1.42 - 56) * 0.5;
      // Room for the label above the "2 is the lowest card" strip, which sits above "Your turn".
      const most = () => bottom - 81 - 48 - g.pw * 1.42;
      if (this.st.match?.low && g.pileY > most()) {
        g.pw *= 0.84; // short screen: smaller cards, clear of the names at the sides
        g.pileY = most();
      }
    }
    if (!land && this.watching) {
      // Upright, the open hands get a lane each and the pile moves to the lower half.
      const room = Math.max(0, H - 660);
      const four = this.st.n === 4;
      g.ow = Math.min(66, 48 + room * 0.05);
      g.lane = Math.max(98, g.ow * 1.42 + 22);
      g.wood = [12, 66, 12, 62];
      g.sideY = four ? 42 + 100 + g.ow * 1.42 + 14 : 96 + room * 0.1;
      g.pw = Math.min(100, 58 + big * 0.08);
      g.pileY = g.sideY + g.lane * 2 + (four ? 0 : 34) + room * 0.24 - (four ? 4 : 0);
    }
    this.g = g;
    const px = (e, o) => { for (const k in o) e.style[k] = typeof o[k] === 'number' ? `${o[k]}px` : o[k]; };
    px(u.wood, { left: g.wood[0], top: g.wood[1], right: g.wood[2], bottom: g.wood[3] });
    const sideY = land ? 122 + big * 0.35 : g.wood[1] + (this.st.n === 4 ? 66 : 26);
    for (const s of $$('.seat', this.el)) {
      const c = s.classList;
      if (c.contains('top')) px(s, { left: W / 2, top: land ? 4 : g.wood[1] - 24 });
      else if (c.contains('left')) px(s, { left: land ? 64 : 58, top: g.sideY ?? sideY });
      else if (c.contains('right')) px(s, { left: land ? W - 64 : W - 58, top: g.sideY ? g.sideY + g.lane : sideY });
      else px(s, { left: W / 2, top: land ? H - 78 : g.wood[1] + (H - g.wood[3] - g.wood[1]) - 40 });
    }
    const lab = g.pileY + g.pw * 1.42 + 12;
    px(u.label, { top: lab });
    px(u.middle, { top: land ? (this.st.match ? g.pileY + 14 : 100 + big * 0.3) : (this.st.match ? g.pileY + 20 : g.wood[1] + 170), left: land ? (this.watching ? W / 2 - 128 : 130) : 24, right: land ? (this.watching ? W / 2 - 128 : 130) : 24 });
    px(u.combos, land ? { left: 140, right: 206, top: g.rowY } : { left: 0, right: 0, top: g.rowY });
    px(u.sort, land ? { right: 9, left: 'auto', top: g.rowY + 1 } : { left: 12, right: 'auto', top: g.rowY + 41 });
    px(u.reset, land ? { right: 172, left: 'auto', top: g.rowY + 1 } : { left: 186, right: 'auto', top: g.rowY + 41 });
    px(u.glow, { left: land ? 90 : -20, right: land ? 90 : -20, top: g.handY - 34 });
    px(u.turnpill, land ? { left: 54, top: H - 93 } : { left: W / 2, top: g.rowY - 43 });
    px(u.picked, land ? { right: 4, left: 'auto', top: H - 101, width: 142 } : { right: 14, left: 'auto', top: g.rowY + 41, width: W - 276 });
    px(u.self, land ? { left: 25, top: H - 140 } : { left: 'auto', right: 'auto', top: g.rowY + 36 });
    u.self.classList.toggle('mini', !land);
    px(u.pass, land ? { left: 20, bottom: 14, width: 110, top: 'auto' } : { left: 14, bottom: 14, width: 118, top: 'auto' });
    px(u.play, land ? { right: 20, bottom: 14, width: 110 } : { right: 14, bottom: 14, width: W - 160 });
    px(u.low, land ? { left: 92, top: 9, right: 'auto', transform: 'none' } : { left: '50%', top: g.wood[1] + (H - g.wood[3] - g.wood[1]) - (this.watching ? 56 : 81), transform: 'translateX(-50%)' });
    this.placeNudge();
    this.placeOpen();
    this.placePile();
    this.placeHand(n);
    for (const [seat, b] of this.bubbles) this.placeBubble(seat, b);
  }

  placeHand() {
    const { g, order } = this;
    const n = order.length;
    if (!n) return;
    const gaps = this.sort === 'combos' && this.groups ? this.groups : [n];
    const k = gaps.length - 1;
    const room = g.x1 - g.x0 - g.hw;
    // Groups get clear space between them when it fits, otherwise a smaller step.
    const least = view.land ? 29 : 21;
    let step = k && n - 1 > k ? Math.max(least, (room - k * (g.hw + 9)) / (n - 1 - k)) : room / Math.max(1, n - 1);
    step = Math.min(g.hw * 0.86, step);
    const gap = k ? Math.max(0, Math.min(g.hw + 9 - step, (room - step * (n - 1)) / k)) : 0;
    const width = step * (n - 1) + g.hw + gap * k;
    let x = (g.x0 + g.x1 - width) / 2;
    const ends = new Set();
    let sum = 0;
    for (const k of gaps) { sum += k; ends.add(sum - 1); }
    this.slots = [];
    // Your cards rest a little lower and rise when it is your turn.
    const y = g.handY + (this.legal ? 0 : view.land ? 12 : 9);
    order.forEach((c, i) => {
      const d = this.cards.get(c);
      this.slots.push(x);
      if (!this.held?.has(c)) this.setPos(d, x, y - (this.picked.has(c) ? 16 : 0));
      d.style.zIndex = this.held?.has(c) ? 60 + i : i + 1;
      d.style.setProperty('--w', `${g.hw}px`);
      x += step + (ends.has(i) ? gap : 0);
    });
    this.step1 = step;
  }

  setPos(d, x, y, r = 0) { d.style.transform = `translate(${x}px,${y}px) rotate(${r}deg)`; }

  placePile() {
    const { g, pile } = this;
    const k = pile.length;
    const w = g.pw;
    const step = Math.min(w * 0.74, (view.W - 150 - w) / Math.max(1, k - 1));
    pile.forEach((d, i) => {
      const o = i - (k - 1) / 2;
      d.style.setProperty('--w', `${w}px`);
      this.setPos(d, view.W / 2 - w / 2 + o * step, g.pileY + Math.abs(o) * 1.5, o * 2.5);
    });
  }

  // ---------------------------------------------------------------- cards on the table

  origin(seat) {
    if (seat === this.st.me) return [view.W / 2 - 30, view.H - 60];
    const s = this.seatEl(seat);
    return s ? [parseFloat(s.style.left) - 28, parseFloat(s.style.top) - 8] : [view.W / 2, 0];
  }

  fly(seat, cards, st, instant) {
    this.sweep();
    this.middle('');
    this.pileKey = cards.join();
    const from = this.origin(seat);
    const shown = this.open.get(seat);
    const low = this.st.match?.low;
    this.pile = cards.map((c, i) => {
      const mine = seat === this.st.me && this.cards.get(c);
      const d = cardEl(c);
      d.classList.add('open');
      if (low && c >> 2 === TWO) d.classList.add('ice');
      d.style.setProperty('--w', `${this.g.pw}px`);
      d.style.transition = 'none';
      if (!instant) {
        const at = shown?.cards.get(c)?.at;
        if (mine) d.style.transform = mine.style.transform;
        else if (at) { // straight from the open hand
          const grow = (at[2] - this.g.pw) / 2;
          d.style.transform = `translate(${at[0] + grow}px,${at[1] + grow * 1.42}px) scale(${at[2] / this.g.pw})`;
        }
        else d.style.transform = `translate(${from[0]}px,${from[1]}px) scale(.45) rotate(${(i - 2) * 14 + 20}deg)`;
      }
      this.ui.pile.append(d);
      return d;
    });
    if (shown) {
      for (const c of cards) { shown.cards.get(c)?.remove(); shown.cards.delete(c); }
      shown.order = shown.order.filter((c) => shown.cards.has(c));
      if (shown.order.length) this.placeOpen(); else { shown.el.remove(); this.open.delete(seat); }
    }
    if (seat === this.st.me) {
      this.order = this.order.filter((c) => {
        if (!cards.includes(c)) return true;
        this.cards.get(c)?.remove();
        this.cards.delete(c);
        this.picked.delete(c);
        return false;
      });
      if (this.sort === 'combos' || this.sort !== 'own') this.arrange(this.sort);
      else this.placeHand();
      this.ui.picked.textContent = '';
    }
    if (instant) this.placePile(); // already on the table: no flight
    void this.el.offsetWidth;
    this.pile.forEach((d, i) => { d.style.transition = ''; d.style.transitionDelay = instant ? '' : `${i * 28}ms`; });
    if (!instant) this.placePile();
  }

  sweep() {
    this.pileKey = '';
    for (const d of this.pile) {
      d.style.transitionDelay = '';
      d.classList.add('gone');
      d.style.transform += ' scale(.82)';
      setTimeout(() => d.remove(), 300);
    }
    this.pile = [];
  }

  label(type, by, st) {
    const html = `<b>${typeName(type)}</b><span>${by === st.me ? 'played by you' : `played by ${esc(st.seats[by].name)}`}</span>`;
    const l = this.ui.label;
    if (l.innerHTML !== html || !l.classList.contains('on')) {
      l.innerHTML = html;
      l.classList.remove('on', 'pop');
      void l.offsetWidth;
      l.classList.add('on');
      if (type >= T.STRAIGHT) l.classList.add('pop');
    }
  }

  // ---------------------------------------------------------------- your hand

  setHand(hand) {
    const have = new Set(hand);
    let changed = false;
    for (const [c, d] of this.cards) if (!have.has(c)) { d.remove(); this.cards.delete(c); this.picked.delete(c); changed = true; }
    for (const c of hand) if (!this.cards.has(c)) { this.newCard(c); changed = true; }
    this.order = this.order.filter((c) => have.has(c));
    for (const c of hand) if (!this.order.includes(c)) this.order.push(c);
    if (changed) this.arrange(this.sort);
    this.frost();
  }

  newCard(c) {
    const d = cardEl(c);
    d.setAttribute('role', 'button');
    d.setAttribute('aria-label', cardLabel(c));
    d.tabIndex = 0;
    d.style.setProperty('--w', `${this.g?.hw || 58}px`);
    d.onkeydown = (e) => { if (e.key === ' ') { e.preventDefault(); this.toggle(c); } };
    this.cards.set(c, d);
    this.ui.hand.append(d);
    return d;
  }

  frost() {
    const low = this.st.match?.low;
    for (const [c, d] of this.cards) if (c >> 2 === TWO) d.classList.toggle('ice', !!low);
  }

  arrange(mode, byHand) {
    const m = this.st?.match;
    if (!m || !this.order.length) { this.groups = null; return; }
    this.sort = mode;
    if (byHand) { store.write('sort', mode); sfx('riffle', { gain: 0.7 }); }
    if (mode !== 'own') {
      const g = sortHand(this.order, mode, m.low, m.rules);
      this.groups = g.map((x) => x.length);
      this.order = g.flat();
    } else this.groups = null;
    $$('[data-s]', this.ui.sort).forEach((b) => b.setAttribute('aria-pressed', b.dataset.s === mode));
    if (this.g) this.placeHand();
  }

  // Tap to pick. Drag a card to move it, or drag a picked card to move all picked cards together.
  dragging() {
    const h = this.ui.hand;
    let s = null;
    const follow = () => {
      const { g } = this;
      const gap = Math.min(this.step1 || 26, 30);
      const y = Math.max(g.handY - 60, Math.min(g.handY, s.py - g.hw * 0.7));
      s.block.forEach((c, i) => this.setPos(this.cards.get(c), s.px - g.hw / 2 + (i - s.grip) * gap, y, s.block.length > 1 ? 0 : 3));
    };
    h.addEventListener('pointerdown', (e) => {
      const d = e.target.closest('.card');
      if (!d || s) return;
      const [x, y] = toStage(e.clientX, e.clientY);
      s = { id: e.pointerId, c: +d.dataset.c, x, y, moved: false };
      h.setPointerCapture(e.pointerId);
    });
    h.addEventListener('pointermove', (e) => {
      if (!s || e.pointerId !== s.id) return;
      [s.px, s.py] = toStage(e.clientX, e.clientY);
      if (!s.moved) {
        if (Math.hypot(s.px - s.x, s.py - s.y) < 9) return;
        s.moved = true;
        s.block = this.picked.has(s.c) ? this.order.filter((c) => this.picked.has(c)) : [s.c];
        this.held = new Set(s.block);
        this.arrange('own');
        for (const c of s.block) this.cards.get(c)?.classList.add('held');
        sfx('tick');
      }
      s.block = s.block.filter((c) => this.cards.has(c)); // the clock may have played some of them
      if (!s.block.length) return;
      s.grip = Math.max(0, s.block.indexOf(s.c));
      const rest = this.order.filter((c) => !s.block.includes(c));
      const at = Math.round((s.px - this.g.hw / 2 - this.slots[0]) / (this.step1 || 1)) - s.grip;
      const to = Math.max(0, Math.min(rest.length, at));
      const next = [...rest.slice(0, to), ...s.block, ...rest.slice(to)];
      if (next.join() !== this.order.join()) {
        this.order = next;
        this.placeHand();
        sfx('deal', { gain: 0.35 });
      }
      follow();
    });
    const end = (e) => {
      if (!s || e.pointerId !== s.id) return;
      const { c, moved } = s;
      s = null;
      this.held = null;
      for (const d of this.cards.values()) d.classList.remove('held');
      if (moved) { this.placeHand(); this.controls(); } else if (e.type === 'pointerup') this.toggle(c);
    };
    h.addEventListener('pointerup', end);
    h.addEventListener('pointercancel', end);
  }

  // Lets go of the selected cards. They stay where they are in your hand.
  deselect() {
    this.picked.clear();
    this.step = null;
    this.stale = false;
    sfx('untick');
    this.placeHand();
    this.controls();
  }

  // Back to rank order with nothing selected.
  reset() {
    this.picked.clear();
    this.step = null;
    this.stale = false;
    this.arrange('rank', true);
    this.controls();
  }

  toggle(c) {
    if (!this.cards.has(c)) return;
    const on = !this.picked.has(c);
    // Cards chosen before your turn that cannot be played make room for a new choice.
    if (on && this.stale) this.picked.clear();
    this.stale = false;
    if (on) this.picked.add(c); else this.picked.delete(c);
    sfx(on ? 'tick' : 'untick');
    this.step = null;
    this.placeHand();
    this.controls();
  }

  // What you selected stays selected when your turn starts, even if it cannot be played.
  keepPicks(starts) {
    for (const c of this.picked) if (!this.order.includes(c)) this.picked.delete(c);
    if (this.step) {
      // The list of options changes with the table, so find the selected one again.
      const key = [...this.picked].sort().join();
      const list = this.combos().find((x) => x.t === this.step.t)?.list || [];
      this.step = key ? { t: this.step.t, i: list.findIndex((x) => [...x.cards].sort().join() === key) } : null;
    }
    if (!starts) return;
    const ok = new Set(this.legal.flatMap((x) => x.cards));
    this.stale = [...this.picked].some((c) => !ok.has(c));
    const combo = classify([...this.picked]);
    const why = combo && this.legal.length && whyNot(this.asMatch(this.st.match), this.st.me, combo);
    if (why) toast(`${typeName(combo.type)}: ${why}`);
  }

  // The combo buttons: each press picks the next option, lowest first.
  combos() {
    const m = this.st.match;
    const hand = m.hand.filter((c) => this.cards.has(c) && !this.sent?.includes(c)); // not the ones on their way to the table
    const all = allCombos(hand, m.rules);
    // Every combination can be selected, to arrange your cards. On your turn the ones you can play come first.
    const key = (c) => [...c.cards].sort().join();
    const good = options(this.legal || all, m.low);
    const known = new Set(good.map(key));
    const list = [...good, ...(this.legal ? options(all, m.low).filter((c) => !known.has(key(c))) : [])];
    const types = [...new Set(all.map((c) => c.type))].sort((x, y) => x - y);
    return types.map((t) => ({ t, list: list.filter((c) => c.type === t), playable: good.some((c) => c.type === t) }));
  }

  stepCombo(t) {
    const { list } = this.combos().find((x) => x.t === t);
    if (!list.length) return;
    const i = this.step?.t === t ? (this.step.i + 1) % list.length : 0;
    this.step = { t, i };
    this.stale = false;
    this.picked = new Set(list[i].cards);
    sfx('tick', { rate: 1 + Math.min(i, 8) * 0.04 });
    this.placeHand();
    this.controls();
    $(`[data-t="${t}"]`, this.ui.combos)?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }

  // ---------------------------------------------------------------- buttons

  controls() {
    const { st, ui: u } = this;
    const m = st?.match;
    const active = !!m && m.hand.length > 0 && !m.over;
    this.el.classList.toggle('active', active);
    this.el.classList.toggle('myturn', active && !!this.legal && !this.busy);
    this.el.classList.toggle('stuck', !!this.legal && !this.legal.length);
    if (!active) { u.picked.textContent = ''; return; }
    const mine = !!this.legal && !this.busy;
    const picked = classify([...this.picked]);
    const why = picked && mine ? whyNot(this.asMatch(m), m.me, picked) : 'x';
    u.play.disabled = !mine || !picked || !!why;
    u.pass.disabled = !mine || (!m.table && this.legal.length > 0);
    u.pass.classList.toggle('hint', mine && !this.legal.length);
    u.picked.classList.toggle('dim', !!why);
    u.picked.textContent = picked ? typeName(picked.type) : '';
    u.picked.classList.toggle('long', (u.picked.textContent.length > 10));

    const ok = this.legal && new Set(this.legal.flatMap((c) => c.cards));
    for (const [c, d] of this.cards) {
      d.classList.toggle('gray', !!ok && !ok.has(c));
      d.classList.toggle('sel', this.picked.has(c));
      d.setAttribute('aria-pressed', this.picked.has(c));
    }
    if (mine && !this.legal.length && m.table) this.note('No cards can beat this. Press PASS.');
    else this.note(view.land ? '' : m.passed[m.me] ? 'You passed. Wait for the next round.' : '');

    const keep = u.combos.scrollLeft;
    const html = `<div>${this.combos().map(({ t, list, playable }) => {
      const on = this.step?.t === t && this.step.i >= 0;
      return `<button data-t="${t}" data-quiet aria-pressed="${on}" class="${playable ? '' : 'no'}">${typeName(t)}${on ? `<i>${this.step.i + 1} of ${list.length}</i>` : ''}</button>`;
    }).join('')}</div>`;
    // Only redrawn when it changes, so a tap is never lost while others play.
    if (this.comboHtml !== html) { this.comboHtml = html; u.combos.innerHTML = html; }
    u.combos.scrollLeft = keep;
    u.combos.classList.toggle('more', u.combos.scrollWidth > u.combos.clientWidth + 2);
  }

  note(text) {
    let n = $('.hint-line', this.el);
    if (!text) { n?.remove(); return; }
    if (!n) { n = el('<div class="hint-line"></div>'); this.el.append(n); }
    n.textContent = text;
    n.style.top = `${view.land ? this.g.handY + this.g.hw * 0.55 : this.g.rowY - 40}px`;
  }

  act(what) {
    if (this.busy || !this.legal) return;
    this.busy = true;
    const cards = [...this.picked];
    this.step = null;
    this.legal = null;
    if (what === 'pass') this.picked.clear(); else this.sent = cards;
    this.placeHand();
    this.controls();
    this.ctrl.send(what === 'play' ? { t: 'play', cards } : { t: 'pass' });
  }

  myTurn() {
    sfx('turn');
    this.el.classList.remove('yours');
    void this.el.offsetWidth;
    this.el.classList.add('yours');
  }

  // ---------------------------------------------------------------- clock and nudge

  startClock() {
    this.stopClock();
    const { st } = this;
    const m = st.match;
    if (!m || m.turn < 0) return;
    const s = this.seatEl(m.turn);
    s?.classList.add('turn');
    this.open.get(m.turn)?.el.classList.add('turn');
    this.turnAt = performance.now();
    this.ends = st.left ? st.at + st.left : 0;
    this.warned = 99;
    this.tick();
  }

  stopClock() {
    this.ends = 0;
    this.turnAt = 0;
    $$('.turn', this.el).forEach((x) => { x.classList.remove('turn', 'late'); });
    const b = $('.secs', this.ui.self);
    if (b) b.textContent = '';
    this.ui.nudge.hidden = true;
  }

  tick() {
    const m = this.st?.match;
    if (!m || !this.turnAt) return;
    const s = this.seatEl(m.turn);
    if (this.ends && s) {
      const total = this.st.rules.timer;
      const left = Math.max(0, Math.min(total, (this.ends - performance.now()) / 1000));
      const run = $('.run', s);
      if (run) run.style.strokeDashoffset = 100 - (100 * left) / total;
      s.classList.toggle('late', left < 4);
      const secs = Math.ceil(left);
      const b = $('.secs', s);
      if (b) b.textContent = secs;
      if (m.turn === m.me && secs <= 3 && secs > 0 && secs < this.warned) { this.warned = secs; sfx('warn'); }
    }
    const who = this.st.seats[m.turn];
    const slow = performance.now() - this.turnAt > 6000;
    const show = !this.solo && !this.st.rules.timer && slow && m.turn !== m.me && who.online && !who.ai && !who.bot;
    if (this.ui.nudge.hidden === show) { this.ui.nudge.hidden = !show; this.placeNudge(); }
  }

  placeNudge() {
    const m = this.st?.match;
    const s = m && this.seatEl(m.turn);
    if (!s || !s.style.left) return;
    const b = this.ui.nudge;
    if (this.watching && !s.classList.contains('top')) { // clear of the open cards
      b.style.left = `${parseFloat(s.style.left) + (view.land ? (s.classList.contains('left') ? 82 : -82) : 0)}px`;
      b.style.top = `${parseFloat(s.style.top) + (view.land ? 10 : 56)}px`;
      return;
    }
    b.style.left = `${parseFloat(s.style.left) + (s.classList.contains('top') ? 78 : 0)}px`;
    b.style.top = `${parseFloat(s.style.top) + (s.classList.contains('top') ? 10 : 80)}px`;
  }

  nudged({ from, to }) {
    const { st } = this;
    if (!st) return;
    const who = esc(st.seats[from]?.name || 'Someone');
    if (to === st.me) {
      sfx('knock');
      fx.shake(this.el, 4);
      try { navigator.vibrate?.([80, 60, 80]); } catch { /* not allowed */ }
      toast(`${who} nudged you. It's your turn!`);
    } else {
      sfx('knock', { gain: 0.4 });
      const s = this.seatEl(to);
      if (s) $('.av', s).animate([{ rotate: '0deg' }, { rotate: '-14deg' }, { rotate: '14deg' }, { rotate: '-8deg' }, { rotate: '0deg' }], 420);
      if (from === st.me) toast(`You nudged ${st.seats[to].name}.`);
    }
  }

  // ---------------------------------------------------------------- chat

  toggleChat(open = !this.chat) {
    if (!open) { this.chat?.el.remove(); this.chat = null; return; }
    this.unread = false;
    this.ui.chatb.classList.remove('dot');
    this.chat = chatPanel({ lines: this.lines, send: (m) => this.ctrl.send(m), onClose: () => this.toggleChat(false) });
    this.el.append(this.chat.el);
  }

  heard(line) {
    this.lines.push(line);
    if (this.chat) this.chat.add(line);
    else if (line.seat !== this.st?.me) this.ui.chatb.classList.add('dot');
    sfx('pop');
    this.bubble(line.seat, el(`<div class="bubble">${esc(line.text)}</div>`), 4200);
  }

  emote(seat, e) {
    sfx('pop', { rate: 0.8 });
    this.bubble(seat, el(`<div class="bubble emo">${esc(e)}</div>`), 2300);
  }

  bubble(seat, b, ms) {
    if (!this.st?.seats[seat] || !this.g) return;
    this.bubbles.get(seat)?.remove();
    this.bubbles.set(seat, b);
    this.el.append(b);
    this.placeBubble(seat, b);
    setTimeout(() => {
      b.classList.add('bye');
      setTimeout(() => { b.remove(); if (this.bubbles.get(seat) === b) this.bubbles.delete(seat); }, 220);
    }, ms);
  }

  // Where a player's face is right now, in stage units: at the table, or in the list of results.
  faceOf(seat) {
    const at = (e) => {
      const r = e?.getBoundingClientRect();
      if (!r?.width) return null;
      const [x, y] = toStage(r.left, r.top);
      return { x: x + r.width / view.s / 2, y, h: r.height / view.s };
    };
    const face = at($('.av', this.seatEl(seat) || document.createElement('i')));
    if (face) return face;
    const mine = seat === this.st.me && at($('.face', this.ui.watch));
    if (mine) return mine;
    const id = this.st.seats[seat]?.id;
    const place = this.shown ? this.st.last.places.findIndex((p) => p.id === id) : -1;
    const row = at($$('.res li .face', this.el)[place]);
    return row && { ...row, row: true };
  }

  // Bubbles sit next to the face they belong to and always stay on the screen.
  placeBubble(seat, b) {
    const { W, H, land } = view;
    b.classList.remove('l', 'r', 'c');
    b.style.left = b.style.top = '0px';
    const w = b.offsetWidth;
    const h = b.offsetHeight;
    const f = this.faceOf(seat);
    let x = (W - w) / 2;
    let y = this.st.match ? this.g.rowY - 52 - h : 60; // your own face is hidden when the phone is upright
    if (f?.row) {
      b.classList.add('l');
      x = f.x + 20;
      y = f.y + (f.h - h) / 2;
    } else if (f && seat === this.st.me) {
      b.classList.add(this.st.match ? 'l' : 'c');
      x = this.st.match ? f.x - 24 : f.x - w / 2;
      y = f.y + (this.st.match ? 6 : -4) - h;
    } else if (f) {
      const side = f.x < W * 0.35 || (this.watching && f.x < W * 0.65) ? 'l' : f.x > W * 0.65 ? 'r' : 'c';
      b.classList.add(side);
      x = side === 'l' ? f.x + 36 : side === 'r' ? f.x - 36 - w : f.x - w / 2;
      y = f.y + (side === 'c' ? 78 : 2);
    }
    const right = this.chat && land ? W - 290 : W - 6; // the open chat covers that side
    b.style.left = `${Math.max(6, Math.min(x, right - w))}px`;
    b.style.top = `${Math.max(6, Math.min(y, H - 6 - h))}px`;
  }

  // ---------------------------------------------------------------- dealing

  async dealIn(st) {
    const hidden = structuredClone(st);
    hidden.events = [];
    this.results(true);
    this.stopClock(); // after New Game, the old match is still on the screen
    this.legal = null;
    this.ui.picked.textContent = '';
    this.el.classList.remove('active', 'myturn', 'stuck');
    this.st = st;
    this.picked.clear();
    this.step = null;
    this.order = [];
    this.cards.forEach((d) => d.remove());
    this.cards.clear();
    this.lines = this.lines || [];
    this.sweep();
    this.ui.label.classList.remove('on');
    this.el.classList.add('playing');
    this.el.dataset.phase = 'playing';
    this.watch(null);
    this.showLow(false);
    this.seats();
    this.middle('');
    this.place();
    sfx('riffle');
    if (calm.matches) return;
    const deck = el('<div class="deck"></div>');
    this.el.append(deck);
    const cx = view.W / 2;
    const cy = this.g.pileY + 40;
    const hand = sortHand(st.match.hand, 'rank', false, st.rules)[0];
    await sleep(300);
    for (let i = 0; i < 13 && !this.gone; i++) {
      for (let k = 0; k < st.n; k++) {
        const seat = (st.me + k) % st.n;
        if (seat === st.me) {
          this.order = hand.slice(0, i + 1);
          const d = this.newCard(hand[i]);
          d.style.transition = 'none';
          d.style.transform = `translate(${cx - 28}px,${cy - 40}px) scale(.5) rotate(180deg)`;
          void d.offsetWidth;
          d.style.transition = '';
          this.groups = null;
          this.placeHand();
          continue;
        }
        const b = el(`<div class="backcard">${kawung('#f8d9a0', 13)}</div>`);
        b.style.transform = `translate(${cx - 18}px,${cy - 25}px)`;
        this.el.append(b);
        void b.offsetWidth;
        const [x, y] = this.origin(seat);
        b.style.transform = `translate(${x + 10}px,${y + 14}px) scale(.6) rotate(${160 + i * 20}deg)`;
        b.style.opacity = 0;
        setTimeout(() => b.remove(), 420);
      }
      sfx('deal', { rate: 0.95 + Math.random() * 0.15, gain: 0.7 });
      await sleep(105);
    }
    deck.classList.add('gone');
    setTimeout(() => deck.remove(), 300);
    await sleep(200);
    this.arrange(this.sort === 'own' ? 'rank' : this.sort);
  }

  // ---------------------------------------------------------------- results and rules

  results(clear) {
    const { st, ui: u } = this;
    const { last } = st || {};
    const show = !clear && last && st.phase === 'lobby' && (this.solo || !st.seats[st.me].ready);
    if (!show) { u.over.innerHTML = ''; this.shown = null; this.el.classList.remove('ended'); return; }
    const mine = last.places.findIndex((p) => p.id === st.seats[st.me].id);
    const change = ruleChanges(last.rules, st.rules, this.solo);
    const text = change.length ? `Rule change for the next game: <b>${change.join(', ')}</b>`
      : this.solo || st.seats.filter((s) => !s?.bot).length < 2 ? '' : `${st.seats.filter((s) => s?.ready && !s.bot).length} of ${st.seats.filter((s) => !s?.bot).length} want another round`;
    if (this.shown === last.id) { $('.sub', u.over).innerHTML = text; return; }
    this.shown = last.id;
    this.el.classList.add('ended');
    store.addHistory({
      id: last.id, at: Date.now(), solo: this.solo, place: mine + 1, n: last.places.length, names: last.places.map((p) => p.name),
    });
    sfx(mine === 0 ? 'win' : mine === last.places.length - 1 ? 'lose' : 'finish');
    if (mine === 0) setTimeout(() => fx.celebrate(), 250);
    u.over.innerHTML = `<div class="res"><div class="say"><h1>${mine === 0 ? 'You won!' : `You came ${PLACE[mine]}`}</h1><p class="sub">${text}</p>
      <button class="btn again">Play again</button><div class="row">${st.host ? '<button class="ghost edit">Edit rules</button>' : ''}<button class="ghost bye">Leave</button></div></div>
      <ol>${last.places.map((p, i) => `<li class="panel${i === mine ? ' me' : ''}" style="animation-delay:${i * 90}ms"><b class="pl p${i}">${PLACE[i]}</b><span class="face">${avatar(p.avatar)}</span><div><b>${i === mine ? 'You' : esc(p.name)}</b><small>${p.left.length ? `${p.left.length} card${p.left.length > 1 ? 's' : ''} left` : `Finished ${['first', 'second', 'third'][i]}`}</small></div><span class="rest"></span></li>`).join('')}</ol></div>`;
    $$('li', u.over).forEach((li, i) => {
      const cards = sortHand(last.places[i].left, 'rank', last.low, last.rules)[0]; // a lowest 2 goes first, frozen
      cards.forEach((c) => { const d = cardEl(c); d.classList.toggle('ice', !!last.low && c >> 2 === TWO); d.style.setProperty('--w', '34px'); $('.rest', li).append(d); });
      $('.rest', li).style.setProperty('--gap', `${cards.length > 1 ? Math.min(-8, (Math.min(view.land ? 150 : 104, 34 * cards.length) - 34 * cards.length) / (cards.length - 1)) : 0}px`);
    });
    $('.again', u.over).onclick = () => this.ctrl.send({ t: 'again' });
    $('.bye', u.over).onclick = () => this.leave(true);
    const e = $('.edit', u.over);
    if (e) e.onclick = () => this.openRules();
  }

  openRules() {
    const { st } = this;
    const playing = st.phase === 'playing';
    let told = false;
    const m = modal(`<h2>Rule Settings</h2><p class="dim">${playing ? 'Changes start with the next match.' : 'These rules are used for the next match.'}</p>`, { cls: 'wide' });
    const box = $('.modal', m.el);
    box.append(rulesForm({ ...(st.pending || st.rules) }, this.solo, (rules) => {
      this.ctrl.send({ t: 'rules', rules });
      if (playing && !told) {
        told = true;
        const p = modal('<h2>The Rules Will Apply Next Game</h2><p>This match carries on with the rules it started with.</p><button class="btn ok">OK</button>', { cls: 'small', sticky: true });
        $('.ok', p.el).onclick = p.close;
      }
    }));
  }

  // Singleplayer: drop this match and deal a new one, with the same bots.
  async newGame() {
    const text = "This match ends here and won't count in your History. You keep the same rules and bots.";
    if (!await ask('Start a new game?', text, 'New Game', 'Keep playing')) return;
    if (this.gone || this.st.phase !== 'playing') return; // it ended in the meantime
    this.queue.length = 0;
    this.ctrl.send({ t: 'skip' });
  }

  // Singleplayer: resolves to 'save', 'drop' or false to keep playing. The match is always saved
  // while you play (LocalTable.emit), so closing the page needs no question.
  askSave() {
    return new Promise((done) => {
      const m = modal(`<h2>Save this match?</h2><p>Save it to continue later from the home screen. If you don't save, it is gone and won't count in your History.</p>
        <div class="row two"><button class="ghost" data-go="drop">Don't Save</button><button class="btn" data-go="save">Save</button></div><button class="text stay">Keep playing</button>`,
      { cls: 'small', onClose: () => done(false) });
      m.el.addEventListener('click', (e) => {
        const b = e.target.closest('[data-go], .stay');
        if (!b) return;
        done(b.dataset.go || false);
        m.close();
      });
    });
  }

  async leave(sure) {
    const playing = this.st?.phase === 'playing';
    if (this.solo) {
      const go = playing ? await this.askSave() : 'drop';
      if (!go || this.gone) return;
      if (go === 'drop') this.ctrl.send({ t: 'leave' });
    } else {
      if (playing && !sure && !this.st.match.places.includes(this.st.me)
        && !await ask('Leave the table?', 'A bot will play your cards for the rest of this match.', 'Leave', 'Keep playing')) return;
      this.ctrl.send({ t: 'leave' });
    }
    this.exit(true);
  }
}
