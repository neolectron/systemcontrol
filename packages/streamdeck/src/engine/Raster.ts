import {
  Cache,
  Config,
  Context,
  Duration,
  Effect,
  Exit,
  FileSystem,
  Layer,
  Option,
  Path,
  Schema,
} from 'effect';
import { HttpClient } from 'effect/http';
import type { Rgba, Size } from '../device/Device.ts';
import { fontFamily, type TextLine } from '../surfaces/Text.ts';

export class RasterError extends Schema.TaggedError<RasterError>()('RasterError', {
  message: Schema.String,
}) {}
const failure = (cause: unknown) =>
  new RasterError({ message: cause instanceof Error ? cause.message : String(cause) });

/** Nix supplies a CJK collection through this variable; without it Takumi's bundled font covers Latin text. */
const cjkFont = Config.String('STREAMDECK_CJK_FONT').pipe(Config.option);
/** And a color emoji font (Noto Color Emoji), so emoji in titles draw instead of vanishing. */
const emojiFont = Config.String('STREAMDECK_EMOJI_FONT').pipe(Config.option);

/**
 * The remote images an HTML surface draws (album art, game headers), from
 * `src` attributes and `url()` values. `data:` URLs and inline SVG carry their
 * own bytes.
 */
export const images = (html: string): ReadonlyArray<string> => [
  ...new Set(
    [...html.matchAll(/(?:src="|url\(\s*['"]?)(https?:\/\/[^'")\s]+)/gi)].flatMap(([, url]) =>
      url === undefined ? [] : [url.replaceAll('&amp;', '&')],
    ),
  ),
];

/**
 * Rasterises HTML surfaces with Takumi, natively and off the main thread.
 * Surfaces stay HTML on purpose: only Takumi's HTML reader draws an inline
 * `svg` styled by the page's stylesheet (the gauge ring's classes); a node
 * tree makes each `svg` an isolated image, and draws no faster.
 */
export class Raster extends Context.Service<
  Raster,
  {
    /** Draws HTML at a size, styled by `css` (the deck's stylesheet), as RGBA. */
    readonly rgba: (html: string, size: Size, css?: string) => Effect.Effect<Rgba, RasterError>;
    readonly png: (
      html: string,
      size: Size,
      css?: string,
    ) => Effect.Effect<Uint8Array, RasterError>;
    /** The width each line takes when drawn, with the deck's fonts, in pixels. */
    readonly measure: (
      lines: ReadonlyArray<TextLine>,
    ) => Effect.Effect<ReadonlyArray<number>, RasterError>;
  }
>()('@systemcontrol/streamdeck/Raster') {
  static readonly layer = Layer.effect(
    Raster,
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const http = HttpClient.filterStatusOk(yield* HttpClient.HttpClient);
      const takumi = yield* Effect.tryPromise({
        try: () => import('@takumi-rs/core'),
        catch: failure,
      });
      const renderer = new takumi.Renderer();
      const fonts = yield* path.fromFileUrl(new URL('../../assets/fonts/', import.meta.url));
      for (const [file, weight] of [
        ['LiberationSans-Regular.ttf', 400],
        ['LiberationSans-Bold.ttf', 700],
      ] as const) {
        const data = yield* fs.readFile(path.join(fonts, file));
        yield* Effect.tryPromise({
          try: () => renderer.registerFont({ data, name: 'Liberation Sans', weight }),
          catch: failure,
        });
      }
      // The fallback chain: Latin, then CJK, then emoji, each when Nix supplies it.
      const families = ['Liberation Sans'];
      for (const file of [yield* cjkFont, yield* emojiFont]) {
        if (Option.isNone(file)) continue;
        const data = yield* fs.readFile(file.value);
        const registered = yield* Effect.tryPromise({
          try: () => renderer.registerFont(data),
          catch: failure,
        });
        families.push(...registered.map((family) => family.name));
      }
      // Each remote image is downloaded once and handed to every render that
      // draws it; Takumi keeps it decoded. One that can't be fetched is left
      // out of the picture, and tried again a minute later.
      const downloads = yield* Cache.makeWith(
        (url: string) =>
          http.get(url).pipe(
            Effect.flatMap((response) => response.arrayBuffer),
            Effect.map((buffer) => new Uint8Array(buffer)),
            Effect.timeout('10 seconds'),
            Effect.mapError(failure),
          ),
        {
          capacity: 64,
          timeToLive: (exit) => (Exit.isSuccess(exit) ? Duration.infinity : '1 minute'),
        },
      );
      const fetched = (html: string) =>
        Effect.forEach(
          images(html),
          (src) =>
            Cache.get(downloads, src).pipe(
              Effect.map((data) => [{ src, data }]),
              Effect.orElseSucceed(() => []),
            ),
          { concurrency: 'unbounded' },
        ).pipe(Effect.map((entries) => entries.flat()));
      // One renderer takes overlapping renders and draws them in parallel on
      // its own threads, so surfaces that change together draw together.
      const render = (html: string, size: Size, format: 'raw' | 'png', css = '') =>
        Effect.flatMap(fetched(html), (sources) =>
          Effect.tryPromise({
            try: () =>
              renderer.render(html, {
                ...size,
                format,
                fontFamilies: families,
                css: [css],
                images: sources,
              }),
            catch: failure,
          }),
        );
      const measure = (lines: ReadonlyArray<TextLine>) =>
        Effect.tryPromise({
          try: () =>
            renderer.measure(
              {
                type: 'container',
                style: { display: 'flex', flexDirection: 'column', alignItems: 'flex-start' },
                children: lines.map((line) => ({
                  type: 'text' as const,
                  text: line.text,
                  style: {
                    fontFamily,
                    fontSize: line.size,
                    fontWeight: line.bold ? 700 : 400,
                    whiteSpace: 'nowrap',
                  },
                })),
              },
              { fontFamilies: families },
            ),
          catch: failure,
        }).pipe(
          Effect.map((root) =>
            lines.map((_, index) => Math.ceil(root.children[index]?.width ?? 0)),
          ),
        );
      return {
        measure,
        png: (html, size, css) => render(html, size, 'png', css),
        rgba: (html, size, css) =>
          Effect.map(render(html, size, 'raw', css), (data) => ({ ...size, data })),
      };
    }),
  );
}
