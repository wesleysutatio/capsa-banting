// Card rules for Capsa Banting. Pure functions, shared by the browser and the server.
//
// A card is an integer 0..51: rank * 4 + suit.
// Ranks run 3,4,...,K,A,2 (0..12) and suits Diamond, Club, Heart, Spade (0..3).

export const RANKS = ['3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K', 'A', '2'];
export const SUITS = ['D', 'C', 'H', 'S'];
export const TWO = 12;

export const T = {
  SINGLE: 1, PAIR: 2, TRIPLE: 3,
  STRAIGHT: 4, FLUSH: 5, FULL: 6, FOUR: 7, SFLUSH: 8, ROYAL: 9, RSF: 10,
};
export const TYPE_NAMES = {
  1: 'Single', 2: 'Pair', 3: 'Three of a Kind', 4: 'Straight', 5: 'Flush', 6: 'Full House',
  7: 'Four of a Kind', 8: 'Straight Flush', 9: 'Royal Flush', 10: 'Royal Straight Flush',
};

export const DEFAULT_RULES = { triple: true, bomb: true, finish2: true, timer: 15, counts: true, reveal: false, ai: 'medium' };

export function cleanRules(r = {}) {
  const d = DEFAULT_RULES;
  const bool = (v, f) => (typeof v === 'boolean' ? v : f);
  return {
    triple: bool(r.triple, d.triple),
    bomb: bool(r.bomb, d.bomb),
    finish2: bool(r.finish2, d.finish2),
    timer: [0, 10, 15, 20].includes(r.timer) ? r.timer : d.timer,
    counts: bool(r.counts, d.counts),
    reveal: bool(r.reveal, d.reveal),
    ai: ['easy', 'medium', 'hard', 'insane'].includes(r.ai) ? r.ai : d.ai,
  };
}

export const rankOf = (c) => c >> 2;
export const suitOf = (c) => c & 3;
export const cardName = (c) => RANKS[rankOf(c)] + SUITS[suitOf(c)];
export const parseCard = (s) => RANKS.indexOf(s.slice(0, -1)) * 4 + SUITS.indexOf(s.slice(-1));

// Value of a rank, 1..13. While 2 is the lowest card it drops to 0.
export const rankValue = (r, low) => (low && r === TWO ? 0 : r + 1);
export const cardValue = (c, low) => rankValue(c >> 2, low) * 4 + (c & 3);

export function shuffledDeck(rng = Math.random) {
  const d = Array.from({ length: 52 }, (_, i) => i);
  for (let i = 51; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [d[i], d[j]] = [d[j], d[i]];
  }
  return d;
}

// Works out which combination a set of cards is, or null if it is not one.
export function classify(cards) {
  const n = cards.length;
  if (n === 1) return { type: T.SINGLE, rank: cards[0] >> 2, suit: cards[0] & 3, cards };
  const r0 = cards[0] >> 2;
  if (n === 2) {
    if (cards[1] >> 2 !== r0) return null;
    return { type: T.PAIR, rank: r0, suit: Math.max(cards[0] & 3, cards[1] & 3), cards };
  }
  if (n === 3) {
    if (cards[1] >> 2 !== r0 || cards[2] >> 2 !== r0) return null;
    return { type: T.TRIPLE, rank: r0, suit: 3, cards };
  }
  if (n !== 5) return null;

  const counts = new Map();
  let bits = 0;
  let flush = true;
  const s0 = cards[0] & 3;
  for (const c of cards) {
    const r = c >> 2;
    counts.set(r, (counts.get(r) || 0) + 1);
    bits |= 1 << r;
    if ((c & 3) !== s0) flush = false;
  }
  if (counts.size === 2) {
    let big = -1;
    let small = -1;
    for (const [r, k] of counts) {
      if (k >= 3) big = r; else small = r;
    }
    return { type: counts.get(big) === 4 ? T.FOUR : T.FULL, rank: big, side: small, suit: 3, cards };
  }
  if (counts.size !== 5) return null;

  // The last card of the sequence is what decides its strength.
  let last = -1;
  for (const s of STARTS) {
    if (bits === STRAIGHT_BITS[s]) { last = (s + 4) % 13; break; }
  }
  if (last >= 0) {
    if (flush) {
      const type = last === TWO ? T.RSF : last === 11 ? T.ROYAL : T.SFLUSH;
      return { type, rank: last, suit: s0, cards };
    }
    const lastCard = cards.find((c) => c >> 2 === last);
    return { type: T.STRAIGHT, rank: last, suit: lastCard & 3, cards };
  }
  if (flush) return { type: T.FLUSH, rank: -1, suit: s0, cards };
  return null;
}

