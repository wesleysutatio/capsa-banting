// Small helpers: the scaled stage, templates, pop-ups and messages.
import { icon } from './art.js';
import { sfx } from './audio.js';

export const $ = (s, r = document) => r.querySelector(s);
export const $$ = (s, r = document) => [...r.querySelectorAll(s)];
export const esc = (s) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
export const sleep = (ms) => new Promise((r) => { setTimeout(r, ms); });
export const calm = matchMedia('(prefers-reduced-motion: reduce)');

export function el(html) {
  const t = document.createElement('template');
  t.innerHTML = html.trim();
  return t.content.firstElementChild;
}

// The game is drawn on a stage with its own units, then scaled to fit any screen,
// so phones, tablets and laptops all get the same proportions.
export const view = { W: 844, H: 390, s: 1, land: true, x: 0, y: 0 };
const listeners = new Set();
export const onResize = (f) => { listeners.add(f); return () => listeners.delete(f); };

export function layout() {
  const active = document.activeElement;
  const r = $('#safe').getBoundingClientRect();
  // A phone keyboard must not reshuffle the table.
  if (active?.tagName === 'INPUT' && Math.abs(r.width - view.w) < 2 && r.height < view.h) return;
  const land = r.width > r.height;
  const s = Math.min(3, land ? Math.min(r.width / 760, r.height / 370) : Math.min(r.width / 390, r.height / 660));
  Object.assign(view, { w: r.width, h: r.height, s, land, W: r.width / s, H: r.height / s, x: r.left, y: r.top });
  const st = $('#stage');
  st.style.cssText = `width:${view.W}px;height:${view.H}px;transform:translate(${r.left}px,${r.top}px) scale(${s})`;
  document.body.classList.toggle('land', land);
  document.body.classList.toggle('port', !land);
  for (const f of listeners) f();
}
// Measured live, because phones can slide the page around while the keyboard is open.
export const toStage = (x, y) => {
  const r = $('#stage').getBoundingClientRect();
  return [(x - r.left) / view.s, (y - r.top) / view.s];
};

export function show(node) {
  $('#screen').replaceChildren(node);
  return node;
}

export function toast(text, { kind = '', ms = 2500 } = {}) {
  const box = $('#toasts');
  const t = el(`<div class="toast ${kind}">${esc(text)}</div>`);
  while (box.children.length > 2) box.firstChild.remove();
  box.append(t);
  setTimeout(() => { t.classList.add('bye'); setTimeout(() => t.remove(), 250); }, ms);
}

export function modal(html, { cls = '', onClose, sticky = false } = {}) {
  const m = el(`<div class="veil"><div class="modal panel ${cls}" role="dialog" aria-modal="true">${sticky ? '' : `<button class="x" aria-label="Close">${icon('close')}</button>`}${html}</div></div>`);
  let open = true;
  const close = () => {
    if (!open) return;
    open = false;
    m.classList.add('bye');
    setTimeout(() => m.remove(), 180);
    onClose?.();
  };
  m.addEventListener('click', (e) => { if (!sticky && (e.target === m || e.target.closest('.x'))) close(); });
  $('#layer').append(m);
  return { el: m, close };
}

export function ask(title, text, yes, no = 'Cancel', opened = null) {
  return new Promise((done) => {
    const m = modal(`<h2>${esc(title)}</h2><p>${esc(text)}</p><div class="row"><button class="ghost no">${esc(no)}</button><button class="btn yes">${esc(yes)}</button></div>`,
      { cls: 'small', onClose: () => done(false) });
    $('.no', m.el).onclick = m.close;
    $('.yes', m.el).onclick = () => { done(true); m.close(); };
    opened?.(m);
  });
}

export async function share(text, url) {
  if (navigator.share && matchMedia('(pointer: coarse)').matches) {
    try { await navigator.share({ title: 'Capsa Banting', text, url }); return; } catch (e) { if (e.name === 'AbortError') return; }
  }
  try {
    await navigator.clipboard.writeText(`${text} ${url}`);
    toast('Link copied. Paste it to your friend.');
  } catch { modal(`<h2>Your link</h2><p class="link">${esc(url)}</p>`, { cls: 'small' }); }
}

document.addEventListener('click', (e) => {
  const b = e.target.closest('button');
  if (b && !b.disabled && !('quiet' in b.dataset)) sfx('button');
});
document.addEventListener('focusout', () => setTimeout(() => { window.scrollTo(0, 0); layout(); }, 60));
document.addEventListener('gesturestart', (e) => e.preventDefault());
window.addEventListener('resize', layout);
window.addEventListener('orientationchange', () => setTimeout(layout, 250));
