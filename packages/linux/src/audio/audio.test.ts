import { assert, it } from '@effect/vitest';
import { Store } from '@systemcontrol/core/store/Store.ts';
import * as Expand from '@systemcontrol/core/contract/Expand.ts';
import type { About, Face } from '@systemcontrol/core/contract/Face.ts';
import * as Plugin from '@systemcontrol/core/contract/Plugin.ts';
import * as Source from '@systemcontrol/core/contract/Source.ts';
import { Effect, Layer, Option, Result, Schema, Stream } from 'effect';
import { TestClock } from 'effect/testing';
import * as AudioPlugin from './plugin.ts';
import { AudioMeter, type MeterSource } from './meter.ts';
import { DesktopIcons } from '../desktop/icons.ts';

/** The icon theme has only Discord's icon. */
const icons = Layer.succeed(DesktopIcons, {
  resolve: (name: string) =>
    Effect.succeed(
      name === 'discord'
        ? { bytes: new TextEncoder().encode('<svg/>'), contentType: 'image/svg+xml' }
        : undefined,
    ),
});
import { audio, input } from '../testing/audio.ts';
import { first, ready, registryOf } from '../testing/registry.ts';

it.effect('audio plugin lists streams and drives app and master volume through the Registry', () =>
  Effect.scoped(
    Effect.gen(function* () {
      const fake = audio();
      const registry = yield* registryOf(
        AudioPlugin.layer.pipe(
          Layer.provide([fake.layer, icons, Store.layerMemory, AudioMeter.none]),
        ),
      );
      const [streams] = yield* first(registry.watch('audio.streams', {}));
      assert.deepStrictEqual(
        streams?._tag === 'Ready' &&
          (streams.value as ReadonlyArray<{ key: string }>).map(({ key }) => key),
        ['discord', 'spotify'],
      );
      yield* registry.invoke('audio.adjust-volume', { target: 'spotify', delta: 10 });
      const [spotify] = yield* first(registry.watch('audio.volume', { target: 'spotify' }));
      assert.ok(spotify?._tag === 'Ready');
      assert.closeTo((spotify.value as { volume: number }).volume, 30, 0.01);
      yield* registry.invoke('audio.toggle-mute', { target: 'master' });
      assert.deepStrictEqual(fake.commands.at(-1), ['set-sink-mute', 'output', '1']);
      assert.deepStrictEqual(
        yield* first(registry.face('audio.toggle-mute', { target: 'master' })),
        [
          ready({
            icon: 'volume-x',
            title: 'Master',
            value: 'Muted',
            gauge: { value: 0, mark: 100 / 150 },
            tone: 'danger' as const,
          }),
        ],
      );
      yield* registry.invoke('audio.set-volume', { target: 'master', volume: 80 });
      const [output] = yield* first(registry.watch('audio.output', {}));
      assert.ok(output?._tag === 'Ready');
      assert.closeTo((output.value as { volume: number }).volume, 80, 0.01);
      const failed = yield* Effect.flip(
        registry.invoke('audio.set-volume', { target: 'gone', volume: 10 }),
      );
      assert.strictEqual((failed.error as { _tag: string })._tag, 'AudioError');
    }),
  ),
);

/** Another plugin, standing in for media: it expands Spotify, and only Spotify, into a panel. */
const Track = Source.make('player.track', {
  title: 'Track',
  description: 'A track.',
  input: Schema.Struct({ app: Schema.String }),
  value: Schema.String,
});
const Player = Plugin.make('player', {
  title: 'Player',
  description: 'Plays.',
  sources: [Track],
  expands: [
    Expand.make('player.apps', { title: 'Track', description: 'An app’s track.', source: Track }),
  ],
});
const player = Player.toLayer(
  Effect.succeed({
    'player.track': () => Stream.succeed('a track'),
    'player.apps': (about: About) =>
      Effect.succeed(
        about.app?.key === 'spotify' ? Option.some({ app: 'spotify' }) : Option.none(),
      ),
  }),
);

