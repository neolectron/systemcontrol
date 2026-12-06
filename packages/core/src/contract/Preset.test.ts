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

const mixer = Preset.make('mix.strip', {
  title: 'Mixer',
  description: 'Slots, then the master on the last dial.',
  surface: 'strip',
  tile: (_, { dials }) => [
    ...Array.from({ length: dials - 1 }, (__, slot) => ({
      show: { operation: 'mix.level', input: { slot } },
    })),
    { show: { operation: 'mix.master', input: {} } },
  ],
});

it.effect('a strip preset gives one binding set per dial of the deck it lands on', () =>
  Effect.gen(function* () {
    const six = yield* Preset.resolve(mixer, {}, { dials: 6 });
    assert.strictEqual(six._tag === 'Ready' && six.strip?.length, 6);
    assert.deepStrictEqual(six._tag === 'Ready' && six.strip?.[5]?.show?.operation, 'mix.master');
    const four = yield* Preset.resolve(mixer, {}, { dials: 4 });
    assert.deepStrictEqual(
      four._tag === 'Ready' && four.strip?.map((dial) => dial.show?.operation),
      ['mix.level', 'mix.level', 'mix.level', 'mix.master'],
    );
  }).pipe(Effect.provideService(ConfigProvider.ConfigProvider, ConfigProvider.fromUnknown({}))),
);

it.effect('a strip preset may lay the screen out itself, as a live source of its plugin', () =>
  Effect.gen(function* () {
    assert.isUndefined(
      ((yield* Preset.resolve(mixer, {}, { dials: 6 })) as { screen?: unknown }).screen,
    );
    const app = Preset.make('mix.app', {
      title: 'Mixer app',
      description: 'Lays its screen out.',
      surface: 'strip',
      tile: () => [],
      screen: (_, { dials }) => ({ operation: 'mix.screen', input: { slots: dials - 1 } }),
    });
    const six = yield* Preset.resolve(app, {}, { dials: 6 });
    assert.deepStrictEqual(six._tag === 'Ready' && six.screen, {
      operation: 'mix.screen',
      input: { slots: 5 },
    });
  }).pipe(Effect.provideService(ConfigProvider.ConfigProvider, ConfigProvider.fromUnknown({}))),
);
