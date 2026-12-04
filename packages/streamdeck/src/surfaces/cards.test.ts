import { NodeServices } from '@effect/platform-node';
import { assert, it } from '@effect/vitest';
import { Effect, FileSystem, Layer, Path } from 'effect';
import { Raster } from '../engine/Raster.ts';

/** The device draws each screen segment as a card inset in the dark strip, so segments read apart. */
it.effect('a screen segment is a rounded card inset in the strip', () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const css = yield* fs.readFileString(
      path.join(yield* path.fromFileUrl(new URL('.', import.meta.url)), 'deck.css'),
    );
    const raster = yield* Raster;
    const image = yield* raster.rgb(
      `<div data-surface="dial:0"><div class="deck-face" data-activity="idle" data-tone="neutral" style="--w:200px;--h:100px;--s:100;--line:190px"></div></div>`,
      { width: 200, height: 100 },
      css,
    );
    const at = (x: number, y: number) =>
      Array.from(image.data.subarray((y * 200 + x) * 3, (y * 200 + x) * 3 + 3));
    const strip = [0x0d, 0x0d, 0x10];
    // The edge of the segment and the card's rounded corner show the strip.
    for (const [x, y] of [
      [1, 50],
      [100, 1],
      [198, 98],
      [5, 5],
    ] as const)
      assert.deepStrictEqual(at(x, y), strip, `(${x}, ${y})`);
    // Inside, the card.
    const card = at(100, 50);
    assert.isAbove(card[0] ?? 0, 0x30);
  }).pipe(Effect.provide(Raster.layer.pipe(Layer.provideMerge(NodeServices.layer)))),
);