// Where a straight can begin: 3 up to J (J Q K A 2), then A (A 2 3 4 5) and 2 (2 3 4 5 6).
// Q K A 2 3 and K A 2 3 4 do not count as straights.
const STARTS = [0, 1, 2, 3, 4, 5, 6, 7, 8, 11, 12];
const STRAIGHT_BITS = Array.from({ length: 13 }, (_, s) => {
  let b = 0;
  for (let k = 0; k < 5; k++) b |= 1 << ((s + k) % 13);
  return b;
});

// Strength inside one combination type. Only comparable between equal types.
export function strength(combo, low) {
  switch (combo.type) {
    case T.FLUSH: { // suit first, then the highest number
      let top = 0;
      for (const c of combo.cards) top = Math.max(top, rankValue(c >> 2, low));
      return combo.suit * 16 + top;
    }
    case T.SFLUSH: return combo.suit * 16 + rankValue(combo.rank, low);
    case T.ROYAL:
    case T.RSF: return combo.suit;
    default: return rankValue(combo.rank, low) * 4 + combo.suit;
  }
}

export const isBomb = (combo) => combo.type >= T.FOUR;

export function beats(a, b, low, rules) {
  if (rules.bomb && b.type === T.SINGLE && b.rank === TWO && !low && isBomb(a)) return true;
  if (a.cards.length !== b.cards.length) return false;
  if (a.type !== b.type) return a.type > b.type;
  return strength(a, low) > strength(b, low);
}

// Every combination that can be made from a hand.
export function allCombos(hand, rules) {
  const h = [...hand].sort((x, y) => x - y);
  const n = h.length;
  const out = [];
  for (let i = 0; i < n; i++) {
    out.push(classify([h[i]]));
    for (let j = i + 1; j < n && h[j] >> 2 === h[i] >> 2; j++) {
      out.push(classify([h[i], h[j]]));
      if (rules.triple) {
        for (let k = j + 1; k < n && h[k] >> 2 === h[i] >> 2; k++) out.push(classify([h[i], h[j], h[k]]));
      }
    }
  }
  if (n >= 5) out.push(...fiveCombos(h));
  return out;
}

export function fiveCombos(h) {
  const out = [];
  const byRank = Array.from({ length: 13 }, () => []);
  const bySuit = [[], [], [], []];
  for (const c of h) { byRank[c >> 2].push(c); bySuit[c & 3].push(c); }

  for (const s of STARTS) {
    const g = [0, 1, 2, 3, 4].map((k) => byRank[(s + k) % 13]);
    if (g.some((x) => !x.length)) continue;
    for (const a of g[0]) for (const b of g[1]) for (const c of g[2]) for (const d of g[3]) for (const e of g[4]) {
      out.push(classify([a, b, c, d, e])); // straights, straight flushes, royals
    }
  }
  for (const g of bySuit) {
    const n = g.length;
    for (let a = 0; a < n - 4; a++) for (let b = a + 1; b < n - 3; b++) for (let c = b + 1; c < n - 2; c++) {
      for (let d = c + 1; d < n - 1; d++) for (let e = d + 1; e < n; e++) {
        const x = classify([g[a], g[b], g[c], g[d], g[e]]);
        if (x.type === T.FLUSH) out.push(x);
      }
    }
  }
  for (let r = 0; r < 13; r++) {
    const g = byRank[r];
    if (g.length === 4) for (const k of h) if (k >> 2 !== r) out.push(classify([...g, k]));
    if (g.length >= 3) {
      for (const t of subsets(g, 3)) {
        for (let q = 0; q < 13; q++) {
          if (q === r || byRank[q].length < 2) continue;
          for (const p of subsets(byRank[q], 2)) out.push(classify([...t, ...p]));
        }
      }
    }
  }
  return out;
}

function subsets(a, k) {
  if (k === 0) return [[]];
  const out = [];
  for (let i = 0; i <= a.length - k; i++) for (const rest of subsets(a.slice(i + 1), k - 1)) out.push([a[i], ...rest]);
  return out;
}

