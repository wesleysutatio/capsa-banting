// Starts the game and moves between screens.
import { agoText } from '../shared/ago.js';
import { cleanRules } from '../shared/engine.js';
import { AVATARS, LAMP, avatar, cardEl, icon, kawung } from './art.js';
import { sfx } from './audio.js';
import { LocalTable } from './local.js';
import { Line } from './net.js';
import { LEVELS, RULES, rulesForm, soundPanel } from './panels.js';
import { store } from './store.js';
import { TableScreen } from './table.js';
import {
  $, $$, ask, el, esc, layout, modal, onResize, share, show, toast,
} from './ui.js';

const app = { me: store.me, social: null, table: null, screen: '', joining: null, befriending: null, online: false, knocked: new Set() };
const link = new URLSearchParams(location.search);
if (link.get('join')) app.joining = link.get('join').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8);
if (link.get('friend')) app.befriending = link.get('friend').replace(/\D/g, '');
if (location.search) history.replaceState(null, '', '/');

const spaced = (t) => (t || '').replace(/(.{4})(?=.)/g, '$1 ');
const standalone = matchMedia('(display-mode: standalone), (display-mode: fullscreen)').matches || navigator.standalone;
const isIOS = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);

// ---------------------------------------------------------------- server connection

let hub;
function connect(first) {
  hub?.close();
  let opening = first;
  hub = new Line('/ws/hub', {
    hello: () => { const m = opening || (store.token && { t: 'hello', token: store.token }); opening = null; return m; },
    status: (on) => {
      app.online = on && !!app.social;
      if (!on) { hubFail?.("Can't reach the game server. Check your internet and try again."); refresh(); }
    },
    message: onHub,
  });
}
let hubFail = null;

function onHub(m) {
  switch (m.t) {
    case 'welcome': {
      const isNew = !store.me || store.me.id !== m.me.id;
      const { token, ...me } = m.me;
      store.token = token;
      store.me = me;
      app.me = me;
      app.online = true;
      hubFail = null;
      if (isNew) store.write('since', Date.now()); // games before this belong to another player
      tellPlayed();
      if (isNew || app.screen === 'welcome') home();
      break;
    }
    case 'unknown': // the server has never heard of this player
      hub.close();
      store.token = null;
      store.me = null;
      app.me = null;
      if (!app.table) welcome();
      break;
    case 'me':
      store.me = m.me;
      app.me = m.me;
      toast('Profile saved.');
      if (app.screen === 'home') home();
      break;
    case 'social': {
      app.social = m;
      app.socialAt = Date.now();
      app.online = true;
      refresh();
      // Taken back, expired or closed while this phone was not connected.
      if (app.invite && !m.invites.some((i) => i.room === app.invite.room)) uninvited(app.invite.room);
      if (app.befriending) { const who = app.befriending; app.befriending = null; if (+who !== app.me.id) hub.send({ t: 'add', who: `#${who}` }); }
      if (app.joining) { const code = app.joining; app.joining = null; join(code); }
      break;
    }
    case 'invite': invited(m); break;
    case 'uninvited': uninvited(m.room); break;
    case 'room': join(m.code); break;
    case 'note': toast(m.text); if (m.ping) sfx('join'); break;
    case 'error':
      if (hubFail) hubFail(m.text); else toast(m.text, { kind: 'bad' });
      break;
    default:
  }
}

// Friends see when you last played. The server knows about online matches by itself,
// Singleplayer matches are reported from here (later, if this phone is offline now).
function tellPlayed() {
  const at = Math.max(store.read('played', 0), store.history[0]?.at || 0);
  if (at > store.read('since', 0)) hub.send({ t: 'played', ago: Math.max(0, Date.now() - at) });
}
function soloPlayed(m) {
  if (m.t !== 'state' || !m.events.length) return;
  store.write('played', Date.now());
  if (!app.online || (Date.now() - (app.told || 0) < 50000 && !m.events.some((e) => e.e === 'over'))) return;
  app.told = Date.now();
  tellPlayed();
}

function refresh() {
  if (app.screen === 'home') homeStatus();
  app.friendsPanel?.();
  joinRequests();
}

// ---------------------------------------------------------------- first visit