it.effect('audio slots keep the mixer order: stable slots, new apps appended', () =>
  Effect.scoped(
    Effect.gen(function* () {
      const fake = audio([
        input(1, 'Spotify', [13107]),
        input(2, 'Firefox', [32768]),
        input(3, 'Discord', [65536]),
      ]);
      const registry = yield* registryOf(
        Layer.mergeAll(
          AudioPlugin.layer.pipe(
            Layer.provide([fake.layer, icons, Store.layerMemory, AudioMeter.none]),
          ),
          player,
        ),
      );
      const keys = Effect.map(first(registry.watch('audio.streams', {})), ([state]) =>
        state?._tag === 'Ready'
          ? (state.value as ReadonlyArray<{ key: string }>).map(({ key }) => key)
          : [],
      );
      assert.deepStrictEqual(yield* keys, ['discord', 'firefox', 'spotify']);
      fake.set([
        input(1, 'Spotify', [13107]),
        input(3, 'Discord', [65536]),
        input(4, 'Alacritty', [6554]),
      ]);
      yield* TestClock.adjust('500 millis');
      assert.deepStrictEqual(yield* keys, ['discord', 'spotify', 'alacritty']);
      yield* registry.invoke('audio.adjust-volume', { target: 'slot:2', delta: 10 });
      const [slot] = yield* first(registry.watch('audio.volume', { target: 'slot:2' }));
      assert.ok(slot?._tag === 'Ready');
      assert.closeTo((slot.value as { volume: number }).volume, 20, 0.01);
      yield* registry.invoke('audio.toggle-mute', { target: 'slot:1' });
      assert.deepStrictEqual(fake.commands.at(-1), ['set-sink-input-mute', '1', '1']);
      const [muted] = yield* first(registry.face('audio.toggle-mute', { target: 'slot:1' }));
      assert.ok(muted?._tag === 'Ready');
      assert.deepStrictEqual(
        [muted.value.title, muted.value.value, muted.value.tone],
        ['Spotify', 'Muted', 'danger'],
      );
      // Muted reads as an empty ring. The slot says which app it is; the plugin
      // that recognises it (not audio) decides what it opens.
      assert.deepStrictEqual(muted.value.gauge, { value: 0, mark: 0.5 });
      assert.deepStrictEqual(muted.value.about, { app: { key: 'spotify', name: 'Spotify' } });
      assert.deepStrictEqual(muted.value.opens, {
        operation: 'player.track',
        input: { app: 'spotify' },
      });
      const [discord] = yield* first(registry.face('audio.volume', { target: 'slot:0' }));
      assert.ok(discord?._tag === 'Ready');
      assert.strictEqual(discord.value.image, 'data:image/svg+xml;base64,PHN2Zy8+');
      assert.deepStrictEqual(
        yield* first(registry.face('audio.toggle-mute', { target: 'slot:4' })),
        [ready({ title: 'No app', tone: 'neutral' as const, vacant: true })],
      );
      yield* registry.invoke('audio.adjust-volume', { target: 'slot:4', delta: 5 });
      const empty = yield* Effect.flip(
        registry.invoke('audio.set-volume', { target: 'slot:4', volume: 5 }),
      );
      assert.strictEqual((empty.error as { _tag: string })._tag, 'AudioError');
    }),
  ),
);

it.effect('a swipe moves an app in the mixer, the order is saved and an empty slot is vacant', () =>
  Effect.scoped(
    Effect.gen(function* () {
      const fake = audio([
        input(1, 'Spotify', [13107]),
        input(2, 'Firefox', [32768]),
        input(3, 'Discord', [65536]),
      ]);
      // One Store for both runs, as the file on disk across a restart.
      const store = yield* Layer.build(Store.layerMemory);
      const start = registryOf(
        AudioPlugin.layer.pipe(
          Layer.provide([fake.layer, icons, Layer.succeedContext(store), AudioMeter.none]),
        ),
      );
      const order = (registry: Effect.Success<typeof start>) =>
        Effect.map(first(registry.watch('audio.streams', {})), ([state]) =>
          state?._tag === 'Ready'
            ? (state.value as ReadonlyArray<{ key: string }>).map(({ key }) => key)
            : [],
        );
      const registry = yield* start;
      assert.deepStrictEqual(yield* order(registry), ['discord', 'firefox', 'spotify']);
      // Spotify swiped left, past Firefox; it can't go further than the first slot.
      yield* registry.invoke('audio.move-slot', { target: 'slot:2', by: -1 });
      assert.deepStrictEqual(yield* order(registry), ['discord', 'spotify', 'firefox']);
      yield* registry.invoke('audio.move-slot', { target: 'spotify', by: -5 });
      assert.deepStrictEqual(yield* order(registry), ['spotify', 'discord', 'firefox']);
      // The slots follow at once.
      const [slot0] = yield* first(registry.face('audio.volume', { target: 'slot:0' }));
      assert.strictEqual(slot0?._tag === 'Ready' && slot0.value.title, 'Spotify');
      // A restart keeps the order.
      assert.deepStrictEqual(yield* order(yield* start), ['spotify', 'discord', 'firefox']);
      // An empty slot says a panel may cover it; an app's slot doesn't.
      const [empty] = yield* first(registry.face('audio.volume', { target: 'slot:4' }));
      assert.deepStrictEqual(empty?._tag === 'Ready' && empty.value.vacant, true);
      assert.isUndefined(slot0?._tag === 'Ready' ? slot0.value.vacant : 'none');
    }),
  ),
);

