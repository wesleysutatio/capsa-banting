// Computer players. They only ever use what a person at the table could know:
// their own hand, the cards already played, and how many cards each player holds.

import {
  T, TWO, allCombos, beats, cardValue, classify, isBomb, options, partition, rankValue, shuffledDeck, strength,
} from './engine.js';
import { activeSeats, canPass, legalPlays, pass, play } from './match.js';

export const LEVELS = ['easy', 'medium', 'hard', 'insane'];
export const BOT_NAMES = ['Sari', 'Joko', 'Putri', 'Bagus', 'Wulan', 'Tono'];

// Returns the cards to play, or null to pass.
export function chooseMove(m, seat, level, opts = {}) {
  const all = legalPlays(m, seat);
  if (!all.length) return null;
  const mayPass = canPass(m, seat);
  let legal = inOrder(m, seat, all, level);
  if (!legal.length) {
    if (mayPass) return null;
    legal = all;
  }
  if (level === 'easy') return easy(m, seat, legal, mayPass, opts.rng || Math.random);
  if (level === 'medium') return medium(m, seat, legal, mayPass);
  if (level === 'hard') return rate(m, seat, legal, mayPass)[0].cards;
  return lookAhead(m, seat, legal, mayPass, opts);
}

// The order in which every bot, at every level, spends its Singles, Pairs and Threes.
// While everyone still has many cards: from the lowest up. When somebody is running out:
// higher ones, so that player cannot get rid of their last cards.
// Leaves out the plays that break this order. Nothing left means: better to pass.
function inOrder(m, seat, legal, level) {
  const { low } = m;
  const hand = m.hands[seat];
  if (m.first !== null) return legal; // the first play is tied to the lowest card anyway
  const finish = legal.filter((c) => c.cards.length === hand.length);
  if (finish.length) return finish;
  // Insane works out for itself when a higher card is worth it to take over a round.
  if (m.table && level === 'insane') return legal;

  const min = minOpponent(m, seat);
  const { groups } = partition(hand, low, m.rules);
  const known = new Set([...hand, ...m.seen]);
  const beaten = (c) => { // could anyone still hold a higher Single?
    for (let x = 0; x < 52; x++) if (!known.has(x) && cardValue(x, low) > cardValue(c.cards[0], low)) return true;
    return m.rules.bomb && !low && c.rank === TWO && activeSeats(m).some((s) => s !== seat && m.hands[s].length >= 5);
  };
  const singles = legal.filter((c) => c.type === T.SINGLE);

  // A Single nobody can beat, followed by the last cards in one go, wins on the spot.
  if (level !== 'easy') {
    const sure = singles.find((c) => {
      const rest = classify(hand.filter((x) => x !== c.cards[0]));
      return rest && !beaten(c) && (m.rules.triple || rest.type !== T.TRIPLE)
        && (m.rules.finish2 || low || !rest.cards.every((x) => x >> 2 === TWO));
    });
    if (sure) return [sure];
  }

  let out = legal;
  for (const type of [T.SINGLE, T.PAIR, T.TRIPLE]) {
    const size = type; // one, two or three cards
    const mine = out.filter((c) => c.type === type);
    if (!mine.length) continue;
    // Turns until the player with the fewest cards could finish on this kind of play. 0: they cannot follow at all.
    const near = Math.max(0, min - size + 1);
    const others = out.filter((c) => c.type !== type);
    const loose = groups.filter((g) => g.type === type).map((g) => [...g.cards].sort().join());
    let from = mine.filter((c) => loose.includes([...c.cards].sort().join()));

    if (size === 1 && near === 1) {
      // Somebody has one card left. Lead something they cannot follow, otherwise go as high as possible.
      if (!m.table && others.some((c) => !isBomb(c))) { out = others; continue; }
      const top = from.reduce((a, b) => (!a || strength(b, low) > strength(a, low) ? b : a), null);
      if (!top || beaten(top)) from = mine;
    } else if (!from.length) {
      // Breaking up a bigger combination is a last resort when leading.
      if (!m.table && others.length) { out = others; continue; }
      if (m.table && (near >= 4 || !near)) {
        // Early on, a Pair or Three may be split to follow, but never five cards that belong together.
        const spare = new Set(groups.filter((g) => g.cards.length < 5).flatMap((g) => g.cards));
        out = [...others, ...mine.filter((c) => c.cards.every((x) => spare.has(x)))];
        continue;
      }
      from = mine;
    }
    from.sort((a, b) => strength(a, low) - strength(b, low));
    const n = from.length - 1;
    const at = near === 1 ? n : near === 2 ? Math.ceil(n / 2) : near === 3 ? Math.round(n / 3) : 0;
    out = [...others, from[at]];
  }
  return out;
}

