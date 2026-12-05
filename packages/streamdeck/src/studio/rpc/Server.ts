import * as Http from '@systemcontrol/core/adapters/Http.ts';
import * as Mcp from '@systemcontrol/core/adapters/Mcp.ts';
import { Registry } from '@systemcontrol/core/registry/Registry.ts';
import { Effect, Layer, Stream } from 'effect';
import { HttpMiddleware, HttpRouter, HttpServerResponse, HttpStaticServer } from 'effect/http';
import { OtlpProxy } from 'effect/observability';
import { RpcSerialization, RpcServer } from 'effect/rpc';
import { DeckBackend } from '../../surfaces/DeckBackend.ts';
import { DeckState } from '../../profile/DeckState.ts';
import { Painter } from '../../engine/Painter.ts';
import { SaveFailed, StudioRpcs } from './StudioRpcs.ts';

export const handlers = StudioRpcs.toLayer(
  Effect.gen(function* () {
    const backend = yield* DeckBackend;
    const registry = yield* Registry;
    const state = yield* DeckState;
    const painter = yield* Painter;
    return {
      Snapshot: () => backend.saved.pipe(Stream.orDie),
      Surfaces: () => painter.surfaces,
      DeckStyle: () => painter.css,
      Input: ({ input }) => painter.input(input),
      Face: ({ operation, input }) => backend.face(operation, input).pipe(Stream.orDie),
      Watch: ({ id, input }) => registry.watch(id, input),
      Preset: ({ id, config, dials }) =>
        registry.preset(id, config, dials === undefined ? undefined : { dials }),
      Invoke: ({ action, input }) => registry.invoke(action, input),
      Catalogue: () => registry.catalogue,
      SaveProfile: ({ profile }) =>
        state
          .save(profile)
          .pipe(Effect.mapError((error) => new SaveFailed({ message: error.message }))),
      Activity: () => registry.activity,
    };
  }),
);

/** The Studio's own origin, and Vite's dev server on the next port. */
const origins = (port: number) =>
  [port, port + 1].flatMap((at) => [`http://127.0.0.1:${at}`, `http://localhost:${at}`]);

const otlpSignals = ['traces', 'logs', 'metrics'] as const;

/**
 * `/otlp/v1/<signal>`: the Studio's telemetry, relayed to where the engine's
 * goes (`OTEL_EXPORTER_OTLP_*`). A signal sent nowhere is accepted and dropped,
 * so a browser without a collector behind it sees no errors. These requests
 * aren't traced themselves.
 */
const otlpRelay = Layer.mergeAll(
  OtlpProxy.layerFromConfig({ prefix: '/otlp' }),
  HttpRouter.add('POST', '/otlp/*', Effect.succeed(HttpServerResponse.empty({ status: 204 }))),
  HttpMiddleware.layerTracerDisabledForUrls(otlpSignals.map((signal) => `/otlp/v1/${signal}`)),
);

/** `/rpc` (websocket), `/api/*`, `/mcp` and `/otlp` on one router. */
export const routes = (options: { readonly port: number }) =>
  Layer.mergeAll(
    otlpRelay,
    RpcServer.layer(StudioRpcs).pipe(
      Layer.provide(RpcServer.layerProtocolWebsocket({ path: '/rpc' })),
      Layer.provide(handlers),
    ),
    Http.layer({ allowedOrigins: origins(options.port) }),
    Mcp.layerHttp({ path: '/mcp', allowedOrigins: origins(options.port) }),
  ).pipe(Layer.provide(RpcSerialization.layerJson));

/**
 * The Studio on one port: the engine's routes plus the built web app, which
 * falls back to index.html for its own routes. In development, Vite serves
 * the app with hot reload and proxies these routes here (web/vite.config.ts).
 */
export const layer = (options: { readonly port: number; readonly web: string | undefined }) =>
  HttpRouter.serve(
    options.web === undefined
      ? routes(options)
      : Layer.mergeAll(
          routes(options),
          HttpStaticServer.layer({
            root: options.web,
            spa: true,
            // Nix dates every file 1970, so a browser would keep an old build for
            // years, or revalidate a same-size index.html as unchanged: never store.
            cacheControl: 'no-store',
          }),
        ),
  );
