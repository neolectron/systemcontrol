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

it.effect('the Mixer expands Spotify over its free slots into a now-playing panel that loads', () =>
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
      const mixer = audio([input(1, 'Discord', [65536]), input(2, 'Spotify', [19661])]);
      const registry = yield* registryOf(
        Layer.mergeAll(
          AudioPlugin.layer.pipe(
            Layer.provide([mixer.layer, noIcons, Store.layerMemory, AudioMeter.none]),
          ),
          media,
        ),
      );
      // What the Mixer preset gives the deck on a six-dial strip.
      const preset = yield* registry.preset('audio.mixer', {}, { dials: 6 });
      assert.ok(preset._tag === 'Ready');
      assert.deepStrictEqual(preset.screen, {
        operation: 'audio.mixer-screen',
        input: { slots: 5 },
      });
      type Region = {
        readonly span: number;
        readonly panel?: { readonly operation: string; readonly input: unknown };
        readonly touch?: { readonly action: string; readonly input: unknown };
      };
      const regions = Effect.map(
        first(registry.watch(preset.screen?.operation ?? '', preset.screen?.input)),
        ([live]) => (live?._tag === 'Ready' ? (live.value as ReadonlyArray<Region>) : []),
      );
      // Spotify's slot taps into an expansion; the tap runs as the deck would run it.
      const tap = (yield* regions)[1]?.touch;
      assert.strictEqual(tap?.action, 'audio.expand');
      yield* registry.invoke(tap?.action ?? '', tap?.input);
      const expanded = yield* regions;
      assert.deepStrictEqual(
        expanded.map(({ span }) => span),
        [1, 4, 1],
      );
      const panel = expanded[1]?.panel;
      assert.strictEqual(panel?.operation, 'media.now-playing');
      const [view] = yield* first(registry.panel(panel?.operation ?? '', panel?.input));
      assert.deepStrictEqual(view?._tag === 'Ready' && [view.value.title, view.value.subtitle], [
        'Life Will Change',
        'Lyn',
      ]);
      // Every knob under the panel turns Spotify and shows its volume.
      for (const slot of [1, 2, 3, 4]) {
        const [knob] = yield* first(registry.face('audio.volume', { target: `slot:${slot}` }));
        assert.strictEqual(knob?._tag === 'Ready' && knob.value.title, 'Spotify', `slot ${slot}`);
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
