import { NodeServices } from '@effect/platform-node';
import { assert, it } from '@effect/vitest';
import { Effect, FileSystem, Layer, Path, Schema } from 'effect';
import { FetchHttpClient } from 'effect/http';
import { Renderer } from 'effect/ui';
import { Html } from 'effect/ui/html';
import { DeckHost } from '../engine/DeckHost.ts';
import { Raster } from '../engine/Raster.ts';
import { html as markup } from './Surface.ts';
import { turningOver } from './DeckView.ts';
import { panelView } from './PanelView.ts';

const panel = { from: 2, span: 4 };
const dials = {
  '1': { turn: { action: 'audio.adjust-volume', input: { target: 'slot:1' } } },
  '3': { turn: { action: 'audio.adjust-volume', input: { target: 'slot:3' } } },
};

it('a panel shows the turning knob only when it covers that dial', () => {
  assert.deepStrictEqual(turningOver(panel, 3, dials), {
    operation: 'audio.adjust-volume',
    input: { target: 'slot:3', delta: 0 },
  });
  assert.isUndefined(turningOver(panel, 1, dials));
  assert.isUndefined(turningOver(panel, null, dials));
});

/** A panel drawn by the device renderer with deck.css, as RGB, and its HTML. */
const draw = (turning: boolean) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const css = yield* fs.readFileString(
      path.join(yield* path.fromFileUrl(new URL('.', import.meta.url)), 'deck.css'),
    );
    const size = { width: 800, height: 100 };
    const host = yield* DeckHost;
    yield* Renderer.mount(
      Html.component({ name: 'Panel', model: Schema.Null, message: Schema.Never }).make({
        init: () => null,
        update: ($) => $.model,
        view: (h) =>
          h.div
            .attr('data-surface', 'screen:2:4')
            .children(
              panelView(
                h,
                { title: 'Da Joint', subtitle: 'EPMD', icon: 'music' },
                size,
                undefined,
                turning
                  ? { title: 'Spotify', value: '64 %', gauge: { value: 0.32, mark: 0.5 } }
                  : undefined,
              ),
            ),
      }),
      {},
      host.root,
    );
    const node = (yield* host.current).find((frame) => frame.surface === 'screen:2:4')?.node ?? '';
    const html = markup(node);
    const image = yield* (yield* Raster).rgba(html, size, css);
    const green = Array.from({ length: 100 * 100 }, (_, i) => i).filter((i) => {
      const [r, g, b] = image.data.subarray((Math.floor(i / 100) * 800 + (i % 100)) * 4);
      return (g ?? 0) > 180 && (r ?? 0) < 120 && (b ?? 0) < 120;
    }).length;
    return { html, green };
  }).pipe(
    Effect.scoped,
    Effect.provide(
      Layer.mergeAll(Raster.layer, DeckHost.layer).pipe(
        Layer.provide(FetchHttpClient.layer),
        Layer.provideMerge(NodeServices.layer),
      ),
    ),
  );

it.effect('while a knob under it turns, the panel draws its ring and value over the picture', () =>
  Effect.gen(function* () {
    const still = yield* draw(false);
    const turning = yield* draw(true);
    assert.notInclude(still.html, '64 %');
    assert.include(turning.html, '64 %');
    // The ring's green level, drawn by the device renderer in the picture's corner.
    assert.strictEqual(still.green, 0);
    assert.isAbove(turning.green, 50);
  }),
);
