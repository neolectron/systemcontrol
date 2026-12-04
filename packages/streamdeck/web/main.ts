import { Effect, Layer } from 'effect';
import { Router } from 'effect/ui';
import { BrowserHost, BrowserRouter } from 'effect/ui/html';
import { StudioClient } from '../src/studio/rpc/StudioClient.ts';
import { Studio } from '../src/studio/screens/Studio.ts';
import { StudioRoute } from '../src/studio/screens/routes.ts';

const url = `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/rpc`;

/** Platform only: the Router and the websocket to the engine. Every component provides its own domain Layers. */
export const Main = Layer.suspend(() =>
  BrowserHost.mount(
    Studio,
    Router.props(StudioRoute),
    document.querySelector('#app') as HTMLElement,
  ),
).pipe(Layer.provide([BrowserRouter.layer({ routes: StudioRoute }), StudioClient.layer(url)]));

Layer.launch(Main).pipe(Effect.runFork);
