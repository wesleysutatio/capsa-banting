// Counts how often a bot leads a Single lower than one it already led while everyone still had many cards.
// node scripts/order.mjs [games per level]
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import { chooseMove } from '../public/shared/bots.js';
import { DEFAULT_RULES, cardValue, classify } from '../public/shared/engine.js';
import { newMatch, pass, play } from '../public/shared/match.js';

const LEVELS = ['easy', 'medium', 'hard', 'insane'];
if (!isMainThread) {
  const { level, games } = workerData;
  let leads = 0; let wrong = 0; let bad = 0;
  for (let g = 0; g < games; g++) {
    const n = 2 + (g % 3);
    const m = newMatch({ n, rules: { ...DEFAULT_RULES, triple: g % 4 > 0, bomb: g % 5 > 0, finish2: g % 7 > 0 } });
    const top = Array(n).fill(null);
    let hit = false;
    while (!m.over) {
      const s = m.turn;
      const lead = !m.table;
      const calm = m.hands.every((h, i) => i === s || !h.length || h.length >= 4);
      const { low } = m;
      const mv = chooseMove(m, s, level, { budget: 40 });
      // A high Single right before the final play is a winning move, not a mistake.
      const last = mv && classify(m.hands[s].filter((c) => !mv.includes(c)));
      if (lead && calm && mv?.length === 1 && m.hands[s].length > 1 && !last) {
        const v = cardValue(mv[0], low);
        leads++;
        if (top[s] && top[s].low === low && v < top[s].v) { wrong++; hit = true; }
        if (!top[s] || top[s].low !== low || v > top[s].v) top[s] = { v, low };
      }
      if (mv) play(m, s, mv); else pass(m, s);
    }
    if (hit) bad++;
  }
  parentPort.postMessage({ level, games, leads, wrong, bad });
} else {
  const games = +process.argv[2] || 1000;
  const out = await Promise.all(LEVELS.map((level) => new Promise((done) => {
    new Worker(new URL(import.meta.url), { workerData: { level, games: level === 'insane' ? Math.ceil(games / 20) : games } }).on('message', done);
  })));
  for (const r of out) console.log(`${r.level}: ${r.wrong} of ${r.leads} calm Single leads out of order, in ${(100 * r.bad / r.games).toFixed(1)}% of ${r.games} matches`);
}
