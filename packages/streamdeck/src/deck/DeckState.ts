import { Store, type Document, type StoreError } from '@systemcontrol/core/Store.ts';
import { Context, Effect, Layer, Schema } from 'effect';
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

/** The deck's profile and where it is, persisted in the Store. */
export class DeckState extends Context.Service<
  DeckState,
  {
    readonly profile: Document<Profile, Profile>;
    readonly navigation: Document<Navigation, Navigation>;
    readonly navigate: (to: Move) => Effect.Effect<void, StoreError>;
    /** Saves a profile and drops navigation entries for pages it removed. */
    readonly save: (profile: Profile) => Effect.Effect<void, StoreError>;
  }
>()('@systemcontrol/streamdeck/DeckState') {
  static readonly layer = Layer.effect(
    DeckState,
    Effect.gen(function* () {
      const store = yield* Store;
      const profile = store.document('deck/profile', Profile, { default: empty });
      const navigation = store.document('deck/navigation', Navigation, { default: { stack: [] } });
      return {
        profile,
        navigation,
        navigate: (to) =>
          Effect.flatMap(profile.get, (current) =>
            navigation.modify((state) => Effect.succeed(move(current, state, to))),
          ).pipe(Effect.asVoid),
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
