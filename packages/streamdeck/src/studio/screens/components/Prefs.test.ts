import { assert, it } from '@effect/vitest';
import { Effect } from 'effect';
import { KeyValueStore } from 'effect/persistence';
import { readPrefs, writePrefs } from './Prefs.ts';

it.effect(
  'the layout is kept in the browser: each save keeps the rest; a broken entry is the defaults',
  () =>
    Effect.gen(function* () {
      assert.deepStrictEqual(yield* readPrefs, {});
      yield* writePrefs({ zoom: 0.7 });
      yield* writePrefs({ pane: 420 });
      yield* writePrefs({ libraryView: 'list' });
      assert.deepStrictEqual(yield* readPrefs, { zoom: 0.7, pane: 420, libraryView: 'list' });
      const store = yield* KeyValueStore.KeyValueStore;
      yield* store.set('systemcontrol.studio.prefs', '{broken');
      assert.deepStrictEqual(yield* readPrefs, {});
    }).pipe(Effect.provide(KeyValueStore.layerMemory)),
);
