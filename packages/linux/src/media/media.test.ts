import { assert, it } from '@effect/vitest';
import { Effect, FileSystem, Layer, Option, Path } from 'effect';
import { MediaPlayers } from './media.ts';
import { MprisRegistry, make as makeRegistry } from './mpris-registry.ts';
import * as MediaPlugin from './plugin.ts';
import { Spotify } from './spotify.ts';
import { first, ready, registryOf } from '../testing/registry.ts';
import { spotify } from '../testing/spotify.ts';

it.effect(
  'media plugin controls players and shows now playing with album art through the Registry',
  () =>
    Effect.scoped(
      Effect.gen(function* () {
        const fake = yield* spotify;
        yield* fake.change({ artUrl: 'https://i.scdn.co/image/cover' });
        const services = Layer.mergeAll(
          MediaPlayers.serviceLayer,
          Spotify.serviceLayer('org.mpris.MediaPlayer2.spotify'),
        ).pipe(Layer.provideMerge(Layer.effect(MprisRegistry, makeRegistry)));
        const registry = yield* registryOf(
          MediaPlugin.layer.pipe(
            Layer.provide(services),
            Layer.provide(Layer.mergeAll(fake.layer, FileSystem.layerNoop({}), Path.layer)),
          ),
        );
        assert.deepStrictEqual(yield* first(registry.watch('media.now-playing', {})), [
          ready({
            player: 'spotify',
            status: 'Playing',
            title: 'Life Will Change',
            artists: ['Lyn'],
            positionMicros: 90_000_000,
            durationMicros: 300_000_000,
            shuffle: false,
            loop: 'None',
            artwork: 'https://i.scdn.co/image/cover',
          }),
        ]);
        yield* registry.invoke('media.play-pause', {});
        assert.deepStrictEqual(yield* first(registry.face('media.play-pause', {})), [
          ready({
            icon: 'play',
            title: 'Lyn',
            value: 'Life Will Change',
            tone: 'neutral' as const,
            progress: 0.3,
            art: 'https://i.scdn.co/image/cover',
          }),
        ]);
        assert.deepStrictEqual(yield* first(registry.panel('media.now-playing', {})), [
          ready({
            title: 'Life Will Change',
            subtitle: 'Lyn',
            icon: 'play',
            tone: 'neutral' as const,
            progress: 0.3,
            detail: '1:30 / 5:00',
            art: 'https://i.scdn.co/image/cover',
          }),
        ]);
        yield* registry.invoke('media.toggle-shuffle', { player: 'spotify' });
        assert.deepStrictEqual(
          yield* first(registry.watch('media.shuffle', { player: 'spotify' })),
          [ready(true)],
        );
        assert.deepStrictEqual(yield* first(registry.watch('media.players', {})), [
          ready([
            {
              busName: 'org.mpris.MediaPlayer2.spotify',
              name: 'spotify',
              status: 'Paused',
              title: 'Life Will Change',
              artists: ['Lyn'],
            },
          ]),
        ]);
        const refused = yield* Effect.flip(registry.invoke('media.seek', { seconds: 900 }));
        assert.strictEqual(refused.reason, 'InvalidInput');
      }),
    ),
);

it('media recognises Spotify, Spotifast and any MPRIS player by its process or bus name', () => {
  const players = [
    { busName: 'org.mpris.MediaPlayer2.firefox.instance_1_42', name: 'firefox' },
    { busName: 'org.mpris.MediaPlayer2.vlc', name: 'vlc' },
  ];
  const app = (key: string, name = key) => ({ app: { key, name } });
  assert.deepStrictEqual(
    MediaPlugin.playerFor(app('spotifast', 'Spotifast'), []),
    Option.some('spotify'),
  );
  assert.deepStrictEqual(MediaPlugin.playerFor(app('spotify'), []), Option.some('spotify'));
  assert.deepStrictEqual(
    MediaPlugin.playerFor(app('firefox', 'Firefox'), players),
    Option.some('org.mpris.MediaPlayer2.firefox.instance_1_42'),
  );
  assert.deepStrictEqual(
    MediaPlugin.playerFor(app('VLC media player', 'VLC'), players),
    Option.some('org.mpris.MediaPlayer2.vlc'),
  );
  assert.isTrue(Option.isNone(MediaPlugin.playerFor(app('discord', 'Discord'), players)));
  assert.isTrue(Option.isNone(MediaPlugin.playerFor({}, players)));
});
