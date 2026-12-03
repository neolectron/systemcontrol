import { NodeHttpServer, NodeServices, NodeSocket } from '@effect/platform-node';
import { assert, it } from '@effect/vitest';
import { Registry } from '@systemcontrol/core/Registry.ts';
import { Store } from '@systemcontrol/core/Store.ts';
import { Effect, Layer, Stream } from 'effect';
import { HttpRouter, HttpServer } from 'effect/http';
import { RpcClient, RpcSerialization } from 'effect/rpc';
import { createServer } from 'node:http';
import * as Mock from '../src/device/Mock.ts';
import * as Engine from '../src/engine/Engine.ts';
import * as Server from '../src/studio/Server.ts';
import { StudioClient } from '../src/studio/StudioClient.ts';
import { StudioRpcs } from '../src/studio/StudioRpcs.ts';

it.live('the Studio RPC serves the deck snapshot and the catalogue over a websocket', () =>
  Effect.gen(function* () {
    const mock = Mock.make();
    const engine = Engine.layer({ scan: '10 millis' }).pipe(
      Layer.provideMerge(Registry.layer),
      Layer.provide([mock.layer, Store.layerMemory, NodeServices.layer]),
    );
    const http = HttpRouter.serve(Server.routes({ port: 0 })).pipe(
      Layer.provide(engine),
      Layer.provideMerge(NodeHttpServer.layer(createServer, { port: 0, host: '127.0.0.1' })),
    );
    const context = yield* Layer.build(http);
    const { address } = yield* Effect.provide(
      Effect.gen(function* () {
        return yield* HttpServer.HttpServer;
      }),
      context,
    );
    const port = 'port' in address ? address.port : 0;
    const client = yield* Effect.provide(
      Effect.gen(function* () {
        return yield* StudioClient;
      }),
      yield* Layer.build(
        Layer.effect(StudioClient, RpcClient.make(StudioRpcs)).pipe(
          Layer.provide(RpcClient.layerProtocolSocket()),
          Layer.provide([
            NodeSocket.layerWebSocket(`ws://127.0.0.1:${port}/rpc`),
            RpcSerialization.layerJson,
          ]),
        ),
      ),
    );
    assert.strictEqual(yield* client.Invoke({ action: 'deck.home', input: {} }), null);
    const snapshot = yield* client.Snapshot().pipe(Stream.runHead, Effect.timeout('5 seconds'));
    assert.strictEqual(snapshot._tag === 'Some' && snapshot.value.profile.home, 'home');
    const catalogue = yield* client.Catalogue().pipe(Stream.runHead, Effect.timeout('5 seconds'));
    assert.include(
      catalogue._tag === 'Some' ? catalogue.value.map((plugin) => plugin.id) : [],
      'deck',
    );
  }).pipe(Effect.scoped),
);
