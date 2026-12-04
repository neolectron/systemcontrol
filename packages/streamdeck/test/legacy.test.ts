import { NodeServices } from '@effect/platform-node';
import { assert, describe, it } from '@effect/vitest';
import { Store } from '@systemcontrol/core/Store.ts';
import { Effect, FileSystem, Layer, Option, Schema } from 'effect';
import * as Legacy from '../src/deck/Legacy.ts';
import { Profile } from '../src/deck/Profile.ts';

const entry = (
  id: string,
  label: string,
  action: string,
  parameters: Record<string, unknown> = {},
) => ({
  id,
  binding: { label, action, parameters },
});
/** The shape of the profile Studio wrote before systemcontrol (abridged). */
const old = {
  version: 2,
  zones: [
    {
      id: 'deck',
      name: 'Main',
      keys: Array.from({ length: 27 }, (_, index) => index + 9),
      items: [
        null,
        null,
        entry('a', 'Light / dark', 'plugin', {
          plugin: 'appearance',
          command: 'toggle',
          input: {},
        }),
        entry('b', 'Spotify', 'plugin', { plugin: 'spotify', command: 'launch', input: {} }),
        entry('c', 'Talk to dot', 'plugin', { plugin: 'openai-apps', command: 'talk', input: {} }),
        entry('d', 'Play / pause', 'plugin', {
          plugin: 'spotify',
          command: 'play-pause',
          input: {},
        }),
        entry('e', 'Mystery', 'plugin', { plugin: 'gone', command: 'nope', input: {} }),
      ],
      pinned: {
        '9': entry('p', 'Page −', 'page-previous', { target: 'top' }),
        '10': entry('n', 'Page +', 'page-next', { target: 'top' }),
      },
    },
    {
      id: 'top',
      name: 'Shortcuts',
      keys: [0, 1, 2, 3, 4, 5, 6, 7, 8],
      items: [
        entry('t', 'Terminal', 'launch-app', { application: 'com.mitchellh.ghostty.desktop' }),
        null,
        entry('f', 'Tools', 'open-folder', { folder: 'tools' }),
        null,
        null,
        null,
        null,
        null,
        entry('k', 'Counter', 'counter', { start: 0 }),
        entry('k2', 'Page 2', 'counter', { start: 2 }),
      ],
      pinned: {},
    },
  ],
  folders: [
    {
      id: 'tools',
      name: 'Tools',
      items: [
        entry('h', 'Hello', 'run-command', {
          executable: 'printf',
          arguments: ['%s\n', 'hi'],
          directory: '',
        }),
      ],
    },
  ],
};

describe('Legacy profile import', () => {
  it('brings the old French defaults in English and keeps the user’s own words', () => {
    assert.strictEqual(Legacy.english('Média lecture / pause'), 'Play / pause');
    assert.strictEqual(Legacy.english('Raccourcis 2'), 'Shortcuts 2');
    assert.strictEqual(Legacy.english('My key'), 'My key');
  });

  it('keeps every key it can translate, in place, and drops the rest', () => {
    const profile = Legacy.convert(Schema.decodeUnknownSync(Schema.Any)(old));
    assert.doesNotThrow(() => Schema.decodeUnknownSync(Profile)(profile));
    const home = profile.pages.find((page) => page.id === 'home');
    assert.deepStrictEqual(home?.keys['11'], {
      label: 'Light / dark',
      tap: { action: 'appearance.toggle-theme', input: {} },
    });
    assert.deepStrictEqual(home?.keys['12']?.tap, {
      action: 'desktop.open-app',
      input: {
        applications: ['spotifast.desktop', 'spotify.desktop'],
        windows: ['spotifast', 'spotify'],
      },
    });
    assert.deepStrictEqual(home?.keys['13'], {
      label: 'Talk to dot',
      hold: { action: 'openai.dot-talk-start', input: {} },
      release: { action: 'openai.dot-talk-stop', input: {} },
    });
    assert.deepStrictEqual(home?.keys['14']?.tap, {
      action: 'media.play-pause',
      input: { player: 'spotify' },
    });
    assert.isUndefined(home?.keys['15']);
    assert.deepStrictEqual(home?.keys['0']?.tap, {
      action: 'desktop.open-app',
      input: { applications: ['com.mitchellh.ghostty.desktop'], windows: [] },
    });
    assert.deepStrictEqual(home?.keys['8']?.show, {
      operation: 'counter.value',
      input: { id: 'k', start: 0 },
    });
    // The zone's second page is its own page, reached by its "next page" key.
    assert.deepStrictEqual(home?.keys['10']?.tap, {
      action: 'deck.open-page',
      input: { page: 'top-2' },
    });
    assert.deepStrictEqual(home?.keys['9']?.tap, { action: 'deck.back', input: {} });
    const second = profile.pages.find((page) => page.id === 'top-2');
    assert.strictEqual(second?.keys['0']?.label, 'Page 2');
    assert.strictEqual(second?.keys['9']?.label, 'Back');
    const tools = profile.pages.find((page) => page.id === 'tools');
    assert.strictEqual(tools?.keys['0']?.label, 'Back');
    assert.deepStrictEqual(tools?.keys['1']?.tap, {
      action: 'script.run',
      input: { command: 'printf', args: ['%s\n', 'hi'] },
    });
    assert.deepStrictEqual(home?.dials['5']?.turn, {
      action: 'audio.adjust-volume',
      input: { target: 'master' },
    });
  });

  it.effect('imports the profile, counters and Discord authorization once', () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const directory = yield* fs.makeTempDirectoryScoped();
      yield* fs.writeFileString(`${directory}/profile.json`, JSON.stringify(old));
      yield* fs.writeFileString(
        `${directory}/profile.json.counters.json`,
        JSON.stringify({ k: { start: 0, count: 560 } }),
      );
      yield* fs.writeFileString(
        `${directory}/profile.json.discord-connection.json`,
        '{"token":"x"}',
      );
      const store = yield* Layer.build(Store.layerMemory);
      const run = Layer.build(Legacy.layer(directory, `${directory}/discord.json`)).pipe(
        Effect.provide(Layer.mergeAll(Layer.succeedContext(store), NodeServices.layer)),
      );
      yield* run;
      const documents = yield* Effect.provide(
        Effect.gen(function* () {
          const saved = yield* Store;
          return {
            profile: yield* saved.document('deck/profile', Profile).get,
            counters: yield* saved.document('plugins/counter/state.v1', Schema.Unknown).get,
          };
        }),
        store,
      );
      assert.isTrue(Option.isSome(documents.profile));
      assert.deepStrictEqual(documents.counters, Option.some({ k: { start: 0, count: 560 } }));
      assert.strictEqual(yield* fs.readFileString(`${directory}/discord.json`), '{"token":"x"}');

      // A second start leaves an edited profile alone.
      yield* Effect.provide(
        Effect.gen(function* () {
          yield* (yield* Store).document('deck/profile', Profile).set({ home: 'home', pages: [] });
        }),
        store,
      );
      yield* run;
      const after = yield* Effect.provide(
        Effect.gen(function* () {
          return yield* (yield* Store).document('deck/profile', Profile).get;
        }),
        store,
      );
      assert.deepStrictEqual(after, Option.some({ home: 'home', pages: [] }));
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );
});
