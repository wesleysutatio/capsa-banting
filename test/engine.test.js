import test from 'node:test';
import assert from 'node:assert/strict';
import * as E from '../public/shared/engine.js';
import * as M from '../public/shared/match.js';

const { T } = E;
const R = E.DEFAULT_RULES;
const c = (s) => s.split(' ').map(E.parseCard);
const k = (s) => E.classify(c(s));
const wins = (a, b, low = false, rules = R) => E.beats(k(a), k(b), low, rules);

test('names every combination', () => {
  assert.equal(k('3D').type, T.SINGLE);
  assert.equal(k('3D 3S').type, T.PAIR);
  assert.equal(k('3D 3S 3H').type, T.TRIPLE);
  assert.equal(k('3D 4S 5H 6D 7D').type, T.STRAIGHT);
  assert.equal(k('3D 4D 5D 6D 9D').type, T.FLUSH);
  assert.equal(k('3D 3S 3H 6D 6S').type, T.FULL);
  assert.equal(k('3D 3S 3H 3C 6S').type, T.FOUR);
  assert.equal(k('3D 4D 5D 6D 7D').type, T.SFLUSH);
  assert.equal(k('10D JD QD KD AD').type, T.ROYAL);
  assert.equal(k('JD QD KD AD 2D').type, T.RSF);
  assert.equal(k('3D 4D'), null);
  assert.equal(k('3D 3S 3H 3C'), null);
  assert.equal(k('3D 3S 4H 4C 5S'), null);
  assert.equal(k('3D 5S 6H 8C 9S'), null);
});

test('singles, pairs and suits', () => {
  assert.ok(wins('2D', 'AS'));
  assert.ok(wins('3S', '3H') && wins('3H', '3C') && wins('3C', '3D'));
  assert.ok(wins('3D 3S', '3H 3C'));
  assert.ok(!wins('3H 3C', '3D 3S'));
  assert.ok(!wins('4D 4S', '3D'));
});

test('straight order from the house rules', () => {
  const order = ['AD 2S 3H 4D 5C', '2D 3S 4H 5D 6C', '3D 4S 5H 6D 7C',
    '4D 5S 6H 7D 8C', '10D JS QH KD AC', 'JD QS KH AD 2C'];
  for (let i = 1; i < order.length; i++) assert.ok(wins(order[i], order[i - 1]), order[i]);
  assert.ok(wins('3D 4D 5D 6D 7S', '3S 4S 5S 6S 7H'), 'suit of the last card breaks ties');
});

test('Q K A 2 3 and K A 2 3 4 are not straights', () => {
  const cards = (s) => s.split(' ').map(E.parseCard);
  assert.equal(E.classify(cards('QD KS AH 2D 3C')), null);
  assert.equal(E.classify(cards('KD AS 2H 3D 4C')), null);
  assert.equal(E.classify(cards('QD KD AD 2D 3D')).type, E.T.FLUSH);
  assert.equal(E.classify(cards('KS AS 2S 3S 4S')).type, E.T.FLUSH);
  // One card of every number, plus a few more: only the 11 real sequences are found.
  const hand = [...Array(13).keys()].map((r) => r * 4 + (r % 4));
  const found = E.fiveCombos(hand).filter((c) => c.type === E.T.STRAIGHT);
  assert.equal(found.length, 11);
  assert.equal(new Set(found.map((c) => c.rank)).size, 11);
  assert.ok(!found.some((c) => c.rank === 0 || c.rank === 1), 'no straight ends on 3 or 4');
});

test('a saved match with a former straight on the table goes on with a new round', () => {
  const m = M.newMatch({ n: 3, rules: E.DEFAULT_RULES });
  m.table = { cards: 'QD KS AH 2D 3C'.split(' ').map(E.parseCard), type: E.T.STRAIGHT, by: 0 };
  m.first = null;
  m.turn = 1;
  m.passed[2] = true;
  M.repair(m);
  assert.equal(m.table, null);
  assert.deepEqual(m.passed, [false, false, false]);
  assert.ok(M.legalPlays(m, 1).length);
});

