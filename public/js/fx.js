// The big moments: light rays, shock rings, sparks, screen shake and slamming titles.
import { T, TYPE_NAMES } from '../shared/engine.js';
import { SHOCK_MS } from '../shared/match.js';
import { cardEl } from './art.js';
import { duck, sfx } from './audio.js';
import { $, calm, el, view } from './ui.js';

const WARM = ['#ffe2a0', '#f4b860', '#ff7a4d', '#fff6e0'];
const ICE = ['#dff6fb', '#9fd8e6', '#6fb9cc', '#ffffff'];
const ROYAL = ['#ffe2a0', '#f4b860', '#ff7a4d', '#9fd8e6', '#d99aff', '#ffffff'];

let canvas;
let parts = [];
let running = false;

function burst(x, y, n, colors, power = 1, spread = Math.PI * 2, dir = 0) {
  if (calm.matches) n = Math.ceil(n / 4);
  for (let i = 0; i < n; i++) {
    const a = dir + (Math.random() - 0.5) * spread;
    const v = (90 + Math.random() * 420) * power;
    parts.push({
      x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v * 0.8, life: 0, max: 0.5 + Math.random() * 0.9,
      size: 2 + Math.random() * 4.5, color: colors[i % colors.length], spin: Math.random() * 6, long: Math.random() < 0.6,
    });
  }
  if (!running) loop();
}

function loop() {
  running = true;
  let last = performance.now();
  const dpr = Math.min(2, devicePixelRatio * view.s);
  const c = canvas.getContext('2d');
  const frame = (t) => {
    const dt = Math.min(0.04, (t - last) / 1000);
    last = t;
    const w = Math.round(view.W * dpr);
    const h = Math.round(view.H * dpr);
    if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
    c.setTransform(dpr, 0, 0, dpr, 0, 0);
    c.clearRect(0, 0, view.W, view.H);
    parts = parts.filter((p) => (p.life += dt) < p.max);
    for (const p of parts) {
      p.vx *= 1 - 2.4 * dt;
      p.vy = p.vy * (1 - 2.2 * dt) + 260 * dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.spin += dt * 5;
      c.save();
      c.globalAlpha = Math.min(1, (1 - p.life / p.max) * 1.8);
      c.fillStyle = p.color;
      c.translate(p.x, p.y);
      c.rotate(p.long ? Math.atan2(p.vy, p.vx) : p.spin);
      if (p.long) c.fillRect(-p.size * 2, -p.size * 0.28, p.size * 4, p.size * 0.56);
      else { c.beginPath(); c.moveTo(-p.size, -p.size * 0.5); c.lineTo(p.size, 0); c.lineTo(-p.size * 0.5, p.size * 0.7); c.fill(); }
      c.restore();
    }
    if (parts.length && canvas.isConnected) requestAnimationFrame(frame);
    else { running = false; parts = []; c.clearRect(0, 0, view.W, view.H); }
  };
  requestAnimationFrame(frame);
}

export function mount(host) {
  canvas = el('<canvas class="sparks"></canvas>');
  host.append(canvas);
}

export function shake(host, level) {
  if (calm.matches) return;
  const px = [0, 3, 5, 9, 11, 13, 15][level] || 3;
  const keys = Array.from({ length: 11 }, (_, i) => {
    const k = (1 - i / 10) * px;
    return { transform: i === 10 ? 'none' : `translate(${(Math.random() - 0.5) * 2 * k}px,${(Math.random() - 0.5) * 2 * k}px) rotate(${(Math.random() - 0.5) * k * 0.08}deg)` };
  });
  host.animate(keys, { duration: 260 + level * 90, easing: 'linear' });
}

const buzz = (p) => { try { navigator.vibrate?.(p); } catch { /* not allowed */ } };

const NUMBERS = { 1: 'A mighty 2!', 2: 'Pair of 2s!', 3: 'Three 2s!' };
export function titleFor(ev) {
  return ev.type <= T.TRIPLE ? NUMBERS[ev.type] : TYPE_NAMES[ev.type];
}

