import { assert, it } from '@effect/vitest';
import { loudest, loudness, silent, step } from './meter.ts';

it('a level reads on a 60 dB scale', () => {
  assert.strictEqual(loudness(0), 0);
  assert.strictEqual(loudness(1), 1);
  assert.closeTo(loudness(0.1), 2 / 3, 1e-9); // −20 dB
  assert.strictEqual(loudness(0.0001), 0); // below −60 dB
});

it('the level jumps up and eases down; the peak holds, then falls', () => {
  let state = step(silent, 1, 66);
  assert.deepStrictEqual([state.level, state.peak], [1, 1]);
  state = step(state, 0, 66);
  // Easing down, not dropping to silence.
  assert.isAbove(state.level, 0.9);
  assert.strictEqual(state.peak, 1);
  for (let i = 0; i < 10; i++) state = step(state, 0, 66);
  // 726 ms: still held.
  assert.strictEqual(state.peak, 1);
  for (let i = 0; i < 4; i++) state = step(state, 0, 66);
  // Past the hold: falling, and never under the level.
  assert.isBelow(state.peak, 1);
  assert.isAtLeast(state.peak, state.level);
  for (let i = 0; i < 100; i++) state = step(state, 0, 66);
  assert.deepStrictEqual([state.level, state.peak], [0, 0]);
});

it('reads the loudest sample of 16-bit audio', () => {
  const bytes = new Uint8Array(new Int16Array([100, -16384, 3000]).buffer);
  assert.strictEqual(loudest(bytes), 0.5);
});
