import { NodeServices } from '@effect/platform-node';
import { assert, it } from '@effect/vitest';
import { Effect, FileSystem, Layer, Path, Schema } from 'effect';
import { Renderer } from 'effect/ui';
import { Html } from 'effect/ui/html';
import { DeckHost } from '../engine/DeckHost.ts';
import { faceView } from './FaceView.ts';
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

it.effect('an empty mixer slot draws nothing: only the strip', () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const css = yield* fs.readFileString(
      path.join(yield* path.fromFileUrl(new URL('.', import.meta.url)), 'deck.css'),
    );
    const raster = yield* Raster;
    const host = yield* DeckHost;
    yield* Renderer.mount(
      Html.component({ name: 'Empty', model: Schema.Null, message: Schema.Never }).make({
        init: () => null,
        update: ($) => $.model,
        view: (h) =>
          h.div
            .attr('data-surface', 'dial:0')
            .children(
              faceView(
                h,
                { face: { title: 'No app', vacant: true }, activity: 'pressed' },
                { width: 200, height: 100 },
              ),
            ),
      }),
      {},
      host.root,
    );
    const html = (yield* host.current).find((frame) => frame.surface === 'dial:0')?.html ?? '';
    assert.notInclude(html, 'No app');
    const image = yield* raster.rgb(html, { width: 200, height: 100 }, css);
    const strip = [0x0d, 0x0d, 0x10];
    for (let i = 0; i < image.data.length; i += 3)
      if (
        image.data[i] !== strip[0] ||
        image.data[i + 1] !== strip[1] ||
        image.data[i + 2] !== strip[2]
      )
        assert.fail(`pixel ${i / 3} is not the strip`);
  }).pipe(
    Effect.scoped,
    Effect.provide(
      Layer.mergeAll(Raster.layer, DeckHost.layer).pipe(Layer.provideMerge(NodeServices.layer)),
    ),
  ),
);
