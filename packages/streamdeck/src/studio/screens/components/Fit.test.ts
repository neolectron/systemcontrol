import { assert, it } from '@effect/vitest';
import { fit } from './Fit.ts';

it('shrinks to the width and to a share of the height, never under half size', () => {
  const deck = { width: 1000, height: 800 };
  assert.strictEqual(fit(null, deck), 1);
  assert.strictEqual(fit({ width: 2000, height: 2000 }, deck), 1);
  assert.strictEqual(fit({ width: 500, height: 2000 }, deck), 0.5);
  // The deck takes 62 % of 1000 px: 620 of its 800.
  assert.closeTo(fit({ width: 2000, height: 1000 }, deck, 0.62), 0.775, 1e-9);
  assert.strictEqual(fit({ width: 2000, height: 300 }, deck, 0.62), 0.5);
});
