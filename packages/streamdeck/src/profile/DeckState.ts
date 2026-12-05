import { Store, type Document, type StoreError } from '@systemcontrol/core/store/Store.ts';
import { Context, Effect, Layer, Schema, SubscriptionRef } from 'effect';
import { Navigation, Profile, empty, topPages } from './Profile.ts';

export const Move = Schema.Union([
  Schema.TaggedStruct('Open', { page: Schema.String }),
  Schema.TaggedStruct('Back', {}),
  Schema.TaggedStruct('Home', {}),
  /** To the next or previous top page (not a folder), round. */
  Schema.TaggedStruct('Next', {}),
  Schema.TaggedStruct('Previous', {}),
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
    case 'Next':
    case 'Previous': {
      const to_ = to._tag;
      const tops = topPages(profile);
      const at = Math.max(
        0,
        tops.findIndex((page) => page.id === (navigation.stack[0] ?? profile.home)),
      );
      const next = tops[(at + (to_ === 'Next' ? 1 : tops.length - 1)) % Math.max(1, tops.length)];
      return next === undefined || next.id === profile.home ? { stack: [] } : { stack: [next.id] };
    }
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

/**
 * The deck's profile and where it is, persisted in the Store; the open panel,
 * in memory.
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
  }
>()('@systemcontrol/streamdeck/DeckState') {
  static readonly layer = Layer.effect(
    DeckState,
    Effect.gen(function* () {
      const store = yield* Store;
      const profile = store.document('deck/profile', Profile, { default: empty });
      const navigation = store.document('deck/navigation', Navigation, { default: { stack: [] } });
      const panel = yield* SubscriptionRef.make<OpenPanel | null>(null);
      return {
        profile,
        navigation,
        panel,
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