test('combo order and flush by suit first', () => {
  const order = ['JD QS KH AD 2C', '3D 4D 5D 6D 8D', '3D 3C 3H 4D 4C', '3D 3C 3H 3S 4C', '3D 4D 5D 6D 7D',
    '10D JD QD KD AD', 'JD QD KD AD 2D'];
  for (let i = 1; i < order.length; i++) assert.ok(wins(order[i], order[i - 1]), order[i]);
  assert.ok(wins('3S 4S 5S 6S 8S', '7H JH KH AH 2H'), 'any spade flush beats any heart flush');
  assert.ok(wins('3H 4H 6H JH 2H', '7H 8H 9H 10H QH'), 'highest number inside a suit');
  assert.ok(wins('3S 4S 5S 6S 7S', '9H 10H JH QH KH'), 'straight flush goes by suit first');
});

test('while 2 is lowest', () => {
  assert.ok(wins('3D', '2S', true));
  assert.ok(wins('3D 3C', '2H 2S', true));
  assert.ok(wins('AD 2S 3H 4D 5C', 'JD QS KH AD 2C', true), 'JQKA2 is the lowest straight');
  assert.ok(wins('10D JS QH KD AC', '9D 10S JH QD KC', true));
  assert.ok(wins('JD QD KD AD 2D', '10S JS QS KS AS', true), 'royal straight flush stays on top');
});

test('bombs only beat a single 2, and only while it is high', () => {
  const b = '4D 4C 4H 4S 6C';
  assert.ok(wins(b, '2S'));
  assert.ok(!wins(b, 'AS'));
  assert.ok(!wins(b, '2S 2H'));
  assert.ok(!wins(b, '2S 2H 2D'));
  assert.ok(!wins(b, '2S', true));
  assert.ok(!wins(b, '2S', false, { ...R, bomb: false }));
  assert.ok(!wins('4D 4C 4H 5S 5C', '2S'));
});

test('generated combos match a brute force search', () => {
  let seed = 7;
  const rng = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  for (let t = 0; t < 60; t++) {
    const h = E.shuffledDeck(rng).slice(0, 13).sort((a, b) => a - b);
    const brute = new Set();
    for (let m = 1; m < 8192; m++) {
      const s = h.filter((_, i) => m >> i & 1);
      if (s.length <= 5 && E.classify(s)) brute.add(s.join());
    }
    const got = E.allCombos(h, R).map((x) => [...x.cards].sort((a, b) => a - b).join());
    assert.equal(new Set(got).size, got.length, 'no duplicates');
    assert.deepEqual(new Set(got), brute);
    const p = E.partition(h, false, R).groups.flatMap((g) => g.cards).sort((a, b) => a - b);
    assert.deepEqual(p, h, 'partition keeps every card');
  }
});

test('combo buttons step from lowest to highest', () => {
  const h = c('4D 6C 9D 9C 9S JH JS KC KH AS 2H');
  const o = E.options(E.allCombos(h, R), false).filter((x) => x.type === T.FULL);
  assert.deepEqual(o.map((x) => E.displayOrder(x).map(E.cardName).join(' ')), ['9D 9C 9S JH JS', '9D 9C 9S KC KH']);
  const hearts = c('3H 4H 5H 6H 8H 10H QH');
  assert.equal(E.options(E.allCombos(hearts, R), false).filter((x) => x.type === T.FLUSH).length, 3);
});

function match(hands, extra = {}) {
  const m = M.newMatch({ n: hands.length, rules: { ...R, ...extra.rules }, deck: Array.from({ length: 52 }, (_, i) => i) });
  m.hands = hands.map(c);
  m.first = null;
  m.turn = 0;
  return Object.assign(m, extra.state);
}

test('the lowest dealt card opens and must be played', () => {
  for (const n of [2, 3, 4]) {
    const m = M.newMatch({ n, rules: R });
    assert.ok(m.hands.every((h) => h.length === 13));
    assert.equal(m.first, Math.min(...m.hands.flat()));
    assert.ok(m.hands[m.turn].includes(m.first));
    assert.ok(M.legalPlays(m, m.turn).every((x) => x.cards.includes(m.first)));
    assert.ok(!M.canPass(m, m.turn));
  }
});

test('passing locks you out until the round ends', () => {
  const m = match(['3D 9D 9C', '4D 9H', '5D 10D', '6D 10C']);
  M.play(m, 0, c('3D'));
  M.pass(m, 1);
  M.play(m, 2, c('5D'));
  M.play(m, 3, c('6D'));
  M.play(m, 0, c('9D'));
  assert.equal(m.turn, 2);
  M.pass(m, 2);
  M.play(m, 3, c('10C'));
  assert.deepEqual(m.places, [3]);
  assert.equal(m.turn, 0);
  const ev = M.pass(m, 0);
  assert.equal(ev.at(-1).e, 'round');
  assert.equal(m.turn, 0, 'seat 3 finished unbeaten, so the next player leads');
  assert.deepEqual(m.passed, [false, false, false, false]);
});

