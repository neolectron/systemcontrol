import { assert, it } from '@effect/vitest';
import { Store } from '@systemcontrol/core/store/Store.ts';
import { Effect, FileSystem, Layer, Path } from 'effect';
import * as AudioPlugin from './plugin.ts';
import { AudioMeter } from './meter.ts';
import { DesktopIcons } from '../desktop/icons.ts';
import { MediaPlayers } from '../media/media.ts';
import { MprisRegistry, make as makeRegistry } from '../media/mpris-registry.ts';
import * as MediaPlugin from '../media/plugin.ts';
import { Spotify } from '../media/spotify.ts';
import { audio, input } from '../testing/audio.ts';
import { first, registryOf } from '../testing/registry.ts';
import { spotify } from '../testing/spotify.ts';

const noIcons = Layer.succeed(DesktopIcons, { resolve: () => Effect.succeed(undefined) });

/**
 * The chain a tap on a mixer slot runs: the audio face offers a panel, and
 * the deck asks the Registry for exactly that panel. Both plugins on one
 * Registry, so an input one plugin writes for the other is checked.
 */
it.effect('a Spotify or Spotifast mixer slot opens a now-playing panel that loads', () =>
  Effect.scoped(
    Effect.gen(function* () {
      const fake = yield* spotify;
      const media = MediaPlugin.layer.pipe(
        Layer.provide(
          Layer.mergeAll(
            MediaPlayers.serviceLayer,
            Spotify.serviceLayer('org.mpris.MediaPlayer2.spotify'),
          ).pipe(Layer.provideMerge(Layer.effect(MprisRegistry, makeRegistry))),
        ),
        Layer.provide(Layer.mergeAll(fake.layer, FileSystem.layerNoop({}), Path.layer)),
      );
      for (const player of ['Spotifast', 'Spotify']) {
        const mixer = audio([input(1, 'Discord', [65536]), input(2, player, [19661])]);
        const registry = yield* registryOf(
          Layer.mergeAll(
            AudioPlugin.layer.pipe(
              Layer.provide([mixer.layer, noIcons, Store.layerMemory, AudioMeter.none]),
            ),
            media,
          ),
        );
        const [face] = yield* first(registry.face('audio.volume', { target: 'slot:1' }));
        assert.ok(face?._tag === 'Ready', player);
        const opens = face.value.opens;
        assert.isDefined(opens, `${player} offers a panel`);
        const [panel] = yield* first(registry.panel(opens?.operation ?? '', opens?.input));
        assert.deepStrictEqual(
          panel?._tag === 'Ready' && [panel.value.title, panel.value.subtitle],
          ['Life Will Change', 'Lyn'],
          player,
        );
      }
    }),
  ),
);

it.effect('media refuses a player it can’t name before reaching D-Bus', () =>
  Effect.scoped(
    Effect.gen(function* () {
      const fake = yield* spotify;
      const registry = yield* registryOf(
        MediaPlugin.layer.pipe(
          Layer.provide(
            Layer.mergeAll(
              MediaPlayers.serviceLayer,
              Spotify.serviceLayer('org.mpris.MediaPlayer2.spotify'),
            ).pipe(Layer.provideMerge(Layer.effect(MprisRegistry, makeRegistry))),
          ),
          Layer.provide(Layer.mergeAll(fake.layer, FileSystem.layerNoop({}), Path.layer)),
        ),
      );
      const refused = yield* Effect.flip(
        registry.invoke('media.play-pause', { player: 'spotifast' }),
      );
      assert.strictEqual(refused.reason, 'InvalidInput');
      yield* registry.invoke('media.play-pause', { player: 'org.mpris.MediaPlayer2.spotify' });
    }),
  ),
);
