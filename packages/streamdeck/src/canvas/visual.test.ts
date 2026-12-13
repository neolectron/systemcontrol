import { NodeServices } from '@effect/platform-node';
import { assert, it } from '@effect/vitest';
import { Canvas, CanvasHost } from '@neolectron/effect-ui-canvas';
import * as NodeGraphics from '@neolectron/effect-ui-canvas/node';
import { plugin as audio } from '@systemcontrol/linux/audio/plugin.ts';
import { createCanvas, ImageData } from '@napi-rs/canvas';
import { Effect, FileSystem, Layer, Path, Schema, Stream } from 'effect';
import { Base64 } from 'effect/encoding';
import { FetchHttpClient } from 'effect/http';
import { Component, Renderer } from 'effect/ui';
import { Html } from 'effect/ui/html';
import { DeckHost } from '../engine/DeckHost.ts';
import { scoped } from '../engine/DeckStyle.ts';
import { Raster } from '../engine/Raster.ts';
import { html } from '../surfaces/Surface.ts';
import { faceView, type Look } from '../surfaces/FaceView.ts';
import { panelView } from '../surfaces/PanelView.ts';
import type { Panel } from '@systemcontrol/core/contract/Face.ts';
import { CanvasFace, CanvasPanel } from './CanvasFace.ts';
import { ImageBytes, PluginLooks } from './Queries.ts';
import * as Fonts from './Fonts.ts';

/**
 * The same surfaces drawn by Takumi (HTML + deck.css, as the device is drawn
 * today) and by effect-ui-canvas (yumcss looks), side by side, with how many
 * pixels differ. Fonts and anti-aliasing differ, so they are not expected to
 * match exactly; the test records the difference and fails only past a
 * generous bound that a missing look (a wrong colour, a missing ring) breaks.
 */

const key = { width: 112, height: 112 };
const segment = { width: 200, height: 100 };

type Fixture =
  | {
      readonly name: string;
      readonly size: typeof key;
      readonly look: Look;
      readonly plugin?: string;
      readonly surface: 'key' | 'screen';
    }
  | { readonly name: string; readonly size: typeof key; readonly panel: Panel };

const fixtures = (image: string): ReadonlyArray<Fixture> => [
  {
    name: 'key-lamp-on',
    surface: 'key',
    size: key,
    look: { face: { icon: 'lamp', title: 'Lamp', value: 'On', tone: 'active' }, activity: 'idle' },
  },
  {
    name: 'key-pressed',
    surface: 'key',
    size: key,
    look: { face: { icon: 'play', title: 'Previous track' }, activity: 'pressed' },
  },
  {
    name: 'key-art',
    surface: 'key',
    size: key,
    look: { face: { icon: 'pause', title: 'Artist', value: 'Song', art: image }, activity: 'idle' },
  },
  {
    name: 'key-progress-failed',
    surface: 'key',
    size: key,
    look: {
      face: { icon: 'hash', title: 'Counter', value: '579', progress: 0.4 },
      activity: 'failed',
    },
  },
  {
    name: 'key-fill',
    surface: 'key',
    size: key,
    look: {
      face: { icon: 'cpu', title: 'CPU', value: '62 %', fill: 0.62, tone: 'warning' },
      activity: 'idle',
    },
  },
  {
    name: 'segment-gauge',
    surface: 'screen',
    size: segment,
    look: {
      face: {
        icon: 'volume-2',
        title: 'Discord',
        value: '100 %',
        gauge: { value: 0.5, mark: 0.5 },
      },
      activity: 'idle',
    },
  },
  {
    name: 'segment-gauge-reveal',
    surface: 'screen',
    size: segment,
    look: {
      face: {
        icon: 'volume-x',
        title: 'Spotify',
        value: 'Muted',
        tone: 'danger',
        gauge: { value: 0, mark: 0.5 },
      },
      activity: 'idle',
      reveal: true,
    },
  },
  {
    name: 'segment-mixer-slot',
    surface: 'screen',
    size: segment,
    plugin: 'audio',
    look: {
      face: {
        icon: 'volume-2',
        title: 'Firefox',
        value: '80 %',
        gauge: { value: 0.4, mark: 0.5 },
        meter: { level: 0.3, peak: 0.45 },
      },
      activity: 'idle',
    },
  },
  {
    name: 'segment-unavailable',
    surface: 'screen',
    size: segment,
    look: { face: {}, note: 'Unavailable', activity: 'idle' },
  },
  {
    name: 'panel-now-playing',
    size: { width: 800, height: 100 },
    panel: {
      title: 'Supa Star',
      subtitle: 'Group Home',
      detail: '1:23 / 5:21',
      art: image,
      progress: 0.3,
    },
  },
];

