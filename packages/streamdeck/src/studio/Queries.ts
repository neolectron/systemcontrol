import { Activity, InvocationError, Live, PluginInfo } from '@systemcontrol/core/Registry.ts';
import { Effect, Schema, Stream } from 'effect';
import type { RpcClientError } from 'effect/rpc/RpcClientError';
import { Query } from 'effect/ui';
import { BackendError } from '../deck/DeckBackend.ts';
import { StudioClient } from './StudioClient.ts';

const lost = (error: RpcClientError) => new BackendError({ message: error.message });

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
