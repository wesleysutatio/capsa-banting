// Checks that each bot level really is stronger than the one below it.
// node scripts/tournament.mjs [games per pairing] [Insane budget in ms] [weaker:stronger ...]
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import { availableParallelism } from 'node:os';
import { chooseMove } from '../public/shared/bots.js';
import { newMatch, play, pass } from '../public/shared/match.js';
import { DEFAULT_RULES } from '../public/shared/engine.js';

function run({ a, b, n, from, to, budget }) {
  let places = 0; let firsts = 0; let slow = 0;
  for (let g = from; g < to; g++) {
    const seats = Array.from({ length: n }, (_, i) => ((i + g) % 2 ? a : b));
    const m = newMatch({ n, rules: { ...DEFAULT_RULES, finish2: g % 4 > 0, triple: g % 3 > 0 } });
    while (!m.over) {
      const t = performance.now();
      const mv = chooseMove(m, m.turn, seats[m.turn], { budget });
      if (seats[m.turn] === b) slow = Math.max(slow, performance.now() - t);
      if (mv) play(m, m.turn, mv); else pass(m, m.turn);
    }
    if (seats[m.places[0]] === b) firsts++;
    m.places.forEach((s, p) => { if (seats[s] === b) places += p; });
  }
  return { places, firsts, slow };
}

if (!isMainThread) {
  parentPort.on('message', (job) => parentPort.postMessage(run(job)));
} else {
  const games = +process.argv[2] || 400;
  const budget = +process.argv[3] || 60;
  const list = process.argv.slice(4);
  const pairs = (list.length ? list : ['easy:medium', 'medium:hard', 'hard:insane']).map((x) => x.split(':'));
  const jobs = [];
  const totals = [];
  for (const [a, b] of pairs) for (const n of [2, 4]) {
    const t = { a, b, n, places: 0, firsts: 0, slow: 0 };
    totals.push(t);
    for (let from = 0; from < games; from += 10) jobs.push({ t, a, b, n, from, to: Math.min(games, from + 10), budget });
  }
  await Promise.all(Array.from({ length: availableParallelism() }, () => new Promise((done) => {
    const w = new Worker(new URL(import.meta.url), { workerData });
    let job;
    const next = () => { job = jobs.shift(); if (!job) { w.terminate(); done(); return; } const { t, ...msg } = job; w.postMessage(msg); };
    w.on('message', (r) => { job.t.places += r.places; job.t.firsts += r.firsts; job.t.slow = Math.max(job.t.slow, r.slow); next(); });
    next();
  })));
  for (const t of totals) {
    const avg = t.places / (games * t.n / 2) + 1;
    console.log(`${t.n}p ${t.b} vs ${t.a}: wins ${(100 * t.firsts / games).toFixed(1)}%, average place ${avg.toFixed(2)} (even ${(t.n + 1) / 2}), slowest move ${t.slow.toFixed(0)}ms`);
  }
}