const layers = Layer.mergeAll(Raster.layer, DeckHost.layer).pipe(
  Layer.provide(FetchHttpClient.layer),
  Layer.provideMerge(NodeServices.layer),
);

/** Drawn as the device is today: HTML from the deck view, Takumi with deck.css and the plugin's scoped styles. */
const takumi = (fixture: Fixture) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const css = yield* fs.readFileString(
      path.join(yield* path.fromFileUrl(new URL('../surfaces/', import.meta.url)), 'deck.css'),
    );
    const host = yield* DeckHost;
    const surface =
      'look' in fixture ? (fixture.surface === 'key' ? 'key:0' : 'screen:0:1') : 'screen:0:4';
    yield* Renderer.mount(
      Html.component({ name: 'One', model: Schema.Null, message: Schema.Never }).make({
        init: () => null,
        update: ($) => $.model,
        view: (h) =>
          h.div
            .attrs({
              'data-surface': surface,
              ...('plugin' in fixture && fixture.plugin ? { 'data-plugin': fixture.plugin } : {}),
            })
            .children(
              'look' in fixture
                ? faceView(h, fixture.look, fixture.size)
                : panelView(h, fixture.panel, fixture.size),
            ),
      }),
      {},
      host.root,
    );
    const node = (yield* host.current).find((frame) => frame.surface === surface)?.node ?? '';
    const styles = scoped([
      {
        id: 'audio',
        title: 'Audio',
        description: '',
        presets: [],
        operations: [],
        ...(audio.styles === undefined ? {} : { styles: audio.styles }),
      },
    ]);
    return (yield* (yield* Raster).rgba(html(node), fixture.size, `${css}\n${styles}`)).data;
  }).pipe(Effect.scoped, Effect.provide(layers));

/** Drawn by effect-ui-canvas with the yumcss looks. */
const canvas = (fixture: Fixture) =>
  Effect.gen(function* () {
    yield* Fonts.register;
    const Sheet = Canvas.component({ name: 'Sheet', model: Schema.Null, message: Schema.Never })
      .make({
        init: () => null,
        update: ($) => $.model,
        view: (h) =>
          h.box
            .style({
              width: fixture.size.width,
              height: fixture.size.height,
              flexDirection: 'row',
              ...('look' in fixture && fixture.surface === 'screen' ? { background: '#000' } : {}),
            })
            .children(
              'look' in fixture
                ? CanvasFace(h, {
                    key: 'face',
                    props: {
                      look: fixture.look,
                      ...fixture.size,
                      surface: fixture.surface,
                      ...(fixture.plugin === undefined ? {} : { plugin: fixture.plugin }),
                    },
                  })
                : h.box
                    .style({
                      flexGrow: 1,
                      alignSelf: 'stretch',
                      flexDirection: 'row',
                      background: '#000',
                    })
                    .children(
                      CanvasPanel(h, {
                        key: 'panel',
                        props: { panel: fixture.panel, ...fixture.size },
                      }),
                    ),
            ),
      })
      .pipe(
        Component.provide(
          Layer.mergeAll(
            ImageBytes.layer,
            PluginLooks.toLayer(Effect.succeed(() => Stream.succeed({ audio: audio.looks ?? [] }))),
          ),
        ),
      );
    const host = yield* CanvasHost.CanvasHost;
    yield* CanvasHost.mount(Sheet, {});
    // Pictures decode asynchronously: let them land, then paint.
    yield* Effect.sleep('150 millis');
    yield* host.flush;
    return { pixels: new Uint8Array((yield* host.snapshot).buffer) };
  }).pipe(
    Effect.scoped,
    Effect.provide(
      CanvasHost.layer({ ...fixture.size, maxFps: Infinity }).pipe(
        Layer.provideMerge(NodeGraphics.layer()),
        Layer.provideMerge(FetchHttpClient.layer),
        Layer.provideMerge(NodeServices.layer),
      ),
    ),
  );