function welcome() {
  app.screen = 'welcome';
  let look = AVATARS[Math.floor(Math.random() * AVATARS.length)];
  const s = show(el(`<main class="welcome">
    <div class="hello"><h1 class="logo">Capsa<br>Banting</h1><p>${app.joining ? 'Your friend saved you a seat. Pick a name and sit down.' : 'Pull up a chair. Pick a face and a name your friends will recognise.'}</p>
      ${isIOS && !standalone ? '<p class="tip"><b>On iPhone and iPad:</b> tap Share, then "Add to Home Screen" and open the game from there first. It plays full screen and remembers you.</p>' : ''}</div>
    <form class="panel"><div class="faces" role="radiogroup" aria-label="Your face">${AVATARS.map((a) => `<button type="button" class="face" data-a="${a}" role="radio" aria-checked="${a === look}" aria-label="${a}">${avatar(a)}</button>`).join('')}</div>
      <label>Your name<input name="name" maxlength="14" autocomplete="off" autocapitalize="words" spellcheck="false" placeholder="2 to 14 letters" enterkeyhint="go"></label>
      <p class="err" role="alert"></p><button class="btn">Let's play</button><button type="button" class="text code">I already have a player</button></form></main>`));
  $('.faces', s).onclick = (e) => {
    const b = e.target.closest('[data-a]');
    if (!b) return;
    look = b.dataset.a;
    $$('[data-a]', s).forEach((x) => x.setAttribute('aria-checked', x === b));
  };
  const go = $('form .btn', s);
  hubFail = (text) => { $('.err', s).textContent = text; go.disabled = false; };
  $('form', s).onsubmit = (e) => {
    e.preventDefault();
    $('.err', s).textContent = '';
    go.disabled = true;
    const msg = { t: 'register', name: $('input', s).value, avatar: look };
    if (hub?.open && !store.token) hub.send(msg); else connect(msg);
  };
  $('.code', s).onclick = recover;
}

function recover() {
  const m = modal(`<h2>Bring back your player</h2><p>Type the recovery code from your other device. You can find it there under your name on the home screen.</p>
    <form><input name="code" autocomplete="off" autocapitalize="characters" spellcheck="false" placeholder="ABCD EFGH JKMN PQRS" aria-label="Recovery code"><p class="err" role="alert"></p><button class="btn">Continue</button></form>`, { cls: 'small' });
  const old = hubFail;
  $('form', m.el).onsubmit = (e) => {
    e.preventDefault();
    hubFail = (t) => { $('.err', m.el).textContent = t; if (app.screen === 'welcome') old?.(''); };
    const wait = setInterval(() => { if (!hubFail) { clearInterval(wait); m.close(); } }, 100);
    setTimeout(() => clearInterval(wait), 15000);
    store.me = null;
    connect({ t: 'recover', token: $('input', m.el).value });
  };
}

// ---------------------------------------------------------------- home

function home() {
  app.screen = 'home';
  app.table = null;
  const { me } = app;
  const saved = LocalTable.saved();
  const s = show(el(`<main class="home"><div class="scene">${LAMP}<div class="beam"></div><div class="fan"></div></div>
    <header><button class="me"><span class="face">${avatar(me.avatar)}</span><b>${esc(me.name)}</b><span>#${me.id}</span></button><i></i>
      <button class="ico sound" aria-label="Sound">${icon('sound')}</button></header>
    <section><h1 class="logo">Capsa<br>Banting</h1>
      <div class="cta"><button class="btn solo">Singleplayer</button><button class="btn red multi">Multiplayer</button></div>
      <div class="extra">${saved ? '<button class="ghost resume">Continue your match</button>' : ''}<button class="ghost back" hidden>Return to your table</button><button class="ghost soon" hidden></button></div>
      <nav><button class="text friends">Friends <em></em></button><button class="text hist">History</button><button class="text help">How to play</button></nav></section></main>`));
  [28, 32, 36, 40, 44].forEach((c, i) => { const d = cardEl(c + 3); d.classList.add('open'); d.style.setProperty('--i', i - 2); $('.fan', s).append(d); });
  $('.sound', s).onclick = soundPanel;
  $('.me', s).onclick = profile;
  $('.solo', s).onclick = () => players(true);
  $('.multi', s).onclick = () => players(false);
  $('.friends', s).onclick = () => friends();
  $('.hist', s).onclick = historyPanel;
  $('.help', s).onclick = help;
  if (saved) $('.resume', s).onclick = () => playSolo({ saved });
  $('.back', s).onclick = () => join(app.social.room);
  $('.soon', s).onclick = () => friends();
  homeStatus();
}

