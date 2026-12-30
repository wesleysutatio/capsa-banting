import assert from 'node:assert/strict';
import test from 'node:test';
import { agoText } from '../public/shared/ago.js';

test('Last played counts in minutes, hours, days, months, then years', () => {
  const S = 1000, M = 60 * S, H = 60 * M, D = 24 * H;
  for (const [ms, want] of [
    [0, '< 1 minute ago'], [59 * S, '< 1 minute ago'], [M, '1 minute ago'], [59 * M + 59 * S, '59 minutes ago'],
    [H, '1 hour ago'], [23.9 * H, '23 hours ago'], [D, '1 day ago'], [29.9 * D, '29 days ago'],
    [30 * D, '1 month ago'], [61 * D, '2 months ago'], [364.9 * D, '11 months ago'],
    [365 * D, '1 year ago'], [800 * D, '2 years ago'],
  ]) assert.equal(agoText(ms), want);
});