// Plays the effect for a card play and resolves when the table may go on.
export async function shock(host, ev, pile, at) {
  const lv = ev.shock;
  const [x, y] = at;
  if (ev.icy) {
    sfx('ice');
    burst(x, y, 22, ICE, 0.5);
    return 0;
  }
  if (!lv) return 0;
  const ms = SHOCK_MS[lv] + (ev.flip && lv >= 3 ? 700 : 0);
  if (lv < 3) {
    sfx(lv === 1 ? 'shock1' : 'shock2');
    duck(lv === 1 ? 0.7 : 1.1, 0.35);
    buzz(lv === 1 ? 40 : [30, 30, 60]);
    const fx = el(`<div class="fx lv${lv}"><i class="ring"></i>${lv === 2 ? '<i class="ring b"></i>' : ''}<div class="slam">${titleFor(ev)}</div></div>`);
    fx.style.setProperty('--x', `${x}px`);
    fx.style.setProperty('--y', `${y}px`);
    host.append(fx);
    setTimeout(() => { shake(host, lv); burst(x, y, lv === 1 ? 34 : 60, WARM, lv === 1 ? 0.8 : 1.1); }, 150);
    setTimeout(() => fx.remove(), ms + 350);
    return ms;
  }

  // Four of a Kind and up take over the whole screen.
  const royal = lv >= 5;
  const colors = royal ? ROYAL : WARM;
  sfx(royal ? 'royal' : 'bomb');
  duck(ms / 1000, 0.08);
  buzz(royal ? [40, 40, 60, 40, 160] : [30, 40, 140]);
  const land = view.land;
  const cw = Math.min(land ? 92 : 74, (view.H - 180) / 1.42 / (land ? 1.35 : 1.6));
  const step = cw * 0.8;
  const cy = land ? Math.max(84, view.H * 0.36) : view.H * 0.34;
  const fx = el(`<div class="fx big lv${lv}${royal ? ' royal' : ''}">
    <div class="dark"></div><div class="rays"></div><i class="ring"></i><i class="ring b"></i><i class="ring c"></i>
    <div class="hero"></div><div class="slam">${titleFor(ev)}</div>
    ${ev.flip ? `<div class="flip ${ev.low ? 'cold' : 'gold'}"><span></span><div><b>${ev.low ? '2 is now the lowest card' : '2 is the highest card again'}</b><small>Until the next bomb</small></div></div>` : ''}</div>`);
  fx.style.setProperty('--x', `${view.W / 2}px`);
  fx.style.setProperty('--y', `${cy}px`);
  const hero = $('.hero', fx);
  ev.cards.forEach((c, i) => {
    const d = cardEl(c);
    const k = i - 2;
    d.style.cssText = `--w:${cw}px;left:${-cw / 2 + k * step}px;top:${-cw * 0.71 + Math.abs(k) * 5}px;--r:${k * 6}deg;animation-delay:${i * 45}ms`;
    hero.append(d);
  });
  if (ev.flip) $('.flip>span', fx).append(cardEl(48 + 3));
  host.append(fx);
  host.classList.add('hush');
  setTimeout(() => host.classList.remove('hush'), ms);
  setTimeout(() => {
    shake(host, lv);
    burst(view.W / 2, cy, 90 + lv * 25, colors, 1.7);
  }, 380);
  if (royal) for (const k of [0, 1, 2, 3]) setTimeout(() => burst(view.W * (0.15 + 0.23 * k), view.H * 0.95, 40, colors, 1.5, 0.9, -Math.PI / 2), 750 + k * 260);
  if (ev.flip) setTimeout(() => { sfx(ev.low ? 'freeze' : 'shatter'); burst(view.W / 2 - 100, view.H * 0.86, 40, ev.low ? ICE : WARM, 0.7); }, ms - 1500);
  setTimeout(() => { fx.classList.add('bye'); setTimeout(() => fx.remove(), 320); }, ms);
  return ms;
}

export function celebrate() {
  const y = view.H * 0.3;
  for (const k of [0.15, 0.5, 0.85]) setTimeout(() => burst(view.W * k, y, 60, ROYAL, 1.1), k * 500);
}
