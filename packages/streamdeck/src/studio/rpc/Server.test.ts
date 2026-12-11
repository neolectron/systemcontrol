import { NodeHttpServer, NodeServices, NodeSocket } from '@effect/platform-node';
import { assert, it } from '@effect/vitest';
import { Registry } from '@systemcontrol/core/registry/Registry.ts';
import { Store } from '@systemcontrol/core/store/Store.ts';
import { ConfigProvider, Context, Effect, FileSystem, Layer, Stream } from 'effect';
import {
  FetchHttpClient,
  HttpBody,
  HttpClient,
  HttpRouter,
  HttpServer,
  HttpServerResponse,
} from 'effect/http';
import { RpcClient, RpcSerialization } from 'effect/rpc';
import { createServer } from 'node:http';
import * as Mock from '../../device/Mock.ts';
import * as Engine from '../../engine/Engine.ts';
import * as Server from './Server.ts';
import { StudioClient } from './StudioClient.ts';
import { StudioRpcs } from './StudioRpcs.ts';

it.live('the Studio RPC serves the deck snapshot and the catalogue over a websocket', () =>
  Effect.gen(function* () {
    const mock = Mock.make();
    const engine = Engine.layer({ scan: '10 millis' }).pipe(
      Layer.provideMerge(Registry.layer),
      Layer.provide([mock.layer, Store.layerMemory, NodeServices.layer, FetchHttpClient.layer]),
    );
    const http = HttpRouter.serve(Server.routes({ port: 0 })).pipe(
      Layer.provide(FetchHttpClient.layer),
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

it.live('the Studio’s telemetry is relayed to the engine’s collector, or dropped without one', () =>
  Effect.gen(function* () {
    // A collector that keeps what it receives.
    const received: Array<string> = [];
    const collector = yield* Layer.build(
      HttpRouter.serve(
        HttpRouter.add('POST', '/v1/traces', (request) =>
          Effect.map(request.text, (body) => {
            received.push(body);
            return HttpServerResponse.empty({ status: 200 });
          }),
        ),
      ).pipe(
        Layer.provideMerge(NodeHttpServer.layer(createServer, { port: 0, host: '127.0.0.1' })),
      ),
    );
    const collectorAddress = Context.get(collector, HttpServer.HttpServer).address;
    const collectorPort = 'port' in collectorAddress ? collectorAddress.port : 0;
    const studio = (env: Record<string, string>) =>
      Effect.gen(function* () {
        const mock = Mock.make();
        const context = yield* Layer.build(
          HttpRouter.serve(Server.routes({ port: 0 })).pipe(
            Layer.provide(FetchHttpClient.layer),
            Layer.provide(
              Engine.layer({ scan: '10 millis' }).pipe(
                Layer.provideMerge(Registry.layer),
                Layer.provide([
                  mock.layer,
                  Store.layerMemory,
                  NodeServices.layer,
                  FetchHttpClient.layer,
                ]),
              ),
            ),
            Layer.provide(ConfigProvider.layer(ConfigProvider.fromUnknown(env))),
            Layer.provideMerge(NodeHttpServer.layer(createServer, { port: 0, host: '127.0.0.1' })),
          ),
        );
        const address = Context.get(context, HttpServer.HttpServer).address;
        return `http://127.0.0.1:${'port' in address ? address.port : 0}`;
      });
    const post = (url: string) =>
      HttpClient.post(`${url}/otlp/v1/traces`, {
        body: HttpBody.text('{"resourceSpans":[]}', 'application/json'),
      }).pipe(
        Effect.map((response) => response.status),
        Effect.provide(FetchHttpClient.layer),
      );
    assert.strictEqual(yield* post(yield* studio({})), 204);
    assert.deepStrictEqual(received, []);
    const relaying = yield* studio({
      OTEL_EXPORTER_OTLP_TRACES_ENDPOINT: `http://127.0.0.1:${collectorPort}/v1/traces`,
    });
    assert.strictEqual(yield* post(relaying), 200);
    assert.deepStrictEqual(received, ['{"resourceSpans":[]}']);
  }).pipe(Effect.scoped),
);

it.live('the built Studio is never stored by the browser, so a new build shows on reload', () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const web = yield* fs.makeTempDirectoryScoped();
    yield* fs.writeFileString(`${web}/index.html`, '<!doctype html><title>Studio</title>');
    const engine = Engine.layer({ scan: '10 millis' }).pipe(
      Layer.provideMerge(Registry.layer),
      Layer.provide([
        Mock.make().layer,
        Store.layerMemory,
        NodeServices.layer,
        FetchHttpClient.layer,
      ]),
    );
    const context = yield* Layer.build(
      Server.layer({ port: 0, web }).pipe(
        Layer.provide(FetchHttpClient.layer),
        Layer.provide(engine),
        Layer.provideMerge(NodeHttpServer.layer(createServer, { port: 0, host: '127.0.0.1' })),
        Layer.provide(NodeServices.layer),
      ),
    );
    const { address } = Context.get(context, HttpServer.HttpServer);
    const port = 'port' in address ? address.port : 0;
    const response = yield* HttpClient.get(`http://127.0.0.1:${port}/`).pipe(
      Effect.provide(FetchHttpClient.layer),
    );
    assert.strictEqual(response.status, 200);
    assert.strictEqual(response.headers['cache-control'], 'no-store');
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);