// One entry per meaningfully different option, lowest first, built from the
// least valuable cards. This is what the combo buttons step through.
export function options(combos, low) {
  const best = new Map();
  for (const c of combos) {
    const s = strength(c, low);
    const side = c.type === T.FULL ? rankValue(c.side, low) : 0;
    const key = c.type * 10000 + s * 20 + side;
    let cost = 0;
    for (const x of c.cards) cost += cardValue(x, low);
    const cur = best.get(key);
    if (!cur || cost < cur.cost) best.set(key, { combo: c, cost, key });
  }
  return [...best.values()].sort((a, b) => a.key - b.key).map((x) => x.combo);
}

// Splits a hand into the fewest, strongest groups.
export function partition(hand, low, rules) {
  const h = [...hand].sort((x, y) => cardValue(x, low) - cardValue(y, low));
  const n = h.length;
  const idx = new Map(h.map((c, i) => [c, i]));
  const five = n >= 5 ? options(fiveCombos(h), low).map((c) => {
    let m = 0;
    for (const x of c.cards) m |= 1 << idx.get(x);
    return { c, m };
  }) : [];
  const full = (1 << n) - 1;
  const memo = new Map();
  const rest = (mask) => {
    let v = memo.get(mask);
    if (v) return v;
    const groups = [];
    let cost = 0;
    let i = 0;
    while (i < n) {
      if (!(mask >> i & 1)) { i++; continue; }
      const g = [h[i]];
      let j = i + 1;
      while (j < n && h[j] >> 2 === h[i] >> 2) { if (mask >> j & 1) g.push(h[j]); j++; }
      i = j;
      const parts = g.length === 4 ? [g.slice(0, 2), g.slice(2)]
        : g.length === 3 && !rules.triple ? [g.slice(0, 2), g.slice(2)] : [g];
      for (const p of parts) {
        groups.push(p);
        cost += 10 - rankValue(p[0] >> 2, low) * 0.35;
      }
    }
    v = { groups, cost };
    memo.set(mask, v);
    return v;
  };
  const comboCost = (c) => 10 - (c.type - 3) * 0.5;
  let best = { cost: rest(full).cost, five: [], mask: full };
  for (let i = 0; i < five.length; i++) {
    const m1 = full & ~five[i].m;
    const c1 = comboCost(five[i].c);
    const one = c1 + rest(m1).cost;
    if (one < best.cost) best = { cost: one, five: [five[i].c], mask: m1 };
    if (n < 10) continue;
    for (let j = i + 1; j < five.length; j++) {
      if (five[i].m & five[j].m) continue;
      const m2 = m1 & ~five[j].m;
      const two = c1 + comboCost(five[j].c) + rest(m2).cost;
      if (two < best.cost) best = { cost: two, five: [five[i].c, five[j].c], mask: m2 };
    }
  }
  const groups = [
    ...best.five.sort((a, b) => b.type - a.type || strength(b, low) - strength(a, low)),
    ...rest(best.mask).groups.map(classify).sort((a, b) => b.type - a.type || strength(a, low) - strength(b, low)),
  ];
  return { groups, cost: best.cost };
}

// Lays the cards of a combination out in the order people expect to read them.
export function displayOrder(combo) {
  const { type, cards } = combo;
  if (type === T.FULL || type === T.FOUR) {
    return [...cards].sort((a, b) => (b >> 2 === combo.rank) - (a >> 2 === combo.rank) || a - b);
  }
  if (type === T.STRAIGHT || type >= T.SFLUSH) {
    const start = (combo.rank + 9) % 13;
    const pos = (c) => ((c >> 2) - start + 13) % 13;
    return [...cards].sort((a, b) => pos(a) - pos(b));
  }
  return [...cards].sort((a, b) => a - b);
}

export function sortHand(hand, mode, low, rules) {
  if (mode === 'suit') {
    return [[...hand].sort((a, b) => (a & 3) - (b & 3) || rankValue(a >> 2, low) - rankValue(b >> 2, low))];
  }
  if (mode === 'combos') {
    const { groups } = partition(hand, low, rules);
    const out = groups.filter((g) => g.type > T.SINGLE).map(displayOrder);
    const loose = groups.filter((g) => g.type === T.SINGLE).map((g) => g.cards[0]);
    if (loose.length) out.push(loose);
    return out;
  }
  return [[...hand].sort((a, b) => cardValue(a, low) - cardValue(b, low))];
}
