import { assert, it } from '@effect/vitest';
import { Effect, Layer } from 'effect';
import { TestClock } from 'effect/testing';
import * as AudioPlugin from '../src/audio/plugin.ts';
import { audio, input } from './audio-fixture.ts';
import { first, ready, registryOf } from './registry-fixture.ts';

it.effect('audio plugin lists streams and drives app and master volume through the Registry', () =>
  Effect.scoped(
    Effect.gen(function* () {
      const fake = audio();
      const registry = yield* registryOf(AudioPlugin.layer.pipe(Layer.provide(fake.layer)));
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
            progress: 50 / 150,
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

it.effect('audio slots keep the mixer order: stable slots, new apps appended, players last', () =>
  Effect.scoped(
    Effect.gen(function* () {
      const fake = audio([
        input(1, 'Spotify', [13107]),
        input(2, 'Firefox', [32768]),
        input(3, 'Discord', [65536]),
      ]);
      const registry = yield* registryOf(AudioPlugin.layer.pipe(Layer.provide(fake.layer)));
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
      assert.deepStrictEqual(yield* keys, ['discord', 'alacritty', 'spotify']);
      yield* registry.invoke('audio.adjust-volume', { target: 'slot:1', delta: 10 });
      const [slot] = yield* first(registry.watch('audio.volume', { target: 'slot:1' }));
      assert.ok(slot?._tag === 'Ready');
      assert.closeTo((slot.value as { volume: number }).volume, 20, 0.01);
      yield* registry.invoke('audio.toggle-mute', { target: 'slot:2' });
      assert.deepStrictEqual(fake.commands.at(-1), ['set-sink-input-mute', '1', '1']);
      const [muted] = yield* first(registry.face('audio.toggle-mute', { target: 'slot:2' }));
      assert.ok(muted?._tag === 'Ready');
      assert.deepStrictEqual(
        [muted.value.title, muted.value.value, muted.value.tone],
        ['Spotify', 'Muted', 'danger'],
      );
      assert.closeTo(muted.value.progress ?? 0, 0.1, 0.001);
      assert.deepStrictEqual(
        yield* first(registry.face('audio.toggle-mute', { target: 'slot:4' })),
        [ready({ title: 'No app', tone: 'neutral' as const })],
      );
      yield* registry.invoke('audio.adjust-volume', { target: 'slot:4', delta: 5 });
      const empty = yield* Effect.flip(
        registry.invoke('audio.set-volume', { target: 'slot:4', volume: 5 }),
      );
      assert.strictEqual((empty.error as { _tag: string })._tag, 'AudioError');
    }),
  ),
);
