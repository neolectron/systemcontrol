import { Face, Panel } from '@systemcontrol/core/Face.ts';
import { InvocationError, Live, Registry } from '@systemcontrol/core/Registry.ts';
import { Context, Effect, Layer, Schema, Stream, SubscriptionRef } from 'effect';
import { Deck, Status } from '../device/Deck.ts';
import { Layout } from '../device/Device.ts';
import { DeckState, OpenPanel } from './DeckState.ts';
import { Navigation, Profile } from './Profile.ts';

/** Everything the deck view needs to draw a page. */
export const Snapshot = Schema.Struct({
  profile: Profile,
  navigation: Navigation,
  layout: Layout,
  status: Status,
  panel: Schema.NullOr(OpenPanel),
});
export type Snapshot = typeof Snapshot.Type;

export const LiveFace = Live(Face);
export const LivePanel = Live(Panel);

/** A broken link to the engine, as the browser sees a dropped websocket. */
export class BackendError extends Schema.TaggedError<BackendError>()('BackendError', {
  message: Schema.String,
}) {}

/** A failed operation shows as unavailable rather than ending the stream. */
const unavailable = <A>(stream: Stream.Stream<Live<A>, InvocationError>) =>
  stream.pipe(
    Stream.catch((error) =>
      Stream.succeed<Live<A>>({ _tag: 'Unavailable', message: error.message }),
    ),
  );

/**
 * What the deck components need from the engine. The server provides it
 * from the Registry and the Store; the browser provides it over RPC. The
 * components cannot tell the difference, which is what keeps the device and
 * the web preview in step.
 */
export class DeckBackend extends Context.Service<
  DeckBackend,
  {
    readonly snapshot: Stream.Stream<Snapshot, BackendError>;
    readonly face: (
      operation: string,
      input: Schema.Json,
    ) => Stream.Stream<Live<Face>, BackendError>;
    readonly panel: (
      operation: string,
      input: Schema.Json,
    ) => Stream.Stream<Live<Panel>, BackendError>;
    readonly invoke: (
      action: string,
      input: Schema.Json,
    ) => Effect.Effect<Schema.Json, InvocationError | BackendError>;
  }
>()('@systemcontrol/streamdeck/DeckBackend') {
  static readonly layerLocal = Layer.effect(
    DeckBackend,
    Effect.gen(function* () {
      const registry = yield* Registry;
      const deck = yield* Deck;
      const state = yield* DeckState;
      const persisted = Stream.zipLatest(state.profile.changes, state.navigation.changes).pipe(
        Stream.mapError((error) => new BackendError({ message: error.message })),
      );
      const device = Stream.zipLatest(
        Stream.zipLatest(
          SubscriptionRef.changes(deck.layout),
          SubscriptionRef.changes(deck.status),
        ),
        SubscriptionRef.changes(state.panel),
      );
      return {
        snapshot: Stream.zipLatest(persisted, device).pipe(
          Stream.map(([[profile, navigation], [[layout, status], panel]]) => ({
            profile,
            navigation,
            layout,
            status,
            panel,
          })),
        ),
        face: (operation, input) => unavailable(registry.face(operation, input)),
        panel: (operation, input) => unavailable(registry.panel(operation, input)),
        invoke: registry.invoke,
      };
    }),
  );
}
