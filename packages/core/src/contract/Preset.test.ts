import { assert, it } from '@effect/vitest';
import { ConfigProvider, Effect, Schema } from 'effect';
import * as Preset from './Preset.ts';

const slot = Preset.make('mix.slot', {
  title: 'Mixer slot',
  description: 'A dial for one mixer slot.',
  icon: 'sliders',
  surface: 'dial',
  config: Schema.Struct({ slot: Schema.Int, step: Schema.optional(Schema.Int) }),
  tile: ({ slot: n, step }) => ({
    turn: { action: 'mix.adjust', input: { slot: n, step: step ?? 5 } },
    show: { operation: 'mix.level', input: { slot: n } },
  }),
});

it.effect('a complete config gives the tile; a missing value leaves it unconfigured', () =>
  Effect.gen(function* () {
    const ready = yield* Preset.resolve(slot, { slot: 2 });
    assert.deepStrictEqual(ready, {
      _tag: 'Ready',
      title: 'Mixer slot',
      icon: 'sliders',
      tile: {
        turn: { action: 'mix.adjust', input: { slot: 2, step: 5 } },
        show: { operation: 'mix.level', input: { slot: 2 } },
      },
    });
    const missing = yield* Preset.resolve(slot, {});
    assert.strictEqual(missing._tag, 'Unconfigured');
    assert.include(missing._tag === 'Unconfigured' ? missing.message : '', 'slot');
    // An invalid value is unconfigured too, not a failure.
    assert.strictEqual((yield* Preset.resolve(slot, { slot: 'two' }))._tag, 'Unconfigured');
  }).pipe(Effect.provideService(ConfigProvider.ConfigProvider, ConfigProvider.fromUnknown({}))),
);

it.effect('a value the tile doesn’t set comes from the configuration the app runs with', () =>
  Effect.gen(function* () {
    const resolved = yield* Preset.resolve(slot, { slot: 1 });
    assert.deepStrictEqual(resolved._tag === 'Ready' ? resolved.tile.turn?.input : undefined, {
      slot: 1,
      step: 10,
    });
    // The tile's own value wins.
    const own = yield* Preset.resolve(slot, { slot: 1, step: 2 });
    assert.deepStrictEqual(own._tag === 'Ready' ? own.tile.turn?.input : undefined, {
      slot: 1,
      step: 2,
    });
  }).pipe(
    Effect.provideService(ConfigProvider.ConfigProvider, ConfigProvider.fromUnknown({ step: 10 })),
  ),
);
