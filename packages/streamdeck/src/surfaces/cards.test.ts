import { NodeServices } from '@effect/platform-node';
import { assert, it } from '@effect/vitest';
import { Effect, FileSystem, Layer, Path, Schema } from 'effect';
import { FetchHttpClient } from 'effect/http';
import { Renderer } from 'effect/ui';
import { Html } from 'effect/ui/html';
import { plugin as audio } from '@systemcontrol/linux/audio/plugin.ts';
import { DeckHost } from '../engine/DeckHost.ts';
import { scoped } from '../engine/DeckStyle.ts';
import { Raster } from '../engine/Raster.ts';
import { html as markup } from './Surface.ts';
import { faceView, type Look } from './FaceView.ts';

const size = { width: 200, height: 100 };
const strip = [0, 0, 0];
const key = [0x24, 0x26, 0x2e];

/** A screen segment drawn by the device renderer with deck.css (and a plugin's styles), as RGB. */
const draw = (look: Look, plugin?: string, styles = '') =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const css = yield* fs.readFileString(
      path.join(yield* path.fromFileUrl(new URL('.', import.meta.url)), 'deck.css'),
    );
    const host = yield* DeckHost;
    yield* Renderer.mount(
      Html.component({ name: 'Segment', model: Schema.Null, message: Schema.Never }).make({
        init: () => null,
        update: ($) => $.model,
        view: (h) =>
          h.div
            .attrs({
              'data-surface': 'screen:0:1',
              ...(plugin === undefined ? {} : { 'data-plugin': plugin }),
            })
            .children(faceView(h, look, size)),
      }),
      {},
      host.root,
    );
    const node = (yield* host.current).find((frame) => frame.surface === 'screen:0:1')?.node ?? '';
    const html = markup(node);
    const image = yield* (yield* Raster).rgba(html, size, css + styles);
    return {
      html,
      at: (x: number, y: number) =>
        Array.from(image.data.subarray((y * 200 + x) * 4, (y * 200 + x) * 4 + 3)),
    };
  }).pipe(
    Effect.scoped,
    Effect.provide(
      Layer.mergeAll(Raster.layer, DeckHost.layer).pipe(
        Layer.provide(FetchHttpClient.layer),
        Layer.provideMerge(NodeServices.layer),
      ),
    ),
  );

const slot: Look = {
  face: { icon: 'volume-2', title: 'Discord', value: '80 %', gauge: { value: 0.4, mark: 0.5 } },
  activity: 'idle',
};

it.effect('by default a segment is plain and fills its slot, as on the official deck', () =>
  Effect.gen(function* () {
    const { at } = yield* draw(slot);
    // Corners and edges are the face's own background, the glass: no card, no inset.
    for (const [x, y] of [
      [0, 0],
      [199, 99],
      [1, 50],
    ] as const)
      assert.deepStrictEqual(at(x, y), strip);
  }),
);

it.effect('in the audio mixer a segment is a full-height rounded card in the key colour', () =>
  Effect.gen(function* () {
    const { at } = yield* draw(slot, 'audio', scoped([{ ...describe(), styles: audio.styles }]));
    // Full height: the card's colour at the very top and bottom, between the corners.
    assert.deepStrictEqual(at(100, 0), key);
    assert.deepStrictEqual(at(100, 99), key);
    // Rounded: the corner shows the glass; a 2 px gap on each side.
    assert.deepStrictEqual(at(2, 1), strip);
    assert.deepStrictEqual(at(0, 50), strip);
    assert.deepStrictEqual(at(4, 50), key);
  }),
);

it.effect('an empty mixer slot draws nothing: only the glass', () =>
  Effect.gen(function* () {
    const { html, at } = yield* draw(
      { face: { title: 'No app', vacant: true }, activity: 'pressed' },
      'audio',
      scoped([{ ...describe(), styles: audio.styles }]),
    );
    assert.notInclude(html, 'No app');
    for (let y = 0; y < 100; y += 7)
      for (let x = 0; x < 200; x += 7) assert.deepStrictEqual(at(x, y), strip);
  }),
);

/** The audio plugin as the catalogue lists it, for its scoped styles. */
function describe() {
  return {
    id: audio.id,
    title: audio.title,
    description: audio.description,
    presets: [],
    operations: [],
  };
}

it.effect('a meter draws its level inside the ring, and its peak as a brighter tick', () =>
  Effect.gen(function* () {
    const quiet = yield* draw(slot);
    const playing = yield* draw({
      ...slot,
      face: { ...slot.face, meter: { level: 0.5, peak: 0.7 } },
    });
    assert.notInclude(quiet.html, 'deck-ring-meter');
    assert.include(playing.html, 'deck-ring-meter');
    assert.include(playing.html, 'deck-ring-peak');
  }),
);

it.effect(
  'a progress bar runs near the top, inside the bezel, where the tilted deck shows it',
  () =>
    Effect.gen(function* () {
      const { at } = yield* draw({
        face: { icon: 'cpu', title: 'CPU', value: '32 %', progress: 1 },
        activity: 'idle',
      });
      // Inside the bezel: the outer top row stays plain, the bar is a little lower.
      assert.deepStrictEqual(at(100, 1), strip);
      assert.notDeepEqual(at(100, 13), strip);
      assert.deepStrictEqual(at(100, 98), strip);
    }),
);

it.effect('a load fills the tile from the bottom, as high as it goes', () =>
  Effect.gen(function* () {
    const { at } = yield* draw({
      face: { title: 'CPU', value: '30 %', fill: 0.3, tone: 'warning' },
      activity: 'idle',
    });
    // Near the bottom: tinted. Near the top: the plain tile.
    assert.notDeepEqual(at(5, 95), at(5, 5));
    assert.deepStrictEqual(at(5, 60), at(5, 5));
  }),
);

it.effect('a turned ring’s number takes its level’s colour, not red', () =>
  Effect.gen(function* () {
    const { html } = yield* draw({
      face: { title: 'Spotify', value: '100 %', gauge: { value: 0.5, mark: 0.5 } },
      activity: 'idle',
      reveal: true,
    });
    assert.include(html, '--level:rgb(56,229,30)');
  }),
);
