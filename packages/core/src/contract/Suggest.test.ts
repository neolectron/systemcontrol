import { assert, it } from '@effect/vitest';
import { Context, Effect, Layer, Schema, Stream } from 'effect';
import * as Action from './Action.ts';
import * as Plugin from './Plugin.ts';
import * as Source from './Source.ts';
import * as Suggest from './Suggest.ts';
import { Registry } from '../registry/Registry.ts';

const Units = Source.make('units.list', {
  title: 'Units',
  description: 'Units to pick from.',
  value: Suggest.Suggestions,
});
const Start = Action.make('units.start', {
  title: 'Start',
  description: 'Starts a unit.',
  input: Schema.Struct({
    scope: Schema.Literals(['system', 'user']),
    unit: Schema.String.annotate(Suggest.from(Units)),
  }),
});

it.effect('a suggested field says where its suggestions come from in the catalogue', () =>
  Effect.gen(function* () {
    const registry = Context.get(
      yield* Layer.build(
        Plugin.make('units', {
          title: 'Units',
          description: 'Units.',
          actions: [Start],
          sources: [Units],
        })
          .toLayer(
            Effect.succeed({
              'units.start': () => Effect.void,
              'units.list': () => Stream.succeed([]),
            }),
          )
          .pipe(Layer.provideMerge(Registry.layer)),
      ),
      Registry,
    );
    const [plugin] = yield* registry.plugins;
    const { schema: input } = plugin?.operations.find((each) => each.id === 'units.start')
      ?.input as {
      readonly schema: { readonly properties: Record<string, Record<string, unknown>> };
    };
    assert.deepStrictEqual(input.properties['unit']?.[Suggest.keyword], {
      source: 'units.list',
      input: {},
    });
    assert.isUndefined(input.properties['scope']?.[Suggest.keyword]);
  }).pipe(Effect.scoped),
);