/** Share of pixels whose colour differs by more than `tolerance` in any channel. */
const differing = (a: Uint8Array, b: Uint8Array, tolerance: number) => {
  let count = 0;
  for (let at = 0; at < a.length; at += 4) {
    const delta = Math.max(
      Math.abs((a[at] ?? 0) - (b[at] ?? 0)),
      Math.abs((a[at + 1] ?? 0) - (b[at + 1] ?? 0)),
      Math.abs((a[at + 2] ?? 0) - (b[at + 2] ?? 0)),
    );
    if (delta > tolerance) count++;
  }
  return count / (a.length / 4);
};

/** Takumi | canvas | difference (red where they differ by more than 32), scaled ×2. */
const sideBySide = (size: typeof key, a: Uint8Array, b: Uint8Array) => {
  const scale = 2;
  const gap = 8;
  const out = createCanvas((size.width * 3 + gap * 2) * scale, size.height * scale);
  const context = out.getContext('2d');
  context.imageSmoothingEnabled = false;
  context.fillStyle = '#444';
  context.fillRect(0, 0, out.width, out.height);
  const diff = new Uint8ClampedArray(a.length);
  for (let at = 0; at < a.length; at += 4) {
    const delta = Math.max(
      Math.abs((a[at] ?? 0) - (b[at] ?? 0)),
      Math.abs((a[at + 1] ?? 0) - (b[at + 1] ?? 0)),
      Math.abs((a[at + 2] ?? 0) - (b[at + 2] ?? 0)),
    );
    const grey = Math.round(((a[at] ?? 0) + (a[at + 1] ?? 0) + (a[at + 2] ?? 0)) / 9);
    diff.set(delta > 32 ? [255, 40, 40, 255] : [grey, grey, grey, 255], at);
  }
  for (const [index, data] of [a, b, diff].entries()) {
    const tile = createCanvas(size.width, size.height);
    tile
      .getContext('2d')
      .putImageData(new ImageData(new Uint8ClampedArray(data), size.width, size.height), 0, 0);
    context.drawImage(
      tile,
      index * (size.width + gap) * scale,
      0,
      size.width * scale,
      size.height * scale,
    );
  }
  return out.encode('png');
};

it.live(
  'the canvas deck draws each surface close to what Takumi draws',
  () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const out = path.join(
        yield* path.fromFileUrl(new URL('../../../../docs/canvas-deck/', import.meta.url)),
      );
      // `WRITE_DOCS=1` saves the side-by-side images in docs/canvas-deck.
      const write = process.env['WRITE_DOCS'] !== undefined;
      if (write) yield* fs.makeDirectory(out, { recursive: true });
      const art = yield* Effect.provide(
        Effect.flatMap(Raster, (raster) =>
          raster.png(
            '<div style="display:flex;width:64px;height:64px;background-image:linear-gradient(135deg,#d44,#46d)"></div>',
            { width: 64, height: 64 },
          ),
        ),
        layers,
      );
      const image = `data:image/png;base64,${Base64.encode(art)}`;
      const rows: Array<string> = [];
      for (const fixture of fixtures(image)) {
        const before = yield* takumi(fixture);
        const { pixels: after } = yield* canvas(fixture);
        const exact = differing(before, after, 0);
        const visible = differing(before, after, 32);
        rows.push(
          `| ${fixture.name} | ${fixture.size.width}×${fixture.size.height} | ${(exact * 100).toFixed(1)} % | ${(visible * 100).toFixed(1)} % |`,
        );
        if (write)
          yield* fs.writeFile(
            path.join(out, `${fixture.name}.png`),
            yield* Effect.promise(() => sideBySide(fixture.size, before, after)),
          );
        // A missing look (wrong background, no ring, no text) shows on far more pixels than fonts do.
        assert.isBelow(
          visible,
          0.2,
          `${fixture.name}: ${(visible * 100).toFixed(1)} % differ visibly`,
        );
      }
      const table = [
        '| surface | size | pixels differing at all | differing by > 32/255 |',
        '| --- | --- | ---: | ---: |',
        ...rows,
      ].join('\n');
      yield* Effect.log(`\n${table}`);
    }).pipe(Effect.provide(NodeServices.layer)),
  60_000,
);
