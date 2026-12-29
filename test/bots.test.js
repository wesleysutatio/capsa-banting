// How bots at every level spend their Singles.
import assert from 'node:assert/strict';
import test from 'node:test';
import { chooseMove } from '../public/shared/bots.js';
import { DEFAULT_RULES, cardName, classify, parseCard } from '../public/shared/engine.js';

const LEVELS = ['easy', 'medium', 'hard', 'insane'];
const cards = (s) => s.split(' ').map(parseCard);

// A made-up moment in a match: the first hand is the bot whose turn it is.
function moment(hands, { table, low = false, gone = '' } = {}) {
  const t = table && classify(cards(table));
  return {
    n: hands.length, rules: { ...DEFAULT_RULES }, hands: hands.map(cards), turn: 0,
    table: t ? { cards: t.cards, type: t.type, by: 1 } : null,
    passed: hands.map(() => false), places: [], low, first: null, leadPasses: 0, over: false,
    seen: gone ? cards(gone) : [],
  };
}
function always(want, make, levels = LEVELS) {
  for (const level of levels) {
    for (let i = 0; i < (level === 'insane' ? 3 : 60); i++) {
      const got = chooseMove(make(), 0, level, { budget: 40 });
      assert.equal(got && got.map(cardName).join(' '), want, level);
    }
  }
}
const MANY = ['5C 6H 8D 9S JC QD KH 2C', '4S 6C 8H 9D JS QC KC 2H'];

test('leads the lowest Single while everyone still has many cards', () => {
  always('3C', () => moment(['3C 7D 10H QS KS', ...MANY]));
});

test('leads the middle card when somebody has two cards left', () => {
  always('JH', () => moment(['4D JH AS', '5D JS']));
  always('JH', () => moment(['4D JH AS', '5D JS', '6C 7C 9S QH KD']));
});

test('leads the highest card when somebody has one card left', () => {
  always('5C', () => moment(['4D 5C', '5D']));
  always('QH', () => moment(['4D 9C QH', '5D', '6C 7C 9S JH KD']));
});

test('leads a Pair when the player with one card cannot follow it', () => {
  always('6D 6H', () => moment(['4D 6D 6H KS', '5D']));
});

test('while 2 is the lowest card, 2s are led first', () => {
  always('2D', () => moment(['3C 7D 10H QS 2D', ...MANY], { low: true }));
});

test('wins on the spot with an unbeatable Single and one last play', () => {
  always('2S', () => moment(['4D 2S', '5D 6C 9H']), ['medium', 'hard', 'insane']);
});

test('does not break up a Flush to follow a Single early on', () => {
  always(null, () => moment(['3D 6D 9D JD AD', ...MANY], { table: '10C' }), ['easy', 'medium', 'hard']);
});
