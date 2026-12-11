import { NodeServices } from '@effect/platform-node';
import { assert, describe, it } from '@effect/vitest';
import { Config, Effect, FileSystem, Layer, Path, Schema, Stream } from 'effect';
import { Base64 } from 'effect/encoding';
import { FetchHttpClient } from 'effect/http';
import { ChildProcess, ChildProcessSpawner } from 'effect/process';
import { Renderer } from 'effect/ui';
import { Html } from 'effect/ui/html';
import { DeckHost } from '../engine/DeckHost.ts';
import { Raster } from '../engine/Raster.ts';
import { html, type SurfaceNode } from './Surface.ts';
import { faceView, type Look } from './FaceView.ts';
import { panelView } from './PanelView.ts';

/**
 * The device and the Studio must draw a surface alike. Each fixture is drawn
 * by Takumi with deck.css alone, as the engine draws the device, and by
 * Chromium inside the Studio's own markup with deck.css and the Studio's
 * style.css, as the Studio shows it. A rule of the Studio that changes how a
 * surface looks, or a deck.css rule Takumi can't draw, fails here.
 */

const key = { width: 112, height: 112 };
const segment = { width: 200, height: 100 };
const art = Effect.gen(function* () {
  const raster = yield* Raster;
  const png = yield* raster.png(
    '<div style="display:flex;width:64px;height:64px;background-image:linear-gradient(135deg,#d44,#46d)"></div>',
    { width: 64, height: 64 },
  );
  return `data:image/png;base64,${Base64.encode(png)}`;
});
const fixtures = (image: string) =>
  [
    {
      surface: 'key:0',
      size: key,
      look: {
        face: { icon: 'lamp', title: 'Lamp', value: 'On', tone: 'active' },
        activity: 'idle',
      },
    },
    {
      surface: 'key:1',
      size: key,
      look: { face: { icon: 'play', title: 'Previous track' }, activity: 'pressed' },
    },
    {
      surface: 'key:2',
      size: key,
      look: {
        face: { icon: 'pause', title: 'Artist', value: 'Song', art: image },
        activity: 'idle',
      },
    },
    {
      surface: 'key:3',
      size: key,
      look: {
        face: { icon: 'hash', title: 'Counter', value: '579', progress: 0.4 },
        activity: 'failed',
      },
    },
    {
      surface: 'key:4',
      size: key,
      look: {
        face: { icon: 'cpu', title: 'CPU', value: '62 %', fill: 0.62, tone: 'warning' },
        activity: 'idle',
      },
    },
    {
      surface: 'screen:0:1',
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
      surface: 'screen:1:1',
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
      surface: 'screen:2:1',
      size: segment,
      look: { face: {}, note: 'Unavailable', activity: 'idle' },
    },
  ] satisfies ReadonlyArray<{ surface: string; size: typeof key; look: Look }>;
const panel = { surface: 'screen:1:4', size: { width: 800, height: 100 } };

const Sheet = (image: string) =>
  Html.component({ name: 'Sheet', model: Schema.Null, message: Schema.Never }).make({
    init: () => null,
    update: ($) => $.model,
    view: (h) =>
      h.div.children(
        ...fixtures(image).map(({ surface, size, look }) =>
          h.div.attr('data-surface', surface).children(faceView(h, look, size)),
        ),
        h.div.attr('data-surface', panel.surface).children(
          panelView(
            h,
            {
              title: 'Supa Star',
              subtitle: 'Group Home',
              detail: '1:23 / 5:21',
              art: image,
              progress: 0.3,
            },
            panel.size,
          ),
        ),
      ),
  });

type Image = { readonly width: number; readonly height: number; readonly data: Uint8Array };

