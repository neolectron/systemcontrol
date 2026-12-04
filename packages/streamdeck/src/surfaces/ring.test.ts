import { assert, it } from '@effect/vitest';
import { levelColor } from './FaceView.ts';

const rgb = (color: string) => (color.match(/\d+/g) ?? []).map(Number);

it('the ring is one gradient: quiet green to full green early, then warming up to red past the mark', () => {
  const mark = 0.5;
  const [r0, g0] = rgb(levelColor(0, mark));
  assert.isBelow(g0 ?? 0, 160);
  // Eased: a third of the way to the mark, it's already mostly green.
  assert.isAbove(rgb(levelColor(mark / 3, mark))[1] ?? 0, 195);
  assert.deepStrictEqual(rgb(levelColor(mark, mark)), [56, 229, 30]);
  // Just past the mark it's still nearly the same green: no step.
  const [r1, g1] = rgb(levelColor(mark + 0.01, mark));
  assert.isBelow((r1 ?? 0) - 56, 25);
  assert.isAbove(g1 ?? 0, 225);
  assert.deepStrictEqual(rgb(levelColor(1, mark)), [255, 55, 55]);
  assert.isBelow(r0 ?? 0, 56);
});
