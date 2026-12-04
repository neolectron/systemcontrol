import { Store, type Document, type StoreError } from '@systemcontrol/core/Store.ts';
import { Context, Effect, Layer, Schema, SubscriptionRef } from 'effect';
import { Navigation, Profile, empty } from './Profile.ts';

export const Move = Schema.Union([
  Schema.TaggedStruct('Open', { page: Schema.String }),
  Schema.TaggedStruct('Back', {}),
  Schema.TaggedStruct('Home', {}),
]);
export type Move = typeof Move.Type;

/** At most this many pages deep; older entries fall off the bottom. */
const depth = 32;

export const move = (profile: Profile, navigation: Navigation, to: Move): Navigation => {
  switch (to._tag) {
    case 'Home':
      return { stack: [] };
    case 'Back':
      return { stack: navigation.stack.slice(0, -1) };
    case 'Open':
      return to.page === profile.home
        ? { stack: [] }
        : profile.pages.some((page) => page.id === to.page)
          ? { stack: [...navigation.stack, to.page].slice(-depth) }
          : navigation;
  }
};

/**
 * A panel open on the touch screen: an operation's detailed view across
 * segments `from` to `from + span - 1`. Not persisted: a panel is a moment.
 */
export const OpenPanel = Schema.Struct({
  id: Schema.Int,
  operation: Schema.String,
  input: Schema.Json,
  from: Schema.Int,
  span: Schema.Int,
});
export type OpenPanel = typeof OpenPanel.Type;

/** Where a physical knob is: its steps turned since start, and whether it is held down. */
export const Knob = Schema.Struct({ rotation: Schema.Int, pressed: Schema.Boolean });
export type Knob = typeof Knob.Type;
export const resting: Knob = { rotation: 0, pressed: false };

/**
 * The deck's profile and where it is, persisted in the Store; the open panel
 * and the physical knobs, in memory.
 */
export class DeckState extends Context.Service<
  DeckState,
  {
    readonly profile: Document<Profile, Profile>;
    readonly navigation: Document<Navigation, Navigation>;
    readonly navigate: (to: Move) => Effect.Effect<void, StoreError>;
    /** Saves a profile and drops navigation entries for pages it removed. */
    readonly save: (profile: Profile) => Effect.Effect<void, StoreError>;
    readonly panel: SubscriptionRef.SubscriptionRef<OpenPanel | null>;
    /** The physical knobs by dial, so every view turns its knob with the hardware. */
    readonly knobs: SubscriptionRef.SubscriptionRef<ReadonlyArray<Knob>>;
  }
>()('@systemcontrol/streamdeck/DeckState') {
  static readonly layer = Layer.effect(
    DeckState,
    Effect.gen(function* () {
      const store = yield* Store;
      const profile = store.document('deck/profile', Profile, { default: empty });
      const navigation = store.document('deck/navigation', Navigation, { default: { stack: [] } });
      const panel = yield* SubscriptionRef.make<OpenPanel | null>(null);
      const knobs = yield* SubscriptionRef.make<ReadonlyArray<Knob>>([]);
      return {
        profile,
        navigation,
        panel,
        knobs,
        // Changing page closes the panel: it belonged to what was on screen.
        navigate: (to) =>
          Effect.flatMap(profile.get, (current) =>
            navigation.modify((state) => Effect.succeed(move(current, state, to))),
          ).pipe(Effect.andThen(SubscriptionRef.set(panel, null))),
        save: (next) =>
          profile.set(next).pipe(
            Effect.andThen(
              navigation.modify((state) =>
                Effect.succeed({
                  stack: state.stack.filter((id) => next.pages.some((page) => page.id === id)),
                }),
              ),
            ),
            Effect.asVoid,
          ),
      };
    }),
  );
}
