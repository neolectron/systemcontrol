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

export class RasterError extends Schema.TaggedError<RasterError>()('RasterError', {
  message: Schema.String,
}) {}
const failure = (cause: unknown) =>
  new RasterError({ message: cause instanceof Error ? cause.message : String(cause) });

/** Nix supplies a CJK collection through this variable; without it Takumi's bundled font covers Latin text. */
const cjkFont = Config.String('STREAMDECK_CJK_FONT').pipe(Config.option);
const families = ['Liberation Sans', 'Noto Sans CJK JP'];

/** Rasterises HTML with inline styles, as the deck views render it, with Takumi. */
export class Raster extends Context.Service<
  Raster,
  {
    readonly rgb: (html: string, size: Size) => Effect.Effect<Rgb, RasterError>;
    readonly png: (html: string, size: Size) => Effect.Effect<Uint8Array, RasterError>;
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
      const cjk = yield* cjkFont;
      if (Option.isSome(cjk)) {
        const data = yield* fs.readFile(cjk.value);
        yield* Effect.tryPromise({ try: () => renderer.registerFont(data), catch: failure });
      }
      // The native renderer is not reentrant. `prepare` fetches the remote
      // images a view draws (album art, game headers) and keeps them in
      // Takumi's shared download store; one that can't be fetched is left out
      // rather than failing the whole key.
      const lock = yield* Semaphore.make(1);
      const render = (html: string, size: Size, format: 'raw' | 'png') =>
        Semaphore.withPermit(lock)(
          Effect.tryPromise({
            try: async () => {
              const prepared = await renderer.prepare(html, {
                ...size,
                fontFamilies: families,
                images: { throwOnError: false },
              });
              return renderer.render(prepared, { format });
            },
            catch: failure,
          }),
        );
      return {
        png: (html, size) => render(html, size, 'png'),
        rgb: (html, size) =>
          Effect.map(render(html, size, 'raw'), (rgba) => {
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
