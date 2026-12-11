import { NodeServices } from '@effect/platform-node';
import { assert, describe, it } from '@effect/vitest';
import { Effect, Layer } from 'effect';
import { FetchHttpClient, HttpClient, HttpClientResponse } from 'effect/http';
import { images, Raster } from './Raster.ts';
import { fontFamily } from '../surfaces/Text.ts';

const layer = Raster.layer.pipe(
  Layer.provide(FetchHttpClient.layer),
  Layer.provideMerge(NodeServices.layer),
);

/** The rightmost column with a lit pixel. */
const inkRight = (image: { width: number; height: number; data: Uint8Array }) => {
  let right = -1;
  for (let y = 0; y < image.height; y++)
    for (let x = 0; x < image.width; x++)
      if ((image.data[(y * image.width + x) * 4] ?? 0) > 60) right = Math.max(right, x);
  return right;
};

describe('Raster images', () => {
  it('finds the remote images a surface draws, and only those', () => {
    assert.deepStrictEqual(
      images(
        `<div style="background-image:url(https://i.scdn.co/a.jpg?x=1&amp;y=2)"><img src="http://cdn/b.png"><img src="data:image/png;base64,AA"><div style="background-image:url('https://i.scdn.co/a.jpg?x=1&amp;y=2')"></div></div>`,
      ),
      ['https://i.scdn.co/a.jpg?x=1&y=2', 'http://cdn/b.png'],
    );
  });

  it.effect('downloads a picture once and draws it; one that fails is left out', () => {
    const requests: Array<string> = [];
    let art: Uint8Array = new Uint8Array();
    const client = HttpClient.make((request, url) =>
      Effect.sync(() => {
        requests.push(url.toString());
        return HttpClientResponse.fromWeb(
          request,
          url.pathname === '/art.png'
            ? new Response(new Uint8Array(art), { status: 200 })
            : new Response('gone', { status: 404 }),
        );
      }),
    );
    return Effect.gen(function* () {
      const raster = yield* Raster;
      art = yield* raster.png(
        '<div style="display:flex;width:16px;height:16px;background-color:#ff0000"></div>',
        { width: 16, height: 16 },
      );
      const draw = (src: string) =>
        raster.rgba(
          `<div style="display:flex;width:16px;height:16px;background-color:#000000;background-image:url(${src});background-size:cover"></div>`,
          { width: 16, height: 16 },
        );
      const middle = (image: { data: Uint8Array }) =>
        Array.from(image.data.subarray((8 * 16 + 8) * 4, (8 * 16 + 8) * 4 + 3));
      assert.deepStrictEqual(middle(yield* draw('http://art.test/art.png')), [255, 0, 0]);
      assert.deepStrictEqual(middle(yield* draw('http://art.test/art.png')), [255, 0, 0]);
      assert.deepStrictEqual(middle(yield* draw('http://art.test/missing.png')), [0, 0, 0]);
      assert.deepStrictEqual(middle(yield* draw('http://art.test/missing.png')), [0, 0, 0]);
      // Each picture was asked for once: the failure is remembered for a minute.
      assert.deepStrictEqual(requests, ['http://art.test/art.png', 'http://art.test/missing.png']);
    }).pipe(
      Effect.provide(
        Raster.layer.pipe(
          Layer.provide(Layer.succeed(HttpClient.HttpClient, client)),
          Layer.provide(NodeServices.layer),
        ),
      ),
    );
  });
});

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
        const image = yield* raster.rgba(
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

  it.effect('draws emoji in color and counts their width, as in track titles', () =>
    Effect.gen(function* () {
      const raster = yield* Raster;
      const draw = (text: string) =>
        raster.rgba(
          `<div style="display:flex;width:240px;height:60px;background:#000;color:#fff;font-family:${fontFamily};font-size:40px">${text}</div>`,
          { width: 240, height: 60 },
        );
      /** Pixels clearly not grey: white text never has them, emoji do. */
      const colored = (image: { data: Uint8Array }) => {
        let count = 0;
        for (let i = 0; i < image.data.length; i += 4) {
          const [r = 0, g = 0, b = 0] = [image.data[i], image.data[i + 1], image.data[i + 2]];
          if (Math.max(r, g, b) - Math.min(r, g, b) > 40) count++;
        }
        return count;
      };
      assert.strictEqual(colored(yield* draw('Plain')), 0);
      for (const emoji of ['😝', '🇫🇷', '⚜'])
        assert.isAbove(colored(yield* draw(emoji)), 100, `${emoji} draws in color`);
      const [plain = 0, withEmoji = 0] = yield* raster.measure([
        { text: 'Song', size: 20, bold: false },
        { text: 'Song 😝🇫🇷', size: 20, bold: false },
      ]);
      assert.isAbove(withEmoji, plain + 30);
    }).pipe(Effect.provide(layer)),
  );
});