/** Share of pixels with no close match within one pixel in the other image: tolerant of anti-aliasing, not of shapes or colours. */
const mismatch = (a: Image, b: Image) => {
  let bad = 0;
  const at = (image: Image, x: number, y: number) => (y * image.width + x) * 4;
  for (let y = 0; y < a.height; y++)
    for (let x = 0; x < a.width; x++) {
      let found = false;
      for (let dy = -1; dy <= 1 && !found; dy++)
        for (let dx = -1; dx <= 1 && !found; dx++) {
          const nx = x + dx;
          const ny = y + dy;
          if (nx < 0 || ny < 0 || nx >= b.width || ny >= b.height) continue;
          const i = at(a, x, y);
          const j = at(b, nx, ny);
          found = [0, 1, 2].every(
            (c) => Math.abs((a.data[i + c] ?? 0) - (b.data[j + c] ?? 0)) <= 48,
          );
        }
      if (!found) bad++;
    }
  return bad / (a.width * a.height);
};

describe('deck parity', () => {
  it.effect('the Studio’s stylesheet never touches how the deck looks', () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const root = yield* path.fromFileUrl(new URL('../..', import.meta.url));
      const css = yield* fs.readFileString(path.join(root, 'web/style.css'));
      const selectors = css
        .replace(/\/\*[\s\S]*?\*\//g, '')
        .split('{')
        .slice(0, -1)
        .map((chunk) => chunk.split('}').at(-1)?.trim() ?? '');
      const reaching = selectors.filter((selector) =>
        /\.deck(?![a-z-]*-deck)\b|\[data-(surface|plugin|look|activity|tone)/.test(selector),
      );
      assert.deepStrictEqual(reaching, [], 'style these in src/surfaces/deck.css instead');
    }).pipe(Effect.provide(NodeServices.layer)),
  );

  it.live('the device never draws the Studio’s input outline', () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const raster = yield* Raster;
      const host = yield* DeckHost;
      const root = yield* path.fromFileUrl(new URL('../..', import.meta.url));
      const deckCss = yield* fs.readFileString(path.join(root, 'src/surfaces/deck.css'));
      yield* Renderer.mount(Sheet(yield* art), {}, host.root);
      const frames = new Map((yield* host.current).map((frame) => [frame.surface, frame.node]));
      for (const [surface, size] of [
        ['key:0', key],
        ['screen:0:1', segment],
      ] as const) {
        const node = frames.get(surface);
        assert(node !== undefined && typeof node !== 'string', surface);
        const plain = yield* raster.rgba(html(node), size, deckCss);
        const marked = yield* raster.rgba(
          html({ ...node, attrs: { ...node.attrs, 'data-input': '' } }),
          size,
          deckCss,
        );
        assert.deepStrictEqual(marked.data, plain.data, surface);
      }
    }).pipe(
      Effect.scoped,
      Effect.provide(
        Layer.mergeAll(DeckHost.layer, Raster.layer).pipe(
          Layer.provide(FetchHttpClient.layer),
          Layer.provideMerge(NodeServices.layer),
        ),
      ),
    ),
  );

  it.live(
    'the Studio draws every kind of surface as the device does',
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const raster = yield* Raster;
        const host = yield* DeckHost;
        const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
        const chromium = yield* Config.String('CHROMIUM');
        const image = yield* art;
        yield* Renderer.mount(Sheet(image), {}, host.root);
        const frames = new Map<string, SurfaceNode>(
          (yield* host.current).map((frame) => [frame.surface, frame.node]),
        );
        const root = yield* path.fromFileUrl(new URL('../..', import.meta.url));
        const deckCss = yield* fs.readFileString(path.join(root, 'src/surfaces/deck.css'));
        const surfaces = [...fixtures(image), panel];

        // The Studio's page: its stylesheet, the deck's, and each surface in the mirror's markup.
        const gap = 20;
        const placed = surfaces.reduce<
          ReadonlyArray<{ surface: string; x: number; y: number; size: typeof key }>
        >((all, { surface, size }) => {
          const previous = all.at(-1);
          return [
            ...all,
            { surface, size, y: previous ? previous.y + previous.size.height + gap : gap, x: gap },
          ];
        }, []);
        const width = 900;
        const height = (placed.at(-1)?.y ?? 0) + (placed.at(-1)?.size.height ?? 0) + gap;
        const fonts = path.join(root, 'assets/fonts');
        const page = `<!doctype html><html><head><meta charset="utf-8">
<link rel="stylesheet" href="file://${path.join(root, 'web/style.css')}">
<style>
@font-face { font-family: 'Liberation Sans'; src: url('file://${fonts}/LiberationSans-Regular.ttf'); font-weight: 400; }
@font-face { font-family: 'Liberation Sans'; src: url('file://${fonts}/LiberationSans-Bold.ttf'); font-weight: 700; }
html, body { margin: 0; background: #000; }
${deckCss}
</style></head><body>
${placed
  .map(
    ({ surface, x, y }) =>
      `<div class="live-deck" style="position:absolute;left:${x}px;top:${y}px"><div class="deck" style="--frame:0px;padding:0;background:none;box-shadow:none"><div class="${surface.startsWith('key') ? 'mirror-key' : 'mirror-screen deck-screen'}">${html(frames.get(surface) ?? '')}</div></div></div>`,
  )
  .join('\n')}
</body></html>`;
        const directory = yield* fs.makeTempDirectoryScoped();
        yield* fs.writeFileString(path.join(directory, 'page.html'), page);
        const shot = path.join(directory, 'shot.png');
        // Only the deck's own fonts, unhinted like Takumi's, whatever the machine has: the same render here and in the Nix build.
        const fontsConf = path.join(directory, 'fonts.conf');
        yield* fs.writeFileString(
          fontsConf,
          `<?xml version="1.0"?><fontconfig><dir>${fonts}</dir><cachedir>${path.join(directory, 'fontcache')}</cachedir><match target="font"><edit name="antialias"><bool>true</bool></edit><edit name="hinting"><bool>false</bool></edit><edit name="rgba"><const>none</const></edit></match></fontconfig>`,
        );
        const handle = yield* spawner.spawn(
          ChildProcess.make(
            chromium,
            [
              '--headless=new',
              '--no-sandbox',
              '--disable-gpu',
              '--hide-scrollbars',
              '--force-device-scale-factor=1',
              '--allow-file-access-from-files',
              `--user-data-dir=${path.join(directory, 'profile')}`,
              `--window-size=${width},${height}`,
              '--virtual-time-budget=3000',
              `--screenshot=${shot}`,
              `file://${path.join(directory, 'page.html')}`,
            ],
            {
              stdin: 'ignore',
              env: { HOME: directory, FONTCONFIG_FILE: fontsConf },
              extendEnv: true,
            },
          ),
        );
        yield* Stream.runDrain(handle.stderr);
        yield* handle.exitCode;
        // Takumi decodes the screenshot: an image drawn at its own size is its pixels.
        const png = Base64.encode(yield* fs.readFile(shot));
        const browser = yield* raster.rgba(
          `<div style="display:flex;width:${width}px;height:${height}px"><img src="data:image/png;base64,${png}" style="width:${width}px;height:${height}px"></div>`,
          { width, height },
        );
        const crop = ({ x, y, size }: (typeof placed)[number]): Image => {
          const data = new Uint8Array(size.width * size.height * 4);
          for (let row = 0; row < size.height; row++)
            data.set(
              browser.data.subarray(
                ((y + row) * width + x) * 4,
                ((y + row) * width + x + size.width) * 4,
              ),
              row * size.width * 4,
            );
          return { ...size, data };
        };
        const results = yield* Effect.forEach(placed, (place) =>
          Effect.map(
            raster.rgba(html(frames.get(place.surface) ?? ''), place.size, deckCss),
            (device) => ({
              surface: place.surface,
              off: mismatch(device, crop(place)),
            }),
          ),
        );
        for (const { surface, off } of results)
          // The panel's text anti-aliasing differs a little.
          assert.isBelow(
            off,
            surface === panel.surface ? 0.005 : 0.001,
            `${surface}: ${(off * 100).toFixed(2)}% of its pixels differ`,
          );
      }).pipe(
        Effect.scoped,
        Effect.provide(
          Layer.mergeAll(DeckHost.layer, Raster.layer).pipe(
            Layer.provide(FetchHttpClient.layer),
            Layer.provideMerge(NodeServices.layer),
          ),
        ),
      ),
    60_000,
  );
});
