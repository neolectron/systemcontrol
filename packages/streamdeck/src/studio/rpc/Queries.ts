import {
  Activity,
  InvocationError,
  Live,
  PluginInfo,
} from '@systemcontrol/core/registry/Registry.ts';
import { Resolved } from '@systemcontrol/core/contract/Preset.ts';
import { Effect, Schema, Stream } from 'effect';
import type { RpcClientError } from 'effect/rpc/RpcClientError';
import { Query } from 'effect/ui';
import { BackendError, LiveFace, Snapshot } from '../../surfaces/DeckBackend.ts';
import { SurfaceChange } from '../../surfaces/Surface.ts';
import { StudioClient } from './StudioClient.ts';

const lost = (error: RpcClientError) => new BackendError({ message: error.message });

/** The profile, the page the deck is on, its layout and connection, and the open panel. */
export class StudioSnapshot extends Query.StreamService<StudioSnapshot>()('studio/Snapshot', {
  success: Snapshot,
  error: BackendError,
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const client = yield* StudioClient;
      return () => client.Snapshot().pipe(Stream.mapError(lost));
    }),
  );
}

/** How an operation looks right now, for the editor's previews and the plugin cards. */
export class StudioFace extends Query.StreamService<StudioFace>()('studio/Face', {
  args: { operation: Schema.String, input: Schema.Json },
  success: LiveFace,
  error: BackendError,
  idleTimeToLive: '10 seconds',
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const client = yield* StudioClient;
      return ({ operation, input }) =>
        client.Face({ operation, input }).pipe(Stream.mapError(lost));
    }),
  );
}

type Surfaces = Readonly<Record<string, SurfaceChange>>;
const none: Surfaces = {};

/** The surfaces the engine draws, as it draws them: the live deck mirrors these. */
export class StudioSurfaces extends Query.StreamService<StudioSurfaces>()('studio/Surfaces', {
  success: Schema.Record(Schema.String, SurfaceChange),
  error: BackendError,
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const client = yield* StudioClient;
      return () =>
        client.Surfaces().pipe(
          Stream.mapError(lost),
          Stream.scan(
            () => none,
            (all: Surfaces, change): Surfaces => {
              if (change._tag === 'Drawn') return { ...all, [change.surface]: change };
              const { [change.surface]: _, ...rest } = all;
              return rest;
            },
          ),
        );
    }),
  );
}

/** Every plugin with its actions and sources, as the engine has them now. */
export class StudioCatalogue extends Query.StreamService<StudioCatalogue>()('studio/Catalogue', {
  success: Schema.Array(PluginInfo),
  error: BackendError,
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const client = yield* StudioClient;
      return () => client.Catalogue().pipe(Stream.mapError(lost));
    }),
  );
}

/** The latest invocations, newest first. */
export class StudioActivity extends Query.StreamService<StudioActivity>()('studio/Activity', {
  success: Schema.Array(Activity),
  error: BackendError,
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const client = yield* StudioClient;
      return () => client.Activity().pipe(Stream.mapError(lost));
    }),
  );
}

/** A source's live JSON value for one input. */
export class SourceValue extends Query.StreamService<SourceValue>()('studio/SourceValue', {
  args: { id: Schema.String, input: Schema.Json },
  success: Live(Schema.Json),
  error: Schema.Union([InvocationError, BackendError]),
  idleTimeToLive: '10 seconds',
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const client = yield* StudioClient;
      return ({ id, input }) =>
        client
          .Watch({ id, input })
          .pipe(
            Stream.mapError((error) => (error instanceof InvocationError ? error : lost(error))),
          );
    }),
  );
}

/** The stylesheet the deck is drawn with, the same one the device's renderer uses. */
export class StudioDeckStyle extends Query.StreamService<StudioDeckStyle>()('studio/DeckStyle', {
  success: Schema.String,
  error: BackendError,
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const client = yield* StudioClient;
      return () => client.DeckStyle().pipe(Stream.mapError(lost));
    }),
  );
}

/** A preset resolved with a tile's config, for the editor's previews and setup form. */
export class StudioPreset extends Query.StreamService<StudioPreset>()('studio/Preset', {
  args: { id: Schema.String, config: Schema.Json, dials: Schema.optional(Schema.Int) },
  success: Resolved,
  error: Schema.Union([InvocationError, BackendError]),
  idleTimeToLive: '10 seconds',
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const client = yield* StudioClient;
      return ({ id, config, dials }) =>
        Stream.fromEffect(
          client
            .Preset({ id, config, ...(dials === undefined ? {} : { dials }) })
            .pipe(
              Effect.mapError((error) => (error instanceof InvocationError ? error : lost(error))),
            ),
        );
    }),
  );
}