function homeStatus() {
  const f = $('.home .friends em');
  if (!f) return;
  const { social } = app;
  const on = social?.friends.filter((x) => x.online).length || 0;
  const ask1 = social?.requests.length || 0;
  f.textContent = !app.online ? 'offline' : ask1 ? `${ask1} new` : on ? `${on} online` : '';
  f.className = ask1 && app.online ? 'new' : app.online ? 'on' : '';
  $('.home .back').hidden = !(app.online && social?.room);
  const soon = $('.home .soon');
  soon.hidden = !(app.online && social?.next);
  if (social?.next) soon.innerHTML = `<b>You join ${esc(social.next.name)} next round</b>`;
}

function profile() {
  const { me } = app;
  let look = me.avatar;
  const m = modal(`<h2>Your player</h2><div class="faces">${AVATARS.map((a) => `<button class="face" data-a="${a}" role="radio" aria-checked="${a === look}" aria-label="${a}">${avatar(a)}</button>`).join('')}</div>
    <form><label>Name<input name="name" maxlength="14" autocomplete="off" spellcheck="false" value="${esc(me.name)}"></label><button class="btn">Save</button></form>
    <p>Your ID is <b>#${me.id}</b>. Friends can add you with your name or this ID.</p>
    <div class="secret"><p><b>Recovery code</b> to use this player on another device. Keep it private: anyone who has it can play as you.</p><button class="ghost reveal">Show code</button></div>`, { cls: 'mid' });
  $('.faces', m.el).onclick = (e) => {
    const b = e.target.closest('[data-a]');
    if (!b) return;
    look = b.dataset.a;
    $$('[data-a]', m.el).forEach((x) => x.setAttribute('aria-checked', x === b));
  };
  $('.reveal', m.el).onclick = (e) => e.target.replaceWith(el(`<p class="codeword">${spaced(store.token)}</p>`));
  $('form', m.el).onsubmit = (e) => {
    e.preventDefault();
    if (!app.online) { toast('You are offline. Try again when you are connected.', { kind: 'bad' }); return; }
    hub.send({ t: 'profile', name: $('input', m.el).value, avatar: look });
    m.close();
  };
}

// ---------------------------------------------------------------- setting up a match

function backable(title, back) {
  const s = el(`<main class="setup"><header><button class="ico back" aria-label="Back">${icon('back')}</button><h1>${title}</h1><i></i><span class="what"></span></header><div class="body"></div></main>`);
  $('.back', s).onclick = back;
  return show(s);
}

function players(solo) {
  if (!solo && !app.online) { toast("You're offline. Multiplayer needs an internet connection.", { kind: 'bad' }); return; }
  app.screen = 'players';
  const s = backable('How many players?', home);
  $('.what', s).textContent = solo ? 'Singleplayer' : 'Multiplayer';
  const seat = { 2: [[50, 6], [50, 94]], 3: [[8, 40], [92, 40], [50, 94]], 4: [[50, 6], [8, 50], [92, 50], [50, 94]] };
  const faces = [...AVATARS.filter((a) => a !== app.me.avatar)];
  $('.body', s).append(el(`<div class="counts">${[2, 3, 4].map((n) => `<button class="panel" data-n="${n}"><span class="mini"><span class="felt">${kawung('#fff', 20)}</span>${seat[n].map(([x, y], i) => `<span class="face" style="left:${x}%;top:${y}%">${avatar(i === n - 1 ? app.me.avatar : faces[i])}</span>`).join('')}</span><b>${n} players</b><small>${solo ? `You and ${n - 1} bot${n > 2 ? 's' : ''}` : `You and ${n - 1} friend${n > 2 ? 's' : ''}`}</small></button>`).join('')}</div>`));
  $('.counts', s).onclick = (e) => { const b = e.target.closest('[data-n]'); if (b) rules(solo, +b.dataset.n); };
}

