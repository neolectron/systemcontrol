import {
  type InvocationError,
  type Live,
  Registry,
} from '@systemcontrol/core/registry/Registry.ts';
import { Screen } from '@systemcontrol/core/contract/Strip.ts';
import { Effect, Layer, Schema, Stream, SubscriptionRef } from 'effect';
import { BackendError, DeckBackend } from '../surfaces/DeckBackend.ts';
import { DeckState } from '../profile/DeckState.ts';
import { Deck } from '../device/Deck.ts';
import { resolveProfile } from './Presets.ts';
import { Raster } from './Raster.ts';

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
    const saved = Stream.zipLatest(persisted, device).pipe(
      Stream.map(([[profile, navigation], [[layout, status], panel]]) => ({
        profile,
        navigation,
        layout,
        status,
        panel,
      })),
    );
    return {
      saved,
      // Presets resolve again when the profile changes or plugins come and go.
      snapshot: Stream.zipLatest(saved, registry.catalogue).pipe(
        Stream.mapEffect(([snapshot]) =>
          Effect.map(
            resolveProfile(snapshot.profile, { dials: snapshot.layout.dials }).pipe(
              Effect.provideService(Registry, registry),
            ),
            (profile) => ({ ...snapshot, profile }),
          ),
        ),
      ),
      face: (operation, input) => unavailable(registry.face(operation, input)),
      panel: (operation, input) => unavailable(registry.panel(operation, input)),
      screen: (operation, input) =>
        unavailable(
          registry.watch(operation, input).pipe(
            Stream.mapEffect((live): Effect.Effect<Live<Screen>> =>
              live._tag === 'Ready'
                ? Schema.decodeUnknownEffect(Screen)(live.value).pipe(
                    Effect.map((value) => ({ _tag: 'Ready' as const, value })),
                    Effect.catch((error) =>
                      Effect.succeed({ _tag: 'Unavailable' as const, message: error.message }),
                    ),
                  )
                : Effect.succeed(live),
            ),
          ),
        ),
      textWidths: (lines) =>
        raster
          .measure(lines)
          .pipe(Effect.mapError((error) => new BackendError({ message: error.message }))),
      invoke: registry.invoke,
    };
  }),
);