it.effect('a slot shows what its app plays as a meter, and a muted one doesn’t', () =>
  Effect.scoped(
    Effect.gen(function* () {
      const fake = audio([input(1, 'Spotify', [13107]), input(2, 'Discord', [65536])]);
      const listened: Array<MeterSource> = [];
      const meter = Layer.succeed(
        AudioMeter,
        AudioMeter.of({
          levels: (source) => {
            listened.push(source);
            return Stream.make({ level: 0.6, peak: 0.8 });
          },
        }),
      );
      const registry = yield* registryOf(
        AudioPlugin.layer.pipe(Layer.provide([fake.layer, icons, Store.layerMemory, meter])),
      );
      /** The first face of `target` that `ok` accepts. */
      const face = (target: string, ok: (face: Face) => boolean) =>
        registry.face('audio.volume', { target }).pipe(
          Stream.filterMap((live) =>
            live._tag === 'Ready' && ok(live.value) ? Result.succeed(live.value) : Result.failVoid,
          ),
          Stream.runHead,
          Effect.map(Option.getOrUndefined),
        );
      const spotify = yield* face('spotify', (each) => each.meter !== undefined);
      assert.deepStrictEqual(spotify?.meter, { level: 0.6, peak: 0.8 });
      assert.deepInclude(listened, { _tag: 'Streams', indexes: [1] });
      // The master listens to the output.
      yield* face('master', (each) => each.meter !== undefined);
      assert.deepInclude(listened, { _tag: 'Output' });
      // Muted, nothing is listened to.
      yield* registry.invoke('audio.set-mute', { target: 'discord', muted: true });
      const muted = yield* face('discord', (each) => each.value === 'Muted');
      assert.isUndefined(muted?.meter);
      assert.notDeepInclude(listened, { _tag: 'Streams', indexes: [2] });
    }),
  ),
);

it('an expanded app takes the last slot and the free ones its panel covers', () => {
  const keys = ['discord', 'spotify', 'firefox'];
  assert.deepStrictEqual(AudioPlugin.arrange(keys, null), keys);
  assert.deepStrictEqual(AudioPlugin.arrange(keys, { key: 'spotify', slots: 5 }), [
    'discord',
    'firefox',
    'spotify',
    'spotify',
    'spotify',
  ]);
  // More apps than slots: the expanded one keeps the last, the others what fits.
  assert.deepStrictEqual(
    AudioPlugin.arrange(['a', 'b', 'c', 'spotify', 'd'], { key: 'spotify', slots: 3 }),
    ['a', 'b', 'spotify'],
  );
  // An expanded app that stopped playing changes nothing.
  assert.deepStrictEqual(AudioPlugin.arrange(keys, { key: 'gone', slots: 5 }), keys);
});