function rules(solo, n) {
  app.screen = 'rules';
  const key = solo ? 'rules.solo' : 'rules.multi';
  const r = cleanRules(store.read(key, {}));
  const s = backable('Rule Settings', () => players(solo));
  $('.what', s).textContent = `${solo ? 'Singleplayer' : 'Multiplayer'}, ${n} players`;
  const body = $('.body', s);
  const form = rulesForm(r, solo);
  body.append(form);
  form.append(el(`<div class="go${solo ? '' : ' up'}"><button class="btn">${solo ? 'Deal the cards' : 'Open the table'}</button>${solo ? '' : '<p>Next: invite friends or add bots</p>'}</div>`));
  $('.go .btn', s).onclick = (e) => {
    store.write(key, r);
    if (solo) playSolo({ n, rules: r });
    else { e.target.disabled = true; hub.send({ t: 'create', n, rules: r }); setTimeout(() => { e.target.disabled = false; }, 4000); }
  };
}

function sit(solo) {
  app.screen = 'table';
  const table = new TableScreen({
    solo,
    exit: () => { table.destroy(); if (app.table === table) home(); },
    addFriend: () => friends(true),
    changed: () => { if (app.table === table) app.friendsPanel?.(); },
    uninvite: (id) => hub.send({ t: 'uninvite', id }),
    shareLink: (code) => share("Join my Capsa Banting table!", `${location.origin}/?join=${code}`),
  });
  app.table?.destroy();
  app.table = table;
  show(table.el);
  return table;
}

async function playSolo(opts) {
  if (!opts.saved && LocalTable.saved() && !await ask('Start a new match?', 'You have an unfinished match. Starting a new one replaces it.', 'New match')) return;
  const table = sit(true);
  table.ctrl = new LocalTable({ ...opts, me: app.me }, (m) => { soloPlayed(m); table.message(m); });
  table.ctrl.start();
}

function join(code) {
  if (app.table && !app.table.solo && app.table.code === code) return;
  const table = sit(false);
  table.code = code;
  const line = new Line(`/ws/room/${code}`, {
    hello: () => ({ t: 'hello', token: store.token }),
    status: (on) => table.offline(!on),
    message: (m) => table.message(m),
  });
  table.ctrl = { send: (m) => line.send(m), close: () => setTimeout(() => line.close(), 60) };
}

// Friends who would like a seat at your table. One pop-up each, gone once it is settled.
const doors = new Map();
function joinRequests() {
  const asks = (app.online && app.table && !app.table.solo && app.social?.asks) || [];
  // The question changes when a match starts or ends in the meantime: an empty seat, or a bot that has to go.
  for (const [id, d] of doors) if (!asks.some((u) => u.id === id && u.seat === d.seat)) { doors.delete(id); d.box.close(); }
  for (const u of asks) {
    if (doors.has(u.id)) continue;
    const next = u.seat === 'next';
    if (next && doors.size) break; // one at a time while you are playing
    const [face, name] = [avatar(u.avatar), esc(u.name)];
    let box;
    if (next) { // a slim card at the top, so the match goes on underneath
      box = { el: el(`<div class="knock panel" role="dialog"><span class="face">${face}</span><div><b>${name} wants to join next round</b><small>Kick a bot to make room?</small></div><span class="row"><button class="ghost no">No</button><button class="btn yes">Kick a bot</button></span></div>`) };
      box.close = () => { box.el.classList.add('bye'); setTimeout(() => box.el.remove(), 180); };
      $('#layer').append(box.el);
    } else {
      const bot = u.seat === 'bot';
      box = modal(`<span class="face big">${face}</span><h2>${name} wants to join</h2><p>${bot ? 'The table is full. Kick a bot to make room for them?' : 'Give them an empty seat at your table?'}</p><div class="row"><button class="ghost no">${bot ? 'Keep the bots' : 'Not now'}</button><button class="btn yes">${bot ? 'Kick a bot' : 'Let them in'}</button></div>`,
        { cls: 'small', sticky: true });
    }
    if (!app.knocked.has(u.id)) sfx('join');
    app.knocked.add(u.id);
    doors.set(u.id, { box, seat: u.seat });
    const answer = (t) => () => { hub.send({ t, id: u.id }); app.knocked.delete(u.id); box.close(); };
    $('.no', box.el).onclick = answer('refuse');
    $('.yes', box.el).onclick = answer('invite');
  }
  for (const id of app.knocked) if (!asks.some((u) => u.id === id)) app.knocked.delete(id);
}

