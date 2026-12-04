import { Context, Layer } from 'effect';
import { RpcClient, RpcSerialization } from 'effect/rpc';
import type { RpcClientError } from 'effect/rpc/RpcClientError';
import { Socket } from 'effect/socket';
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
