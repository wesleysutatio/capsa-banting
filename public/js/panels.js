// Rule settings, sound and chat panels.
import { TRACKS, playTrack, prefs, savePrefs, sfx } from './audio.js';
import { avatar, icon } from './art.js';
import { $, $$, el, esc, modal } from './ui.js';

const ONOFF = [[true, 'ON'], [false, 'OFF']];
export const RULES = [
  { k: 'triple', name: 'Play Three of a Kind', opts: ONOFF, text: 'Three cards of the same number can be played on their own.' },
  { k: 'bomb', name: 'Play Bomb', opts: ONOFF, text: 'Four of a Kind or higher can beat a Single 2. Every bomb flips the 2 between highest and lowest card.' },
  { k: 'finish2', name: 'Finish with a 2', opts: ONOFF, text: 'Your last play can be a Single, Pair or Three 2s. When OFF, that only works while 2 is the lowest card.' },
  { k: 'timer', name: 'Timer', only: 'multi', opts: [[10, '10s'], [15, '15s'], [20, '20s'], [0, 'OFF']], text: 'How long each player has to make a move.' },
  { k: 'counts', name: 'Display Opponent Cards', only: 'multi', opts: ONOFF, text: 'Shows how many cards each opponent still has.' },
  { k: 'reveal', name: 'Show Opponent Remaining Cards', opts: ONOFF, text: "Once you finish, watch the others' cards. For 3-4 players." },
  { k: 'ai', name: 'Bot Difficulty', only: 'solo', opts: [['easy', 'Easy'], ['medium', 'Medium'], ['hard', 'Hard'], ['insane', 'Insane']], text: 'How clever the bots are. They never see your cards, even on Insane.' },
];
export const LEVELS = RULES.find((r) => r.k === 'ai').opts;
export const rulesFor = (solo) => RULES.filter((r) => !r.only || r.only === (solo ? 'solo' : 'multi'));
const word = (r, v) => r.opts.find((o) => o[0] === v)?.[1] ?? '';
export const ruleChanges = (a, b, solo) => rulesFor(solo).filter((r) => a[r.k] !== b[r.k]).map((r) => `${r.name} ${word(r, b[r.k])}`);
export const ruleChips = (rules, solo) => rulesFor(solo).map((r) => `<span>${r.name} <b>${word(r, rules[r.k])}</b></span>`).join('');

export function rulesForm(rules, solo, onChange) {
  const box = el(`<div class="rules">${rulesFor(solo).map((r) => `<div class="rule"><div class="rt${r.opts.length > 2 ? '' : ' two'}"><h3>${r.name}</h3>
    <div class="seg${r.opts.length > 2 ? ' wide' : ''}" data-k="${r.k}" role="group" aria-label="${r.name}">${r.opts.map(([v, t], i) => `<button data-i="${i}" data-quiet class="${t === 'OFF' ? 'neg' : ''}" aria-pressed="${rules[r.k] === v}">${t}</button>`).join('')}</div></div>
    <p>${r.text}</p></div>`).join('')}</div>`);
  box.addEventListener('click', (e) => {
    const b = e.target.closest('button[data-i]');
    if (!b) return;
    const g = b.parentNode;
    const r = RULES.find((x) => x.k === g.dataset.k);
    const v = r.opts[b.dataset.i][0];
    if (rules[r.k] === v) return;
    rules[r.k] = v;
    sfx('tick');
    $$('button', g).forEach((x) => x.setAttribute('aria-pressed', x === b));
    onChange?.(rules);
  });
  return box;
}

export function soundPanel() {
  const m = modal(`<h2>Sound</h2>
    <label class="vol"><span>Music</span><input type="range" min="0" max="1" step="0.01" value="${prefs.music}" data-p="music" aria-label="Music volume"></label>
    <label class="vol"><span>Effects</span><input type="range" min="0" max="1" step="0.01" value="${prefs.fx}" data-p="fx" aria-label="Effects volume"></label>
    <div class="tracks">${TRACKS.map(([, t], i) => `<button class="ghost" data-t="${i}" aria-pressed="${i === prefs.track}">${t}</button>`).join('')}</div>
    <p class="dim">No sound on iPhone? Check that Silent Mode is off.</p>`, { cls: 'small' });
  m.el.addEventListener('input', (e) => { prefs[e.target.dataset.p] = +e.target.value; savePrefs(); });
  m.el.addEventListener('change', (e) => { if (e.target.dataset.p === 'fx') sfx('snap'); });
  m.el.addEventListener('click', (e) => {
    const b = e.target.closest('[data-t]');
    if (!b) return;
    if (prefs.music <= 0) { prefs.music = 0.5; $('[data-p=music]', m.el).value = 0.5; savePrefs(); }
    playTrack(b.dataset.t - prefs.track);
    $$('[data-t]', m.el).forEach((x) => x.setAttribute('aria-pressed', x === b));
  });
}

const PHRASES = ['Last Game', 'Nice one!', 'Hurry up!', 'So close...', 'Good game', 'Not again!', 'Who has 2s?', 'One more round?'];
const EMOTES = ['😂', '😭', '😎', '😡', '🔥', '👏'];

export function chatPanel({ lines, send, onClose }) {
  const p = el(`<section class="chat panel" aria-label="Table chat"><header><h2>Table chat</h2><button class="x" aria-label="Close chat">${icon('close')}</button></header>
    <div class="log"></div>
    <div class="phrases">${PHRASES.map((t) => `<button data-say="${t}">${t}</button>`).join('')}</div>
    <div class="emotes">${EMOTES.map((e) => `<button data-e="${e}" aria-label="Send ${e}">${e}</button>`).join('')}</div>
    <form><input maxlength="140" placeholder="Type a message" aria-label="Message" autocomplete="off" enterkeyhint="send"><button class="btn">Send</button></form></section>`);
  const log = $('.log', p);
  const add = (l) => {
    $('.none', log)?.remove();
    log.append(el(`<div class="line"><span class="face">${avatar(l.avatar)}</span><div><b>${esc(l.name)}</b>${esc(l.text)}</div></div>`));
    log.scrollTop = log.scrollHeight;
  };
  log.append(el('<div class="none">Say hello to the table.</div>'));
  lines.forEach(add);
  requestAnimationFrame(() => { log.scrollTop = log.scrollHeight; });
  $('.x', p).onclick = onClose;
  p.addEventListener('click', (e) => {
    const b = e.target.closest('[data-say],[data-e]');
    if (!b) return;
    if (b.dataset.say) send({ t: 'chat', text: b.dataset.say });
    else { send({ t: 'emote', e: b.dataset.e }); if (innerWidth < 900) onClose(); }
  });
  $('form', p).onsubmit = (e) => {
    e.preventDefault();
    const i = $('input', p);
    if (i.value.trim()) send({ t: 'chat', text: i.value });
    i.value = '';
  };
  return { el: p, add };
}