function invited(m) {
  sfx('join');
  app.invite?.box.close();
  app.invite = null;
  if (m.asked && !app.table) { // you asked for this seat, so go straight there
    $$('.veil').forEach((v) => v.remove());
    app.friendsPanel = null;
    toast(`${m.from.name} let you in.`);
    join(m.room);
    return;
  }
  const box = modal(`<span class="face big">${avatar(m.from.avatar)}</span><h2>${esc(m.from.name)} saved you a seat</h2><p>Join their table?</p><div class="row"><button class="ghost no">Not now</button><button class="btn yes">Join</button></div>`,
    { cls: 'small', sticky: true });
  const inv = { room: m.room, box }; // box: whichever pop-up about this invitation is open
  app.invite = inv;
  $('.no', box.el).onclick = () => { hub.send({ t: 'decline', room: m.room }); app.invite = null; box.close(); };
  $('.yes', box.el).onclick = async () => {
    box.close();
    const t = app.table;
    if (t?.st?.phase === 'playing' && !await ask('Leave this match?', t.solo ? 'Your match is saved for later.' : 'A bot will play the rest of it for you.', 'Leave and join', 'Cancel', (b) => { inv.box = b; })) return;
    if (app.invite !== inv) return; // taken back in the meantime
    app.invite = null;
    if (t && !t.solo) t.ctrl.send({ t: 'leave' });
    join(m.room);
  };
}

// The invitation on screen was taken back.
function uninvited(room) {
  if (app.invite?.room !== room) return;
  app.invite.box.close();
  app.invite = null;
  sfx('pass');
  const p = modal('<h2>Your invitation has been cancelled</h2><button class="btn ok">OK</button>', { cls: 'small', sticky: true });
  $('.ok', p.el).onclick = p.close;
  setTimeout(p.close, 6000); // never in the way of a running match for long
}

// ---------------------------------------------------------------- friends

