import { DateTime, Effect, Layer, Schema, Stream, SubscriptionRef } from 'effect';
import * as Action from '../contract/Action.ts';
import * as Plugin from '../contract/Plugin.ts';
import { Registry } from '../registry/Registry.ts';
import * as Source from '../contract/Source.ts';

export class UnitMissing extends Schema.TaggedError<UnitMissing>()('UnitMissing', {
  unit: Schema.String,
}) {}

export const Start = Action.make('units.start', {
  title: 'Start',
  description: 'Starts a unit.',
  input: Schema.Struct({
    unit: Schema.String,
    mode: Schema.optional(Schema.Literals(['fail', 'replace'])),
  }),
  output: Schema.Struct({ startedAt: Schema.DateTimeUtcFromMillis }),
  error: UnitMissing,
  danger: 'confirm',
});
export const Scale = Action.make('units.scale', {
  title: 'Scale',
  description: 'Sets how many instances run.',
  input: Schema.Struct({
    unit: Schema.String,
    count: Schema.Int,
    force: Schema.optional(Schema.Boolean),
    limits: Schema.optional(Schema.Struct({ memory: Schema.Int })),
  }),
  output: Schema.Struct({ unit: Schema.String, count: Schema.Int, force: Schema.Boolean }),
});
export const State = Source.make('units.state', {
  title: 'State',
  description: 'Whether a unit runs.',
  input: Schema.Struct({ unit: Schema.String }),
  value: Schema.Literals(['active', 'inactive']),
});
export const Offline = Source.make('units.offline', {
  title: 'Offline',
  description: 'Never available.',
  value: Schema.Number,
});
export const Reset = Action.make('units.reset', {
  title: 'Reset',
  description: 'Forgets all units.',
});
export const Units = Plugin.make('units', {
  title: 'Units',
  description: 'Fake units.',
  actions: [Start, Scale, Reset],
  sources: [State, Offline],
});

/** The Units plugin on a fresh Registry, with the set of running units to assert on. */
export const units = Effect.gen(function* () {
  const running = yield* SubscriptionRef.make<ReadonlySet<string>>(new Set());
  const layer = Units.toLayer(
    Effect.succeed({
      'units.start': ({ unit }) =>
        unit === 'missing'
          ? Effect.fail(new UnitMissing({ unit }))
          : SubscriptionRef.update(running, (all) => new Set([...all, unit])).pipe(
              Effect.as({ startedAt: DateTime.makeUnsafe(0) }),
            ),
      'units.scale': ({ unit, count, force }) =>
        Effect.succeed({ unit, count, force: force ?? false }),
      'units.reset': () => SubscriptionRef.set(running, new Set()),
      'units.state': ({ unit }) =>
        SubscriptionRef.changes(running).pipe(
          Stream.map((all): 'active' | 'inactive' => (all.has(unit) ? 'active' : 'inactive')),
        ),
      'units.offline': () => Stream.fail(new Error('offline')),
    }),
  ).pipe(Layer.provideMerge(Registry.layer));
  return { layer, running };
});
