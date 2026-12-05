import {
  Activity,
  InvocationError,
  Live,
  PluginInfo,
} from '@systemcontrol/core/registry/Registry.ts';
import { Resolved } from '@systemcontrol/core/contract/Preset.ts';
import { Effect, Schedule, Schema, Stream } from 'effect';
import type { RpcClientError } from 'effect/rpc/RpcClientError';
import { Query } from 'effect/ui';
import { BackendError, LiveFace, Snapshot } from '../../surfaces/DeckBackend.ts';
import { SurfaceChange } from '../../surfaces/Surface.ts';
import { VarFaces, varFaces } from '../../surfaces/Styled.ts';
import { Show } from '../../profile/Profile.ts';
import { StudioClient } from './StudioClient.ts';

const lost = (error: RpcClientError) => new BackendError({ message: error.message });

/**
 * A stream from the engine that outlives the engine: while it is away
 * (restarting, say) the stream waits and starts again, so what the Studio
 * shows stays as it was instead of failing. `StudioLink` says it's away.
 */
const lasting = <A, E, R>(stream: Stream.Stream<A, E | RpcClientError, R>) =>
  stream.pipe(Stream.retry(Schedule.spaced('1 second'))) as Stream.Stream<A, never, R>;

/** Whether the engine answers now: false while it is away, until it is back. */
export class StudioLink extends Query.StreamService<StudioLink>()('studio/Link', {
  success: Schema.Boolean,
  error: BackendError,
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const client = yield* StudioClient;
      return () =>
        lasting(
          client.Snapshot().pipe(
            Stream.as(true),
            Stream.catchCause((cause) =>
              Stream.concat(Stream.succeed(false), Stream.failCause(cause)),
            ),
          ),
        ).pipe(Stream.changes);
    }),
  );
}

/** The profile, the page the deck is on, its layout and connection, and the open panel. */
export class StudioSnapshot extends Query.StreamService<StudioSnapshot>()('studio/Snapshot', {
  success: Snapshot,
  error: BackendError,
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const client = yield* StudioClient;
      return () => lasting(client.Snapshot());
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
      return ({ operation, input }) => lasting(client.Face({ operation, input }));
    }),
  );
}

/** The faces of a key's named sources, for its texts' `{variables}` in the editor's previews. */
export class StudioVars extends Query.StreamService<StudioVars>()('studio/Vars', {
  args: { vars: Schema.Record(Schema.String, Show) },
  success: VarFaces,
  error: BackendError,
  idleTimeToLive: '10 seconds',
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const client = yield* StudioClient;
      return ({ vars }) =>
        varFaces(vars, (operation, input) => lasting(client.Face({ operation, input })));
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
        // Kept across a restart of the engine: it sends every surface again when back.
        lasting(client.Surfaces()).pipe(
          Stream.scan(
            () => none,
            (all: Surfaces, change): Surfaces => {
              if (change._tag === 'Drawn') return { ...all, [change.surface]: change };
              const { [change.surface]: _, ...rest } = all;
              return rest;
            },
          ),
          // Not the empty start: until the first surface arrives, nothing changes.
          Stream.drop(1),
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
      return () => lasting(client.Catalogue());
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
      return () => lasting(client.Activity());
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
        // An operation that refuses the input says so as a value; a lost engine is waited for.
        lasting(
          client
            .Watch({ id, input })
            .pipe(
              Stream.catchTag('InvocationError', (error) =>
                Stream.succeed({ _tag: 'Unavailable', message: error.message } as const),
              ),
            ),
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
      return () => lasting(client.DeckStyle());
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
          client.Preset({ id, config, ...(dials === undefined ? {} : { dials }) }).pipe(
            Effect.retry({
              schedule: Schedule.spaced('1 second'),
              while: (error) => !(error instanceof InvocationError),
            }),
            Effect.mapError((error) => (error instanceof InvocationError ? error : lost(error))),
          ),
        );
    }),
  );
}
