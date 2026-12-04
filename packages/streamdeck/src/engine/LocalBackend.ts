import { type InvocationError, type Live, Registry } from '@systemcontrol/core/Registry.ts';
import { Effect, Layer, Stream, SubscriptionRef } from 'effect';
import { BackendError, DeckBackend } from '../deck/DeckBackend.ts';
import { DeckState } from '../deck/DeckState.ts';
import { Deck } from '../device/Deck.ts';
import { Raster } from '../render/Raster.ts';

/** A failed operation shows as unavailable rather than ending the stream. */
const unavailable = <A>(stream: Stream.Stream<Live<A>, InvocationError>) =>
  stream.pipe(
    Stream.catch((error) =>
      Stream.succeed<Live<A>>({ _tag: 'Unavailable', message: error.message }),
    ),
  );

/**
 * The deck backend in the engine's own process: the Registry, the persisted
 * state, the device, and the device's renderer as the ruler for text.
 */
export const layer = Layer.effect(
  DeckBackend,
  Effect.gen(function* () {
    const registry = yield* Registry;
    const deck = yield* Deck;
    const state = yield* DeckState;
    const raster = yield* Raster;
    const persisted = Stream.zipLatest(state.profile.changes, state.navigation.changes).pipe(
      Stream.mapError((error) => new BackendError({ message: error.message })),
    );
    const device = Stream.zipLatest(
      Stream.zipLatest(SubscriptionRef.changes(deck.layout), SubscriptionRef.changes(deck.status)),
      SubscriptionRef.changes(state.panel),
    );
    return {
      knobs: SubscriptionRef.changes(state.knobs),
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
      textWidths: (lines) =>
        raster
          .measure(lines)
          .pipe(Effect.mapError((error) => new BackendError({ message: error.message }))),
      invoke: registry.invoke,
    };
  }),
);
