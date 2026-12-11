import { assert, describe, it } from '@effect/vitest';
import { columns, makeStrip } from './Painter.ts';

/** A solid RGBA image, with optional pixels set to another colour. */
const image = (
  width: number,
  height: number,
  colour: number,
  marks: ReadonlyArray<readonly [number, number]> = [],
) => {
  const data = new Uint8Array(width * height * 4).fill(colour);
  for (const [x, y] of marks) data.set([colour + 1, colour, colour, 255], (y * width + x) * 4);
  return { width, height, data };
};

describe('the touch strip', () => {
  it('writes a region whole while the device’s pixels are unknown, then only what differs', () => {
    const strip = makeStrip(1200, 100);
    assert.deepStrictEqual(strip.change(200, image(200, 100, 10)), { from: 0, to: 200 });
    // The same pixels again: nothing to write.
    assert.isUndefined(strip.change(200, image(200, 100, 10)));
    // Two pixels changed, on two rows: the columns between them.
    assert.deepStrictEqual(
      strip.change(
        200,
        image(200, 100, 10, [
          [37, 5],
          [120, 90],
        ]),
      ),
      { from: 37, to: 121 },
    );
    // Back as before: those columns again.
    assert.deepStrictEqual(strip.change(200, image(200, 100, 10)), { from: 37, to: 121 });
  });

  it('knows each region of the strip apart: another region is written whole the first time', () => {
    const strip = makeStrip(1200, 100);
    strip.change(0, image(200, 100, 10));
    assert.deepStrictEqual(strip.change(200, image(200, 100, 10)), { from: 0, to: 200 });
    // A panel over both compares against what each one left.
    assert.deepStrictEqual(strip.change(0, image(400, 100, 10, [[250, 50]])), {
      from: 250,
      to: 251,
    });
  });

  it('forgets everything after a replug: the next region is written whole', () => {
    const strip = makeStrip(1200, 100);
    strip.change(400, image(200, 100, 10));
    strip.forget();
    assert.deepStrictEqual(strip.change(400, image(200, 100, 10)), { from: 0, to: 200 });
  });

  it('crops the columns it writes', () => {
    const source = image(4, 2, 0);
    source.data.forEach((_, at) => (source.data[at] = at));
    const cropped = columns(source, 1, 3);
    assert.deepStrictEqual([cropped.width, cropped.height], [2, 2]);
    assert.deepStrictEqual(Array.from(cropped.data), [
      ...Array.from({ length: 8 }, (_, at) => 4 + at),
      ...Array.from({ length: 8 }, (_, at) => 20 + at),
    ]);
    assert.strictEqual(columns(source, 0, 4), source);
  });
});