it.effect(
  'the mixer lays out its screen: an expanded player covers the free slots, never an app',
  () =>
    Effect.scoped(
      Effect.gen(function* () {
        const fake = audio([
          input(1, 'Spotify', [13107]),
          input(2, 'Firefox', [32768]),
          input(3, 'Discord', [65536]),
        ]);
        const registry = yield* registryOf(
          Layer.mergeAll(
            AudioPlugin.layer.pipe(
              Layer.provide([fake.layer, icons, Store.layerMemory, AudioMeter.none]),
            ),
            player,
          ),
        );
        type Shown = { readonly input: { readonly target?: string } };
        type Region = {
          readonly span: number;
          readonly show?: Shown;
          readonly panel?: { readonly operation: string };
          readonly touch?: { readonly action: string };
        };
        /** Each region as `<span> <what it shows> <what a tap runs>`. */
        const screen = Effect.map(
          first(registry.watch('audio.mixer-screen', { slots: 5 })),
          ([live]) =>
            live?._tag === 'Ready'
              ? (live.value as ReadonlyArray<Region>).map(
                  (region) =>
                    `${region.span} ${region.panel?.operation ?? region.show?.input.target} ${region.touch?.action ?? '-'}`,
                )
              : [],
        );
        const title = (target: string) =>
          Effect.map(first(registry.face('audio.volume', { target })), ([face]) =>
            face?._tag === 'Ready' ? (face.value.title ?? '') : '',
          );

        // A slot per app, Spotify's tap expands it; the empty ones run nothing.
        assert.deepStrictEqual(yield* screen, [
          '1 slot:0 audio.toggle-mute',
          '1 slot:1 audio.toggle-mute',
          '1 slot:2 audio.expand',
          '1 slot:3 -',
          '1 slot:4 -',
          '1 master audio.toggle-mute',
        ]);
        yield* registry.invoke('audio.expand', { target: 'slot:2', slots: 5 });
        // Spotify goes to the last slot, next to the master, its panel over every free slot.
        assert.deepStrictEqual(yield* screen, [
          '1 slot:0 audio.toggle-mute',
          '1 slot:1 audio.toggle-mute',
          '3 player.track audio.collapse',
          '1 master audio.toggle-mute',
        ]);
        // Every knob under the panel turns Spotify, the last slot's included.
        for (const slot of [2, 3, 4]) assert.strictEqual(yield* title(`slot:${slot}`), 'Spotify');
        yield* registry.invoke('audio.adjust-volume', { target: 'slot:3', delta: 10 });
        const [turned] = yield* first(registry.watch('audio.volume', { target: 'spotify' }));
        assert.closeTo(
          (turned?._tag === 'Ready' ? (turned.value as { volume: number }) : { volume: 0 }).volume,
          30,
          0.01,
        );

        // An app that starts playing takes a slot: the panel shrinks, it never covers it.
        fake.set([
          input(1, 'Spotify', [13107]),
          input(2, 'Firefox', [32768]),
          input(3, 'Discord', [65536]),
          input(4, 'Alacritty', [6554]),
        ]);
        yield* TestClock.adjust('500 millis');
        assert.deepStrictEqual(yield* screen, [
          '1 slot:0 audio.toggle-mute',
          '1 slot:1 audio.toggle-mute',
          '1 slot:2 audio.toggle-mute',
          '2 player.track audio.collapse',
          '1 master audio.toggle-mute',
        ]);
        assert.strictEqual(yield* title('slot:2'), 'Alacritty');

        // Only what another plugin shows in full expands.
        const refused = yield* Effect.flip(
          registry.invoke('audio.expand', { target: 'slot:0', slots: 5 }),
        );
        assert.strictEqual((refused.error as { _tag: string })._tag, 'AudioError');

        // A tap on the panel collapses it: the mixer order is back.
        yield* registry.invoke('audio.collapse', {});
        assert.deepStrictEqual((yield* screen).length, 6);
        assert.strictEqual(yield* title('slot:2'), 'Spotify');

        // Expanded again, it ends when Spotify stops playing.
        yield* registry.invoke('audio.expand', { target: 'slot:2', slots: 5 });
        assert.strictEqual(yield* title('slot:4'), 'Spotify');
        fake.set([input(2, 'Firefox', [32768]), input(3, 'Discord', [65536])]);
        yield* TestClock.adjust('500 millis');
        assert.deepStrictEqual(yield* screen, [
          '1 slot:0 audio.toggle-mute',
          '1 slot:1 audio.toggle-mute',
          '1 slot:2 -',
          '1 slot:3 -',
          '1 slot:4 -',
          '1 master audio.toggle-mute',
        ]);
      }),
    ),
);