const lowCost = (c, low) => c.cards.reduce((t, x) => t + cardValue(x, low), 0) / c.cards.length;

// Easy: plays whatever is cheapest, forgets good chances, rarely spots combos.
function easy(m, seat, legal, mayPass, rng) {
  if (mayPass && rng() < 0.35) return null;
  let pool = legal.filter((c) => c.cards.length < 5 || rng() < 0.12);
  if (!pool.length) pool = mayPass && rng() < 0.5 ? [] : legal;
  if (!pool.length) return null;
  pool = [...pool].sort((a, b) => a.cards.length - b.cards.length || lowCost(a, m.low) - lowCost(b, m.low));
  return pool[Math.floor(rng() * Math.min(3, pool.length))].cards;
}

const minOpponent = (m, seat) => Math.min(...activeSeats(m).filter((s) => s !== seat).map((s) => m.hands[s].length));

// Medium: plans its hand in groups and follows the plan, holding back its 2s.
function medium(m, seat, legal, mayPass) {
  const hand = m.hands[seat];
  const { groups } = partition(hand, m.low, m.rules);
  const key = (cards) => [...cards].sort((a, b) => a - b).join();
  const ok = new Set(legal.map((c) => key(c.cards)));
  const planned = groups.filter((g) => ok.has(key(g.cards)));
  const danger = minOpponent(m, seat) <= 3;
  const out = legal.find((c) => c.cards.length === hand.length);
  if (out) return out.cards;

  if (!m.table) {
    const pool = planned.length ? planned : legal;
    const score = (c) => {
      const s = lowCost(c, m.low) - c.cards.length * 3 + (isBomb(c) ? 30 : 0);
      return danger && c.cards.length === 1 ? s + 40 - 2 * lowCost(c, m.low) : s;
    };
    return pool.reduce((a, b) => (score(b) < score(a) ? b : a)).cards;
  }
  const holdsTop = (c) => c.cards.length < 5 && !m.low && c.cards.some((x) => x >> 2 === TWO);
  const tableValue = rankValue(m.table.cards[0] >> 2, m.low);
  const cheap = planned.filter((c) => danger || hand.length <= 5 || !(holdsTop(c) && tableValue < 9))
    .sort((a, b) => a.type - b.type || strength(a, m.low) - strength(b, m.low));
  if (cheap.length) return cheap[0].cards;
  if (danger || !mayPass) {
    const s = [...legal].sort((a, b) => strength(b, m.low) - strength(a, m.low));
    return (danger ? s[0] : s.at(-1)).cards;
  }
  // Break a pair for a middling single now and then, never a big combination.
  if (m.table.type === T.SINGLE) {
    const spare = groups.filter((g) => g.type === T.PAIR).flatMap((g) => g.cards);
    const c = legal.filter((x) => x.cards.length === 1 && spare.includes(x.cards[0]) && x.rank !== TWO)
      .sort((a, b) => strength(a, m.low) - strength(b, m.low))[0];
    if (c && hand.length <= 8) return c.cards;
  }
  return null;
}