function friends(inviting = false) {
  if (!app.online) { toast("You're offline. Friends will be back when you reconnect.", { kind: 'bad' }); return; }
  let level = store.read('bot', 'medium');
  const m = modal(`<h2>${inviting ? 'Invite a friend' : 'Friends'}</h2>
    ${inviting ? `<section class="addbot" hidden><h3>Or play with bots</h3><p>Friends can still ask to join later and take a bot's seat.</p>
      <div class="seg" role="group" aria-label="Bot Difficulty">${LEVELS.map(([v, t]) => `<button data-lv="${v}" data-quiet aria-pressed="${v === level}">${t}</button>`).join('')}</div>
      <button class="btn" data-bot>Add Bot</button><small></small></section>` : ''}
    <div class="flist"></div>
    <form class="line"><input placeholder="Name or #ID" aria-label="Friend's name or ID" autocomplete="off" spellcheck="false" maxlength="20" enterkeyhint="send"><button class="btn">Add</button></form>
    <button class="ghost wide link">${inviting ? 'Share invite link' : 'Share my friend link'}</button>`, { cls: `mid${inviting ? ' inviting' : ''}`, onClose: () => { app.friendsPanel = null; clearInterval(fresh); } });
  const fresh = setInterval(() => { if (!m.el.isConnected) clearInterval(fresh); else if (app.online) hub.send({ t: 'social' }); }, 30000);
  hub.send({ t: 'social' }); // so "last played" is up to date
  const asked = new Set(); // invited or taken back just now, before the table confirms it
  const dropped = new Set();
  const row = (u, side, sub, last = '') => `<div class="friend${u.online ? '' : ' away'}"><span class="face">${avatar(u.avatar)}</span><div><b>${esc(u.name)}</b><small class="${u.online ? 'on' : ''}">${sub || (u.playing ? 'At a table' : u.online ? 'Online' : 'Offline')}</small>${last}</div>${side}</div>`;
  const lastPlayed = (u) => `<small>${u.played == null ? 'Last played: no record yet' : `Last played ${agoText(u.played + Date.now() - app.socialAt)}`}</small>`;
  const draw = () => {
    const { friends: fs, requests, sent, asked: knocked = [], next } = app.social;
    const st = app.table?.st;
    if (inviting) {
      const free = st ? st.seats.filter((s) => !s).length : 0;
      if (!free || st.phase !== 'lobby') { m.close(); return; } // every seat is taken
      $('.addbot', m.el).hidden = !st.host;
      $('.addbot small', m.el).textContent = `${free} empty seat${free > 1 ? 's' : ''} left`;
    }
    const seated = new Set((st?.seats || []).filter(Boolean).map((s) => s.id));
    const guests = st?.invited || [];
    const waiting = new Set([...asked, ...guests.map((u) => u.id)].filter((id) => !dropped.has(id)));
    const mayCancel = (id) => st?.host || asked.has(id) || guests.some((g) => g.id === id && g.by === app.me.id);
    $('.flist', m.el).innerHTML = [
      ...requests.map((u) => row(u, `<button class="ghost" data-no="${u.id}">Decline</button><button class="btn" data-ok="${u.id}">Accept</button>`, 'Wants to be your friend')),
      ...fs.map((u) => row(u, !inviting ? (next?.id === u.id ? '<button class="ghost" data-unwait>Cancel</button>'
        : knocked.includes(u.id) ? `<em>Requested</em><button class="text" data-unask="${u.id}">Cancel</button>`
        : u.free || u.bots ? `<button class="btn" data-ask="${u.id}">Request Join</button>` : `<button class="text" data-rm="${u.id}">Remove</button>`)
        : seated.has(u.id) ? '<em>Seated</em>' : waiting.has(u.id) ? `<em>Waiting</em>${mayCancel(u.id) ? `<button class="text" data-uninv="${u.id}">Cancel</button>` : ''}` : `<button class="btn" data-inv="${u.id}">Invite</button>`,
      inviting ? '' : next?.id === u.id ? 'You join next round' : u.free ? `At a table, ${u.free} seat${u.free > 1 ? 's' : ''} open` : u.bots ? `At a table with ${u.bots} bot${u.bots > 1 ? 's' : ''}` : '', lastPlayed(u))),
      ...sent.map((u) => row(u, `<button class="text" data-no="${u.id}">Cancel</button>`, 'Request sent')),
    ].join('') || `<p class="none">${inviting ? 'No friends here yet. Share the invite link below: whoever opens it becomes your friend and gets a seat.' : 'No friends here yet. Add one by name or ID, or share your link.'}</p>`;
  };
  app.friendsPanel = draw;
  draw();
  m.el.addEventListener('click', async (e) => {
    const d = e.target.closest('button')?.dataset;
    if (!d) return;
    if (d.ok) hub.send({ t: 'accept', id: +d.ok });
    if (d.no) hub.send({ t: 'reject', id: +d.no });
    if (d.uninv) { asked.delete(+d.uninv); dropped.add(+d.uninv); hub.send({ t: 'uninvite', id: +d.uninv }); draw(); }
    if (d.inv) { asked.add(+d.inv); dropped.delete(+d.inv); hub.send({ t: 'invite', id: +d.inv }); draw(); }
    if (d.ask) hub.send({ t: 'ask', id: +d.ask });
    if ('unwait' in d) hub.send({ t: 'unwait' });
    if (d.lv) {
      level = d.lv;
      store.write('bot', level);
      sfx('tick');
      $$('[data-lv]', m.el).forEach((x) => x.setAttribute('aria-pressed', x.dataset.lv === level));
    }
    if ('bot' in d) app.table?.ctrl.send({ t: 'bot', level });
    if (d.unask) hub.send({ t: 'unask', id: +d.unask });
    if (d.rm) {
      const u = app.social.friends.find((x) => x.id === +d.rm);
      if (u && await ask(`Remove ${u.name}?`, 'You can add each other again at any time.', 'Remove')) hub.send({ t: 'unfriend', id: u.id });
    }
  });
  $('form', m.el).onsubmit = (e) => {
    e.preventDefault();
    const i = $('input', m.el);
    if (i.value.trim()) hub.send({ t: 'add', who: i.value });
    i.value = '';
  };
  $('.link', m.el).onclick = () => (inviting ? app.table.shareLink(app.table.st.code)
    : share('Add me on Capsa Banting!', `${location.origin}/?friend=${app.me.id}`));
}

// ---------------------------------------------------------------- history and help

