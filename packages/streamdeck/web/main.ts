import { Effect, Layer } from 'effect';
import { FetchHttpClient } from 'effect/http';
import { Otlp, OtlpSerialization } from 'effect/observability';
import { Router } from 'effect/ui';
import { BrowserHost, BrowserRouter } from 'effect/ui/html';
import { StudioClient } from '../src/studio/rpc/StudioClient.ts';
import { Studio } from '../src/studio/screens/Studio.ts';
import { StudioRoute } from '../src/studio/screens/routes.ts';

const url = `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/rpc`;

/** Platform only: the Router and the websocket to the engine. Every component provides its own domain Layers. */
/**
 * The Studio's traces (its calls to the engine, continued there), logs and
 * metrics, relayed by the engine to wherever its own telemetry goes.
 */
const Telemetry = Otlp.layer({
  baseUrl: `${location.origin}/otlp`,
  resource: { serviceName: 'systemcontrol-studio', serviceVersion: '0.2.0' },
  loggerMergeWithExisting: true,
}).pipe(Layer.provide([FetchHttpClient.layer, OtlpSerialization.layerJson]));

export const Main = Layer.suspend(() =>
  BrowserHost.mount(
    Studio,
    Router.props(StudioRoute),
    document.querySelector('#app') as HTMLElement,
  ),
).pipe(
  Layer.provide([BrowserRouter.layer({ routes: StudioRoute }), StudioClient.layer(url)]),
  Layer.provide(Telemetry),
);

Layer.launch(Main).pipe(Effect.runFork);