// Chance that nobody else can beat this combination, judged from the unseen cards.
function control(c, unseen, low, others, m) {
  if (c.type === T.SINGLE || c.type === T.PAIR || c.type === T.TRIPLE) {
    const k = c.cards.length;
    const byRank = new Map();
    for (const x of unseen) byRank.set(x >> 2, [...(byRank.get(x >> 2) || []), x]);
    let higher = 0;
    for (const [r, xs] of byRank) {
      const v = rankValue(r, low);
      const mine = rankValue(c.rank, low);
      if (k === 1) higher += xs.filter((x) => cardValue(x, low) > cardValue(c.cards[0], low)).length;
      else if (xs.length >= k && (v > mine || (k === 2 && v === mine && Math.max(...xs.map((x) => x & 3)) > c.suit))) {
        higher += k === 2 ? 0.55 * (xs.length - 1) : 0.15;
      }
    }
    if (k === 1 && c.rank === TWO && !low && m.rules.bomb) higher += 0.15;
    const share = others.held / Math.max(1, unseen.length);
    return Math.pow(1 - Math.min(0.95, share * 0.8), higher);
  }
  if (others.max < 5) return 1;
  const base = { 4: 0.35, 5: 0.5, 6: 0.72, 7: 0.93, 8: 0.97, 9: 1, 10: 1 }[c.type];
  const crowd = others.max < 8 ? 0.6 : 1;
  const inside = c.type === T.STRAIGHT ? rankValue(c.rank, low) / 13 * 0.2 : c.type === T.FLUSH ? c.suit * 0.06 : 0;
  return 1 - (1 - Math.min(1, base + inside)) * crowd;
}

function tableInfo(m, seat) {
  const known = new Set([...m.hands[seat], ...m.seen]);
  const unseen = [];
  for (let i = 0; i < 52; i++) if (!known.has(i)) unseen.push(i);
  const opp = activeSeats(m).filter((s) => s !== seat).map((s) => m.hands[s].length);
  return { unseen, others: { held: opp.reduce((a, b) => a + b, 0), max: Math.max(...opp), min: Math.min(...opp) } };
}

// Roughly how many turns without control a hand still needs. Lower is better.
function handCost(hand, low, m, info) {
  if (!hand.length) return -5;
  const { groups } = partition(hand, low, m.rules);
  let lose = 0;
  let win = 0;
  for (const g of groups) {
    const p = control(g, info.unseen, low, info.others, m);
    lose += 1 - p;
    win += p;
  }
  let cost = lose - 0.65 * Math.min(win, lose) + groups.length * 0.28;
  if (!m.rules.finish2 && !low && hand.every((c) => c >> 2 === TWO)) cost += 6;
  return cost;
}

// Hard: weighs every play by what the rest of the hand can still do.
function rate(m, seat, legal, mayPass) {
  const info = tableInfo(m, seat);
  const hand = m.hands[seat];
  const min = info.others.min;
  const urgency = min <= 1 ? 1.6 : min <= 3 ? 0.9 : min <= 6 ? 0.45 : 0.25;
  const list = options(legal, m.low).map((c) => {
    const rest = hand.filter((x) => !c.cards.includes(x));
    const low = m.rules.bomb && isBomb(c) ? !m.low : m.low;
    const p = control(c, info.unseen, low, info.others, m);
    let v = -handCost(rest, low, m, info) + p * urgency;
    if (min === 1 && c.cards.length === 1 && !m.table) v -= (1 - p) * 2.5;
    return { cards: c.cards, v };
  });
  if (mayPass) {
    let v = -handCost(hand, m.low, m, info) - 0.1;
    if (min <= 2) v -= 0.8;
    list.push({ cards: null, v });
  }
  return list.sort((a, b) => b.v - a.v);
}

