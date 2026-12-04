import { NodeServices } from '@effect/platform-node';
import { assert, describe, it } from '@effect/vitest';
import { Effect, Layer } from 'effect';
import { Raster } from '../src/render/Raster.ts';
import { fontFamily } from '../src/ui/Text.ts';

const layer = Raster.layer.pipe(Layer.provideMerge(NodeServices.layer));

/** The rightmost column with a lit pixel. */
const inkRight = (image: { width: number; height: number; data: Uint8Array }) => {
  let right = -1;
  for (let y = 0; y < image.height; y++)
    for (let x = 0; x < image.width; x++)
      if ((image.data[(y * image.width + x) * 3] ?? 0) > 60) right = Math.max(right, x);
  return right;
};

describe('Raster.measure', () => {
  it.effect('measures what it draws, with the deck’s own fonts', () =>
    Effect.gen(function* () {
      const raster = yield* Raster;
      for (const line of [
        { text: 'Previous track', size: 15, bold: false },
        { text: 'Slow Down (Remastered 2001)', size: 16, bold: true },
        { text: 'Google Chrome', size: 15, bold: false },
      ]) {
        const [width = 0] = yield* raster.measure([line]);
        const image = yield* raster.rgb(
          `<div style="display:flex;width:400px;height:40px;background:#000"><span style="font-family:${fontFamily};font-size:${line.size}px;font-weight:${line.bold ? 700 : 400};color:#fff;white-space:nowrap">${line.text}</span></div>`,
          { width: 400, height: 40 },
        );
        // The ink ends within a couple of pixels of the measured advance.
        assert.closeTo(inkRight(image), width, 3, line.text);
      }
    }).pipe(Effect.provide(layer)),
  );

  it.effect('“Previous track” fits a key’s line, a long title doesn’t', () =>
    Effect.gen(function* () {
      const raster = yield* Raster;
      // A 112 px key leaves 102 px for a line; titles are 15 px, values 19 px bold.
      const [title = 0, value = 0] = yield* raster.measure([
        { text: 'Previous track', size: 15, bold: false },
        { text: 'Slow Down (Remastered 2001)', size: 19, bold: true },
      ]);
      assert.isBelow(title, 102);
      assert.isAbove(value, 102);
    }).pipe(Effect.provide(layer)),
  );
});
