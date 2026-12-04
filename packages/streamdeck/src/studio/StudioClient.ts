import { InvocationError } from '@systemcontrol/core/Registry.ts';
import { Context, Effect, Layer, Stream } from 'effect';
import { RpcClient, RpcSerialization } from 'effect/rpc';
import type { RpcClientError } from 'effect/rpc/RpcClientError';
import { Socket } from 'effect/socket';
import { BackendError, DeckBackend } from '../deck/DeckBackend.ts';
import { StudioRpcs } from './StudioRpcs.ts';

/** The engine as the browser reaches it: every Studio RPC over one websocket. */
export class StudioClient extends Context.Service<
  StudioClient,
  RpcClient.FromGroup<typeof StudioRpcs, RpcClientError>
>()('@systemcontrol/streamdeck/StudioClient') {
  static readonly layer = (url: string) =>
    Layer.effect(StudioClient, RpcClient.make(StudioRpcs)).pipe(
      Layer.provide(RpcClient.layerProtocolSocket({ retryTransientErrors: true })),
      Layer.provide(Socket.layerWebSocket(url)),
      Layer.provide([RpcSerialization.layerJson, Socket.layerWebSocketConstructorGlobal]),
    );
}

const lost = (error: RpcClientError) => new BackendError({ message: error.message });

/** `DeckBackend` over RPC, so the browser mounts the same deck view as the device. */
export const backend = Layer.effect(
  DeckBackend,
  Effect.gen(function* () {
    const client = yield* StudioClient;
    return {
      snapshot: client.Snapshot().pipe(Stream.mapError(lost)),
      knobs: client.Knobs().pipe(Stream.mapError(lost)),
      face: (operation, input) => client.Face({ operation, input }).pipe(Stream.mapError(lost)),
      textWidths: (lines) => client.TextWidths({ lines }).pipe(Effect.mapError(lost)),
      panel: (operation, input) => client.Panel({ operation, input }).pipe(Stream.mapError(lost)),
      invoke: (action, input) =>
        client
          .Invoke({ action, input })
          .pipe(
            Effect.mapError((error) => (error instanceof InvocationError ? error : lost(error))),
          ),
    };
  }),
);
