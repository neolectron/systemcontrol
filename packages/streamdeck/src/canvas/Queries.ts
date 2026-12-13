import { Looks } from '@systemcontrol/core/contract/Looks.ts';
import { Registry } from '@systemcontrol/core/registry/Registry.ts';
import { Effect, Result, Schema, Stream } from 'effect';
import { Base64 } from 'effect/encoding';
import { HttpClient } from 'effect/http';
import { Query } from 'effect/ui';

export class ImageError extends Schema.TaggedError<ImageError>()('ImageError', {
  message: Schema.String,
}) {}

const failed = (cause: unknown) =>
  new ImageError({ message: cause instanceof Error ? cause.message : String(cause) });

/**
 * An image's encoded bytes, for a canvas `image` (album art, an app icon):
 * a `data:` URL decoded, or a remote one downloaded. Surfaces showing the
 * same picture share one download.
 */
export class ImageBytes extends Query.StreamService<ImageBytes>()('deck/ImageBytes', {
  args: { url: Schema.String },
  success: Schema.Uint8Array,
  error: ImageError,
  idleTimeToLive: '1 minute',
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const http = HttpClient.filterStatusOk(yield* HttpClient.HttpClient);
      return ({ url }) => {
        const inline = /^data:[^;,]*;base64,(.*)$/s.exec(url);
        if (inline !== null) {
          const bytes = Base64.decode(inline[1] ?? '');
          return Result.isSuccess(bytes)
            ? Stream.succeed(bytes.success)
            : Stream.fail(failed(bytes.failure));
        }
        return Stream.fromEffect(
          http.get(url).pipe(
            Effect.flatMap((response) => response.arrayBuffer),
            Effect.map((buffer) => new Uint8Array(buffer)),
            Effect.timeout('10 seconds'),
            Effect.mapError(failed),
          ),
        );
      };
    }),
  );
}

/** Every plugin's looks, by plugin id, as plugins come and go. */
export class PluginLooks extends Query.StreamService<PluginLooks>()('deck/PluginLooks', {
  success: Schema.Record(Schema.String, Looks),
  error: Schema.Never,
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const registry = yield* Registry;
      return () =>
        registry.catalogue.pipe(
          Stream.map((plugins) =>
            Object.fromEntries(
              plugins.flatMap((plugin) =>
                plugin.looks === undefined ? [] : [[plugin.id, plugin.looks] as const],
              ),
            ),
          ),
        );
    }),
  );
}
