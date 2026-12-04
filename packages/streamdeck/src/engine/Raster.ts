import {
  Config,
  Context,
  Effect,
  FileSystem,
  Layer,
  Option,
  Path,
  Schema,
  Semaphore,
} from 'effect';
import type { Rgb, Size } from '../device/Device.ts';
import { fontFamily, type TextLine } from '../surfaces/Text.ts';

export class RasterError extends Schema.TaggedError<RasterError>()('RasterError', {
  message: Schema.String,
}) {}
const failure = (cause: unknown) =>
  new RasterError({ message: cause instanceof Error ? cause.message : String(cause) });

const escape = (text: string) =>
  text.replace(/[&<>"]/g, (character) =>
    character === '&'
      ? '&amp;'
      : character === '<'
        ? '&lt;'
        : character === '>'
          ? '&gt;'
          : '&quot;',
  );

/** Nix supplies a CJK collection through this variable; without it Takumi's bundled font covers Latin text. */
const cjkFont = Config.String('STREAMDECK_CJK_FONT').pipe(Config.option);
/** And a color emoji font (Noto Color Emoji), so emoji in titles draw instead of vanishing. */
const emojiFont = Config.String('STREAMDECK_EMOJI_FONT').pipe(Config.option);

/** Rasterises HTML with inline styles, as the deck views render it, with Takumi. */
export class Raster extends Context.Service<
  Raster,
  {
    /** Draws HTML at a size, styled by `css` (the deck's stylesheet). */
    readonly rgb: (html: string, size: Size, css?: string) => Effect.Effect<Rgb, RasterError>;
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
      // The native renderer is not reentrant. `prepare` fetches the remote
      // images a view draws (album art, game headers) and keeps them in
      // Takumi's shared download store; one that can't be fetched is left out
      // rather than failing the whole key.
      const lock = yield* Semaphore.make(1);
      const render = (html: string, size: Size, format: 'raw' | 'png', css = '') =>
        Semaphore.withPermit(lock)(
          Effect.tryPromise({
            try: async () => {
              const prepared = await renderer.prepare(html, {
                ...size,
                fontFamilies: families,
                css: [css],
                images: { throwOnError: false },
              });
              return renderer.render(prepared, { format });
            },
            catch: failure,
          }),
        );
      const measure = (lines: ReadonlyArray<TextLine>) =>
        Semaphore.withPermit(lock)(
          Effect.tryPromise({
            try: () =>
              renderer.measure(
                `<div style="display:flex;flex-direction:column;align-items:flex-start">${lines
                  .map(
                    (line) =>
                      `<span style="font-family:${fontFamily};font-size:${line.size}px;font-weight:${line.bold ? 700 : 400};white-space:nowrap">${escape(line.text)}</span>`,
                  )
                  .join('')}</div>`,
                { fontFamilies: families },
              ),
            catch: failure,
          }),
        ).pipe(
          Effect.map((root) =>
            lines.map((_, index) => Math.ceil(root.children[index]?.width ?? 0)),
          ),
        );
      return {
        measure,
        png: (html, size, css) => render(html, size, 'png', css),
        rgb: (html, size, css) =>
          Effect.map(render(html, size, 'raw', css), (rgba) => {
            const data = new Uint8Array(size.width * size.height * 3);
            for (let from = 0, to = 0; to < data.length; from += 4, to += 3) {
              data[to] = rgba[from] ?? 0;
              data[to + 1] = rgba[from + 1] ?? 0;
              data[to + 2] = rgba[from + 2] ?? 0;
            }
            return { ...size, data };
          }),
      };
    }),
  );
}
