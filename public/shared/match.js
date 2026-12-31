// One match of Capsa Banting as a plain JSON state plus functions that change it.
// Every function returns a list of events that the screens turn into animation.

import {
  T, TWO, allCombos, beats, cardValue, classify, displayOrder, isBomb, shuffledDeck,
} from './engine.js';

export function newMatch({ n, rules, rng = Math.random, deck }) {
  const d = deck || shuffledDeck(rng);
  const hands = Array.from({ length: n }, (_, i) => d.slice(i * 13, i * 13 + 13));
  const lowest = Math.min(...hands.flat());
  const starter = hands.findIndex((h) => h.includes(lowest));
  return {
    n,
    rules: { ...rules },
    hands,
    turn: starter,
    table: null, // { cards, type, by }
    passed: Array(n).fill(false),
    places: [], // seats in finishing order
    low: false, // true while 2 is the lowest card
    first: lowest, // the opening play must contain this card
    leadPasses: 0,
    seen: [], // every card played so far
    over: false,
  };
}

// For matches that were saved before a rule changed: if the cards on the table are no longer
// a combination, the player whose turn it is starts a new round.
export function repair(m) {
  if (m?.table && !classify(m.table.cards)) { m.table = null; m.passed.fill(false); }
  return m;
}

export const isActive = (m, s) => m.hands[s].length > 0 && !m.places.includes(s);
export const activeSeats = (m) => m.hands.map((_, i) => i).filter((s) => isActive(m, s));

function nextSeat(m, from, ok) {
  for (let k = 1; k <= m.n; k++) {
    const s = (from + k) % m.n;
    if (ok(s)) return s;
  }
  return -1;
}

// Is this combination allowed for this seat right now? Returns '' or the reason it is not.
export function whyNot(m, seat, combo) {
  if (!combo) return 'That is not a valid combination.';
  if (combo.type === T.TRIPLE && !m.rules.triple) return 'Three of a Kind is turned off.';
  if (m.first !== null && !combo.cards.includes(m.first)) return 'The first play must include the lowest card.';
  if (m.table && !beats(combo, classify(m.table.cards), m.low, m.rules)) return 'That does not beat the cards on the table.';
  if (!m.rules.finish2 && !m.low && combo.cards.length === m.hands[seat].length
    && combo.cards.every((c) => c >> 2 === TWO)) return 'You cannot finish with a 2.';
  return '';
}

export function legalPlays(m, seat) {
  return allCombos(m.hands[seat], m.rules).filter((c) => !whyNot(m, seat, c));
}

// Leading means you have to play, unless nothing you hold may be played.
export const canPass = (m, seat) => !!m.table || legalPlays(m, seat).length === 0;

// How dramatic a play is, 0..6. `icy` marks a 2 played while 2 is the lowest card.
function drama(combo, low) {
  if (combo.type >= T.FOUR) return { shock: combo.type - T.FOUR + 3, icy: false };
  if (!combo.cards.some((c) => c >> 2 === TWO)) return { shock: 0, icy: false };
  if (low) return { shock: 0, icy: true };
  return { shock: combo.type === T.SINGLE ? 1 : 2, icy: false };
}

export function play(m, seat, cards) {
  if (m.over || m.turn !== seat) throw new Error('It is not your turn.');
  if (!Array.isArray(cards) || new Set(cards).size !== cards.length || !cards.length
    || !cards.every((c) => m.hands[seat].includes(c))) throw new Error('Those cards are not in your hand.');
  const combo = classify([...cards]);
  const why = whyNot(m, seat, combo);
  if (why) throw new Error(why);

  const flip = m.rules.bomb && isBomb(combo);
  const ev = { e: 'play', seat, cards: displayOrder(combo), type: combo.type, flip, ...drama(combo, m.low) };
  if (flip) m.low = !m.low;
  ev.low = m.low;
  m.hands[seat] = m.hands[seat].filter((c) => !cards.includes(c));
  m.seen.push(...cards);
  m.first = null;
  m.leadPasses = 0;
  m.table = { cards: ev.cards, type: combo.type, by: seat };
  const events = [ev];

  if (!m.hands[seat].length) {
    m.places.push(seat);
    events.push({ e: 'finish', seat, place: m.places.length });
    const left = activeSeats(m);
    if (left.length <= 1) return [...events, finish(m, left)];
  }
  return [...events, ...advance(m, seat)];
}

export function pass(m, seat) {
  if (m.over || m.turn !== seat) throw new Error('It is not your turn.');
  if (!canPass(m, seat)) throw new Error('You are leading, so you have to play something.');
  if (m.table) {
    m.passed[seat] = true;
    return [{ e: 'pass', seat }, ...advance(m, seat)];
  }
  // Holding only 2s that may not be played: the lead moves on.
  m.leadPasses++;
  const left = activeSeats(m);
  if (m.leadPasses >= left.length) {
    const top = (s) => Math.max(...m.hands[s]);
    left.sort((a, b) => m.hands[a].length - m.hands[b].length || top(a) - top(b));
    return [{ e: 'pass', seat }, finish(m, left)];
  }
  m.turn = nextSeat(m, seat, (s) => isActive(m, s));
  return [{ e: 'pass', seat }, { e: 'round', leader: m.turn }];
}

function advance(m, from) {
  const by = m.table.by;
  const next = nextSeat(m, from, (s) => s !== by && isActive(m, s) && !m.passed[s]);
  if (next >= 0) { m.turn = next; return []; }
  m.turn = isActive(m, by) ? by : nextSeat(m, by, (s) => isActive(m, s));
  m.table = null;
  m.passed.fill(false);
  return [{ e: 'round', leader: m.turn }];
}

function finish(m, left) {
  m.places.push(...left);
  m.over = true;
  m.turn = -1;
  return { e: 'over', places: [...m.places], hands: m.hands.map((h) => [...h].sort((a, b) => a - b)) };
}

// What happens when a connected player's time runs out.
export function timeoutMove(m, seat) {
  if (m.table) return pass(m, seat);
  const plays = legalPlays(m, seat).filter((c) => c.type === T.SINGLE)
    .sort((a, b) => cardValue(a.cards[0], m.low) - cardValue(b.cards[0], m.low));
  return plays.length ? play(m, seat, plays[0].cards) : pass(m, seat);
}

// The match as one seat is allowed to see it.
// Nobody sees another hand, with one exception: when the host turned on `reveal`,
// a player who has finished may watch the hands of those still playing.
export function matchView(m, seat, showCounts = true) {
  const open = !!m.rules.reveal && !m.over && m.places.includes(seat);
  return {
    n: m.n,
    me: seat,
    hand: m.hands[seat],
    counts: m.hands.map((h, i) => (showCounts || open || i === seat || m.over ? h.length : null)),
    turn: m.turn,
    table: m.table,
    passed: m.passed,
    places: m.places,
    low: m.low,
    first: m.first,
    over: m.over,
    rules: m.rules,
    leftover: m.over ? m.hands : null,
    open: open ? m.hands : null,
  };
}

// How long the screens need to show an event. The server waits this long before
// starting the next player's clock, so big moments never eat into anyone's time.
export const SHOCK_MS = [0, 700, 1100, 2200, 2500, 2800, 3300];
export const DEAL_MS = 2300;
export function eventMs(ev) {
  if (ev.e === 'play') return 420 + (ev.shock ? SHOCK_MS[ev.shock] + (ev.flip && ev.shock >= 3 ? 700 : 0) : 0);
  if (ev.e === 'round') return 650;
  if (ev.e === 'finish') return 900;
  if (ev.e === 'pass') return 260;
  if (ev.e === 'over') return 900;
  return 0;
}
