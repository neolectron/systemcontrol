import { Effect, FileSystem, Path } from 'effect';
import { Base64 } from 'effect/encoding';

const maxBytes = 1024 * 1024;
const text = (bytes: Uint8Array, from: number, to: number) =>
  new TextDecoder().decode(bytes.subarray(from, to));
const mime = (bytes: Uint8Array) =>
  bytes[0] === 0xff && bytes[1] === 0xd8
    ? 'image/jpeg'
    : text(bytes, 1, 4) === 'PNG'
      ? 'image/png'
      : text(bytes, 0, 4) === 'RIFF' && text(bytes, 8, 12) === 'WEBP'
        ? 'image/webp'
        : undefined;

/** Album art as an image URL a surface can draw: http(s) art as is, local files inlined as data URIs. */
export const make = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const cache = new Map<string, string | null>();
  const inline = (url: URL) =>
    Effect.gen(function* () {
      const file = yield* path.fromFileUrl(url);
      if (Number((yield* fs.stat(file)).size) > maxBytes) return null;
      const bytes = yield* fs.readFile(file);
      const type = mime(bytes);
      return type ? `data:${type};base64,${Base64.encode(bytes)}` : null;
    }).pipe(Effect.orElseSucceed(() => null));
  return (source: string | null): Effect.Effect<string | null> =>
    Effect.suspend(() => {
      const url = source === null ? null : URL.parse(source);
      if (url === null || source === null) return Effect.succeed(null);
      if (url.protocol === 'http:' || url.protocol === 'https:') return Effect.succeed(source);
      if (url.protocol !== 'file:') return Effect.succeed(null);
      const cached = cache.get(source);
      if (cached !== undefined) return Effect.succeed(cached);
      return Effect.tap(inline(url), (data) =>
        Effect.sync(() => {
          if (cache.size >= 8) cache.delete(cache.keys().next().value ?? '');
          cache.set(source, data);
        }),
      );
    });
});
