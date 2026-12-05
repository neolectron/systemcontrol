import { Effect, Option, Schema } from 'effect';
import { KeyValueStore } from 'effect/persistence';
import { Command, Query } from 'effect/ui';

/**
 * How this browser likes the Studio laid out: the deck's size, the side
 * column's width, the library as a list or tiles. Kept in the browser's
 * storage, so a reload keeps them; a missing or broken entry is the defaults.
 */
export const Prefs = Schema.Struct({
  zoom: Schema.optional(Schema.Number),
  pane: Schema.optional(Schema.Number),
  libraryView: Schema.optional(Schema.Literals(['list', 'tiles'])),
});
export type Prefs = typeof Prefs.Type;

const key = 'systemcontrol.studio.prefs';
const codec = Schema.fromJsonString(Prefs);
const decode = Schema.decodeUnknownOption(codec);
const encode = Schema.encodeSync(codec);

/** The saved layout; a missing or broken entry is the defaults. */
export const readPrefs = Effect.gen(function* () {
  const store = yield* KeyValueStore.KeyValueStore;
  const text = yield* store.get(key).pipe(Effect.orElseSucceed(() => undefined));
  return text === undefined ? {} : Option.getOrElse(decode(text), () => ({}));
});

/** Saves some of the layout, keeping the rest; a storage that refuses only forgets it. */
export const writePrefs = (prefs: Prefs) =>
  Effect.gen(function* () {
    const store = yield* KeyValueStore.KeyValueStore;
    const saved = yield* readPrefs;
    yield* store.set(key, encode({ ...saved, ...prefs })).pipe(Effect.ignore);
  });

/** The saved layout. */
export class StudioPrefs extends Query.Service<StudioPrefs>()('studio/Prefs', {
  success: Prefs,
  error: Schema.Never,
  staleTime: 'Infinity',
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const store = yield* KeyValueStore.KeyValueStore;
      return () => readPrefs.pipe(Effect.provideService(KeyValueStore.KeyValueStore, store));
    }),
  );
}

/** Saves some of the layout, keeping the rest. */
export class SavePrefs extends Command.Service<SavePrefs>()('studio/SavePrefs', {
  args: { prefs: Prefs },
  success: Schema.Void,
  mode: 'queue',
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const store = yield* KeyValueStore.KeyValueStore;
      return ({ prefs }) =>
        writePrefs(prefs).pipe(Effect.provideService(KeyValueStore.KeyValueStore, store));
    }),
  );
}
