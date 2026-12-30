// Music and sound effects. Browsers only allow sound after a first tap.
import { store } from './store.js';

const FX = ['tick', 'untick', 'button', 'snap', 'pass', 'riffle', 'deal', 'turn', 'warn', 'join', 'knock', 'pop', 'win',
  'finish', 'lose', 'shock1', 'shock2', 'bomb', 'royal', 'freeze', 'shatter', 'ice'];
export const TRACKS = [['lounge', 'Lounge'], ['rain', 'Rainy Window'], ['midnight', 'Midnight Warung'], ['kopi', 'Morning Kopi']];

export const prefs = { music: 0.55, fx: 0.8, track: 0, ...store.read('sound', {}) };
let ctx;
let musicBus;
let duckBus;
let fxBus;
let source;
let wanted = 0; // guards against two tracks starting at once
const buffers = {};

export function savePrefs() {
  store.write('sound', prefs);
  if (!ctx) return;
  musicBus.gain.setTargetAtTime(prefs.music ** 1.6 * 0.9, ctx.currentTime, 0.05);
  fxBus.gain.setTargetAtTime(prefs.fx ** 1.6 * 1.1, ctx.currentTime, 0.02);
  if (prefs.music > 0 && !source) playTrack();
}

const load = async (file) => ctx.decodeAudioData(await (await fetch(`/audio/${file}`)).arrayBuffer());

function unlock() {
  if (!ctx) {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    ctx = new AC();
    duckBus = ctx.createGain();
    musicBus = ctx.createGain();
    fxBus = ctx.createGain();
    duckBus.connect(musicBus).connect(ctx.destination);
    const limiter = ctx.createDynamicsCompressor();
    fxBus.connect(limiter).connect(ctx.destination);
    musicBus.gain.value = 0;
    fxBus.gain.value = prefs.fx ** 1.6 * 1.1;
    for (const n of FX) load(`${n}.wav`).then((b) => { buffers[n] = b; }).catch(() => {});
    savePrefs();
  }
  if (ctx.state !== 'running') ctx.resume().catch(() => {});
}
for (const e of ['pointerdown', 'pointerup', 'keydown']) window.addEventListener(e, unlock, { capture: true, passive: true });
document.addEventListener('visibilitychange', () => {
  if (!ctx) return;
  if (document.hidden) ctx.suspend(); else ctx.resume().catch(() => {});
});

export async function playTrack(step = 0) {
  prefs.track = (prefs.track + step + TRACKS.length) % TRACKS.length;
  store.write('sound', prefs);
  if (!ctx) return;
  const my = ++wanted;
  const old = source;
  source = null;
  if (old) { old.onended = null; try { old.stop(); } catch { /* not started */ } }
  if (prefs.music <= 0) return;
  try {
    const buffer = await load(`${TRACKS[prefs.track][0]}.mp3`);
    if (my !== wanted) return;
    source = ctx.createBufferSource();
    source.buffer = buffer;
    source.connect(duckBus);
    source.onended = () => { source = null; playTrack(1); };
    source.start(ctx.currentTime + 0.05);
  } catch { /* offline: the game simply stays quiet */ }
}

export function sfx(name, { gain = 1, rate = 1, delay = 0 } = {}) {
  if (!ctx || ctx.state !== 'running' || !buffers[name] || prefs.fx <= 0) return;
  const s = ctx.createBufferSource();
  s.buffer = buffers[name];
  s.playbackRate.value = rate;
  const g = ctx.createGain();
  g.gain.value = gain;
  s.connect(g).connect(fxBus);
  s.start(ctx.currentTime + delay);
}

// Pulls the music down for a moment so a big play has the room to itself.
export function duck(seconds, level = 0.18) {
  if (!ctx) return;
  const t = ctx.currentTime;
  duckBus.gain.cancelScheduledValues(t);
  duckBus.gain.setTargetAtTime(level, t, 0.06);
  duckBus.gain.setTargetAtTime(1, t + seconds, 0.6);
}