function historyPanel() {
  const all = store.history;
  const wins = all.filter((h) => h.place === 1).length;
  const day = new Intl.DateTimeFormat('en', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });
  modal(`<h2>History</h2>${all.length ? `<p class="stats"><span><b>${all.length}</b> ${all.length === 1 ? 'match' : 'matches'}</span><span><b>${wins}</b> ${wins === 1 ? 'win' : 'wins'}</span><span><b>${Math.round((100 * wins) / all.length)}%</b> win rate</span></p>
    <div class="hlist">${all.slice(0, 60).map((h) => `<div><b class="pl p${h.place - 1}">${['1st', '2nd', '3rd', '4th'][h.place - 1]}</b><div><b>${h.solo ? 'Singleplayer' : 'Multiplayer'}, ${h.n} players</b><small>${esc(h.names.join(', '))}</small></div><time>${day.format(h.at)}</time></div>`).join('')}</div>`
    : '<p class="none">Your finished matches will show up here.</p>'}`, { cls: 'mid' });
}

function help() {
  const c = (s) => `<span class="mc">${s.split(' ').map((x) => `<i data-c="${x}"></i>`).join('')}</span>`;
  const m = modal(`<h2>How to play</h2><div class="help">
    <p>Get rid of all 13 cards before everyone else. Play goes on until only one player still has cards.</p>
    <h3>Card order</h3><p>3 is the lowest number, then 4 to 10, J, Q, K, A, and 2 is the highest. For equal numbers: Diamond, Club, Heart, Spade, with Spade the highest.</p>
    <h3>A round</h3><p>Whoever holds the lowest card starts, and that card must be in the first play. Everyone then plays the same number of cards, but stronger, or passes. After you pass, you wait until the round is over. The last player standing starts the next round with anything they like.</p>
    <h3>What you can play</h3>
    <table><tr><td>Single</td><td>${c('7H')}</td></tr><tr><td>Pair</td><td>${c('9C 9S')}</td></tr><tr><td>Three of a Kind</td><td>${c('5D 5H 5S')}</td></tr></table>
    <p>Five-card combos, weakest first. A stronger kind beats any weaker kind:</p>
    <table>${[['Straight', '4D 5S 6H 7C 8D'], ['Flush', '3H 6H 9H JH AH'], ['Full House', '8D 8C 8S KH KS'], ['Four of a Kind', '6D 6C 6H 6S 3C'], ['Straight Flush', '5S 6S 7S 8S 9S'], ['Royal Flush', '10D JD QD KD AD'], ['Royal Straight Flush', 'JS QS KS AS 2S']].map(([n, x]) => `<tr><td>${n}</td><td>${c(x)}</td></tr>`).join('')}</table>
    <p><b>Straights</b> are compared by their last card, so J Q K A 2 is the highest and A 2 3 4 5 the lowest. Q K A 2 3 and K A 2 3 4 are not straights. <b>Flushes</b> and <b>Straight Flushes</b> are compared by symbol first, then by highest number.</p>
    <h3>Bombs</h3><p>With Play Bomb on, Four of a Kind or higher can beat a Single 2. Every time one is played, anywhere, the 2 flips between highest and lowest card. While 2 is the lowest, single cards can't be bombed.</p>
    <h3>Helpers</h3><p>The buttons above your cards show the combos you hold. Press one again to see the next option. Faded ones cannot be played right now, but you can still select them to arrange your cards. You can choose cards before it is your turn. Rank, Suit and Combos arrange your hand. You can also drag cards yourself: select a few first and they move together. Press anywhere else to unselect them. Reset puts everything back in rank order.</p></div>`, { cls: 'mid' });
  const R = ['3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K', 'A', '2'];
  $$('[data-c]', m.el).forEach((i) => { const x = i.dataset.c; i.replaceWith(cardEl(R.indexOf(x.slice(0, -1)) * 4 + 'DCHS'.indexOf(x.slice(-1)))); });
}

// ---------------------------------------------------------------- start

$('#room').innerHTML = kawung('#fff', 52);
onResize(() => {});
layout();
if (app.me && store.token) { home(); connect(); } else if (store.token) { welcome(); connect(); } else welcome();
if ('serviceWorker' in navigator && location.hostname !== 'localhost') navigator.serviceWorker.register('/sw.js').catch(() => {});
document.fonts?.ready.then(layout);
if (location.hostname === 'localhost') window.__app = app;
export { RULES };
