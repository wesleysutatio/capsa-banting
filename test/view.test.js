import assert from 'node:assert/strict';
import test from 'node:test';
import { DEFAULT_RULES } from '../public/shared/engine.js';
import { matchView, newMatch } from '../public/shared/match.js';

test('open hands: only with the rule on, only after finishing, never for those still playing', () => {
  for (const reveal of [false, true]) {
    const m = newMatch({ n: 4, rules: { ...DEFAULT_RULES, reveal } });
    for (const seat of [0, 1, 2, 3]) assert.equal(matchView(m, seat).open, null);
    m.hands[2] = [];
    m.places = [2];
    for (const seat of [0, 1, 3]) {
      const view = matchView(m, seat, false);
      assert.equal(view.open, null);
      assert.deepEqual(view.counts.map((c) => c !== null), [0, 1, 2, 3].map((i) => i === seat));
      const others = m.hands.flatMap((h, i) => (i === seat ? [] : h));
      assert.ok(!others.some((c) => view.hand.includes(c)));
    }
    assert.deepEqual(matchView(m, 2).open, reveal ? m.hands : null);
  }
  assert.equal(DEFAULT_RULES.reveal, false);
});
