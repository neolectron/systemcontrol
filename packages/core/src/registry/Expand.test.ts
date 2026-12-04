import { assert, it } from '@effect/vitest';
import { Context, Effect, Layer, Option, Schema, Stream } from 'effect';
import * as Expand from '../contract/Expand.ts';
import * as Plugin from '../contract/Plugin.ts';
import * as Source from '../contract/Source.ts';
import { Registry } from './Registry.ts';

// The mixer: a volume face about an app; it knows nothing of players.
const Volume = Source.make('mixer.volume', {
  title: 'Volume',
  description: 'An app’s volume.',
  input: Schema.Struct({ app: Schema.String }),
  value: Schema.Int,
  present: (volume, { app }) => ({
    title: app,
    value: `${volume} %`,
    about: { app: { key: app, name: app } },
  }),
});
const Mixer = Plugin.make('mixer', { title: 'Mixer', description: 'Volumes.', sources: [Volume] });

// The player: recognises the apps it plays and expands them into its panel.
const Playing = Source.make('player.playing', {
  title: 'Playing',
  description: 'What a player plays.',
  input: Schema.Struct({ player: Schema.String }),
  value: Schema.String,
});
const ForApps = Expand.make('player.for-apps', {
  title: 'Now playing',
  description: 'The track an app plays.',
  source: Playing,
});
const Player = Plugin.make('player', {
  title: 'Player',
  description: 'Tracks.',
  sources: [Playing],
  expands: [ForApps],
});

it.effect('a face about an app opens the panel of the plugin that recognises it', () =>
  Effect.gen(function* () {
    const registry = Context.get(
      yield* Layer.build(
        Layer.mergeAll(
          Mixer.toLayer(Effect.succeed({ 'mixer.volume': () => Stream.succeed(40) })),
          Player.toLayer(
            Effect.succeed({
              'player.playing': () => Stream.succeed('a track'),
              'player.for-apps': (about) =>
                Effect.succeed(
                  about.app?.key === 'tunes'
                    ? Option.some({ player: 'tunes-player' })
                    : Option.none(),
                ),
            }),
          ),
        ).pipe(Layer.provideMerge(Registry.layer)),
      ),
      Registry,
    );
    const face = (app: string) =>
      registry
        .face('mixer.volume', { app })
        .pipe(Stream.runHead, Effect.map(Option.getOrUndefined));
    const tunes = yield* face('tunes');
    assert.deepStrictEqual(tunes?._tag === 'Ready' && tunes.value.opens, {
      operation: 'player.playing',
      input: { player: 'tunes-player' },
    });
    // An app nobody recognises opens nothing.
    const other = yield* face('editor');
    assert.isUndefined(other?._tag === 'Ready' ? other.value.opens : 'unavailable');
    assert.isTrue(
      Option.isNone(yield* registry.expand({ app: { key: 'editor', name: 'Editor' } })),
    );
  }).pipe(Effect.scoped),
);