// Insane: imagines many ways the hidden cards could be dealt and plays each one out.
function lookAhead(m, seat, legal, mayPass, { budget = 450, maxRuns = 400, keep = 7, rng = Math.random } = {}) {
  const finish = legal.find((c) => c.cards.length === m.hands[seat].length);
  if (finish) return finish.cards;
  const cand = rate(m, seat, legal, mayPass).slice(0, keep);
  if (cand.length === 1) return cand[0].cards;
  const { unseen } = tableInfo(m, seat);
  const best = cand[0].v;
  const sum = cand.map((c) => Math.max(-0.6, (c.v - best) * 0.25) * 6); // trust the plan a little at first
  const runs = cand.map(() => 6);
  const t0 = Date.now();
  for (let r = 0; r < maxRuns && Date.now() - t0 < budget; r++) {
    const pool = shuffle(unseen, rng);
    let at = 0;
    const hands = m.hands.map((h, i) => (i === seat ? h : pool.slice(at, (at += h.length))));
    const plans = {};
    for (let i = 0; i < cand.length; i++) {
      if (r > 40 && sum[i] / runs[i] < Math.max(...sum.map((s, j) => s / runs[j])) - 0.35) continue;
      const g = {
        ...m, hands: hands.map((h) => h), passed: [...m.passed], places: [...m.places], seen: [],
      };
      if (cand[i].cards) play(g, seat, cand[i].cards); else pass(g, seat);
      rollout(g, plans);
      const place = g.places.indexOf(seat);
      sum[i] += 1 - (2 * place) / (m.n - 1) + (place === 0 ? 0.25 : 0);
      runs[i]++;
    }
  }
  let k = 0;
  for (let i = 1; i < cand.length; i++) if (sum[i] / runs[i] > sum[k] / runs[k]) k = i;
  return cand[k].cards;
}

function shuffle(a, rng) {
  const d = [...a];
  for (let i = d.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [d[i], d[j]] = [d[j], d[i]];
  }
  return d;
}

// Fast playout: everyone follows a grouped plan of their hand.
function rollout(g, cache) {
  const plans = g.hands.map((h) => {
    const key = h.join() + g.low;
    return (cache[key] ||= partition(h, g.low, g.rules).groups);
  }).map((x) => [...x]);
  let steps = 0;
  while (!g.over && steps++ < 200) {
    const s = g.turn;
    const hand = g.hands[s];
    let plan = plans[s];
    const min = minOpponent(g, s);
    let pick = null;
    if (!g.table) {
      let bestV = Infinity;
      for (const c of plan) {
        let v = lowCost(c, g.low) - c.cards.length * 3 + (isBomb(c) ? 25 : 0);
        if (min === 1 && c.cards.length === 1) v += 60 - 2 * v;
        if (v < bestV) { bestV = v; pick = c; }
      }
      if (g.first !== null && !pick.cards.includes(g.first)) pick = plan.find((c) => c.cards.includes(g.first));
    } else {
      const t = classify(g.table.cards);
      for (const c of plan) {
        if (!beats(c, t, g.low, g.rules)) continue;
        if (!pick || c.type < pick.type || (c.type === pick.type && strength(c, g.low) < strength(pick, g.low))) pick = c;
      }
      if (!pick && t.type === T.SINGLE && (min <= 3 || hand.length < 6)) {
        const top = hand.reduce((a, b) => (cardValue(b, g.low) > cardValue(a, g.low) ? b : a));
        const c = classify([top]);
        if (beats(c, t, g.low, g.rules)) pick = c;
      }
    }
    if (pick && !g.rules.finish2 && !g.low && pick.cards.length === hand.length && pick.cards.every((c) => c >> 2 === TWO)) {
      pick = pick.cards.length > 1 && !g.table ? classify([pick.cards[0]]) : null;
    }
    const wasLow = g.low;
    if (pick) {
      play(g, s, pick.cards);
      if (plan.includes(pick)) plan.splice(plan.indexOf(pick), 1);
      else plans[s] = partition(g.hands[s], g.low, g.rules).groups;
    } else pass(g, s);
    if (g.low !== wasLow) g.hands.forEach((h, i) => { plans[i] = h.length ? partition(h, g.low, g.rules).groups : []; });
  }
  if (!g.over) g.places.push(...activeSeats(g).sort((a, b) => g.hands[a].length - g.hands[b].length));
}
