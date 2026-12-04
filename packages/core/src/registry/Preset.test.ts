import { assert, it } from '@effect/vitest';
import { ConfigProvider, Context, Effect, Layer, Schema, Stream } from 'effect';
import * as Plugin from '../contract/Plugin.ts';
import * as Preset from '../contract/Preset.ts';
import * as Source from '../contract/Source.ts';
import { Registry } from './Registry.ts';

const Unit = Source.make('units.unit', {
  title: 'Unit',
  description: 'A unit.',
  input: Schema.Struct({ name: Schema.String }),
  value: Schema.Boolean,
});
const UnitKey = Preset.make('units.unit-key', {
  title: 'Unit switch',
  description: 'Starts or stops a unit and shows it.',
  icon: 'power',
  surface: 'key',
  config: Schema.Struct({ name: Schema.String }),
  tile: ({ name }) => ({
    tap: { action: 'units.toggle', input: { name } },
    show: { operation: 'units.unit', input: { name } },
  }),
});
const Units = Plugin.make('units', {
  title: 'Units',
  description: 'Services.',
  sources: [Unit],
  presets: [UnitKey],
});

it.effect('the catalogue lists a plugin’s presets, and the Registry resolves one per tile', () =>
  Effect.gen(function* () {
    const context = yield* Layer.build(
      Units.toLayer(Effect.succeed({ 'units.unit': () => Stream.succeed(true) })).pipe(
        Layer.provideMerge(Registry.layer),
      ),
    );
    const registry = Context.get(context, Registry);
    const [info] = yield* registry.plugins;
    assert.deepInclude(info?.presets[0], {
      id: 'units.unit-key',
      plugin: 'units',
      title: 'Unit switch',
      surface: 'key',
    });
    // The config travels as a JSON Schema document, for the Studio's form.
    assert.deepInclude(JSON.stringify(info?.presets[0]?.config), '"name"');
    const ready = yield* registry.preset('units.unit-key', { name: 'nginx' });
    assert.deepStrictEqual(ready._tag === 'Ready' && ready.tile.tap, {
      action: 'units.toggle',
      input: { name: 'nginx' },
    });
    assert.strictEqual((yield* registry.preset('units.unit-key', {}))._tag, 'Unconfigured');
    const unknown = yield* Effect.flip(registry.preset('units.nothing', {}));
    assert.strictEqual(unknown.reason, 'NotFound');
  }).pipe(
    Effect.scoped,
    Effect.provideService(ConfigProvider.ConfigProvider, ConfigProvider.fromUnknown({})),
  ),
);

it('a preset id must start with its plugin’s', () => {
  assert.throws(
    () =>
      Plugin.make('units', {
        title: 'Units',
        description: 'Services.',
        presets: [
          Preset.make('other.key', {
            title: 'x',
            description: 'x',
            surface: 'key',
            tile: () => ({}),
          }),
        ],
      }),
    /must start with "units\."/,
  );
});
