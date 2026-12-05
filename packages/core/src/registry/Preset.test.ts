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

it.effect('a preset that offers ready tiles names their source in the catalogue', () =>
  Effect.gen(function* () {
    const Running = Source.make('ready.running', {
      title: 'Running',
      description: 'Ready switches.',
      value: Preset.Offers,
    });
    const Switch = Preset.make('ready.switch', {
      title: 'Switch',
      description: 'A switch.',
      surface: 'key',
      config: Schema.Struct({ name: Schema.String }),
      offers: Running,
      tile: ({ name }) => ({ show: { operation: 'ready.running', input: { name } } }),
    });
    const offers = [{ title: 'nginx', config: { name: 'nginx' } }];
    const registry = Context.get(
      yield* Layer.build(
        Plugin.make('ready', {
          title: 'Ready',
          description: 'Ready.',
          sources: [Running],
          presets: [Switch],
        })
          .toLayer(Effect.succeed({ 'ready.running': () => Stream.succeed(offers) }))
          .pipe(Layer.provideMerge(Registry.layer)),
      ),
      Registry,
    );
    const [info] = yield* registry.plugins;
    assert.strictEqual(info?.presets[0]?.offers, 'ready.running');
    const [listed] = yield* registry
      .watch('ready.running', {})
      .pipe(Stream.take(1), Stream.runCollect);
    assert.deepStrictEqual(listed, { _tag: 'Ready', value: offers });
  }).pipe(Effect.scoped),
);