test('beating a finishing card wins the lead', () => {
  const m = match(['3D', '4D 9H', '5D 10D']);
  M.play(m, 0, c('3D'));
  M.pass(m, 1);
  M.play(m, 2, c('5D'));
  assert.equal(m.turn, 2);
  assert.equal(m.table, null);
});

test('play goes on until one player is left', () => {
  const m = match(['3D', '4D 9H', '5D 10D']);
  M.play(m, 0, c('3D'));
  M.play(m, 1, c('4D'));
  M.play(m, 2, c('5D'));
  assert.ok(!m.over);
  const ev = M.play(m, 1, c('9H'));
  assert.ok(m.over);
  assert.deepEqual(m.places, [0, 1, 2]);
  assert.equal(ev.at(-1).e, 'over');
});

test('every bomb flips the 2, wherever it is played', () => {
  const four = '4D 4C 4H 4S 6C';
  let m = match(['2S 3D', four + ' 9D', '5D 5C 5H 5S 6D KD']);
  M.play(m, 0, c('2S'));
  assert.ok(M.play(m, 1, c(four))[0].flip);
  assert.equal(m.low, true);
  M.play(m, 2, c('5D 5C 5H 5S 6D'));
  assert.equal(m.low, false, 'a higher bomb flips it back');

  m = match(['3D 4H 5S 6S 7C 9C', '8D 8C 8H 8S 6C 9D']);
  M.play(m, 0, c('3D 4H 5S 6S 7C'));
  M.play(m, 1, c('8D 8C 8H 8S 6C'));
  assert.equal(m.low, true, 'also over a normal combo');

  m = match([four + ' 9D', '3D 3C'], { rules: { bomb: false } });
  assert.ok(!M.play(m, 0, c(four))[0].flip);
  assert.equal(m.low, false);
});

test('Finish with a 2 turned off', () => {
  const rules = { finish2: false };
  let m = match(['2S', '3D 4D'], { rules });
  assert.equal(M.legalPlays(m, 0).length, 0);
  assert.ok(M.canPass(m, 0), 'a stuck leader may pass');
  M.pass(m, 0);
  assert.equal(m.turn, 1);
  M.play(m, 1, c('3D'));
  M.pass(m, 0);
  M.play(m, 1, c('4D'));
  assert.deepEqual(m.places, [1, 0]);

  m = match(['2S', '3D 4D'], { rules, state: { low: true } });
  M.play(m, 0, c('2S'));
  assert.deepEqual(m.places, [0, 1], 'allowed while 2 is the lowest');

  m = match(['2S', '2D', '2C 2H'], { rules });
  M.pass(m, 0); M.pass(m, 1);
  M.play(m, 2, c('2C'));
  M.pass(m, 0); M.pass(m, 1);
  M.pass(m, 2); M.pass(m, 0);
  M.pass(m, 1);
  assert.deepEqual(m.places, [1, 2, 0], 'everyone stuck: lower 2 ranks higher');

  m = match(['JD QS KH AD 2C', '3D 4D'], { rules });
  M.play(m, 0, c('JD QS KH AD 2C'));
  assert.equal(m.places[0], 0, 'combos that contain a 2 are fine');
});

test('rejects cheating and bad input', () => {
  const m = match(['3D 9D', '4D 9H']);
  assert.throws(() => M.play(m, 1, c('4D')));
  assert.throws(() => M.play(m, 0, c('4D')));
  assert.throws(() => M.play(m, 0, [0, 0]));
  assert.throws(() => M.play(m, 0, 'x'));
  assert.throws(() => M.pass(m, 0));
});

test('random matches always finish with everyone placed', () => {
  for (let t = 0; t < 400; t++) {
    const rules = { ...R, triple: t % 2 === 0, bomb: t % 3 > 0, finish2: t % 5 > 1 };
    const m = M.newMatch({ n: 2 + (t % 3), rules });
    let steps = 0;
    while (!m.over) {
      const s = m.turn;
      const l = M.legalPlays(m, s);
      if (!l.length || (m.table && Math.random() < 0.3)) M.pass(m, s);
      else M.play(m, s, l[Math.floor(Math.random() * l.length)].cards);
      assert.ok(++steps < 600);
    }
    assert.deepEqual([...m.places].sort(), Array.from({ length: m.n }, (_, i) => i));
  }
});
