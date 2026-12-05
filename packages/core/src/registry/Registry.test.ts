import { TestClock } from 'effect/testing';
import { assert, describe, it } from '@effect/vitest';
import {
  Context,
  DateTime,
  Option,
  Effect,
  Exit,
  Fiber,
  Layer,
  Ref,
  Schema,
  Scope,
  Stream,
  SubscriptionRef,
} from 'effect';
import * as Action from '../contract/Action.ts';
import * as Plugin from '../contract/Plugin.ts';
import { InvocationError, Registry, backoff } from './Registry.ts';
import * as Source from '../contract/Source.ts';

class UnitMissing extends Schema.TaggedError<UnitMissing>()('UnitMissing', {
  unit: Schema.String,
}) {}

const Start = Action.make('units.start', {
  title: 'Start',
  description: 'Starts a unit.',
  input: Schema.Struct({ unit: Schema.String }),
  output: Schema.Struct({ startedAt: Schema.DateTimeUtcFromMillis }),
  error: UnitMissing,
  danger: 'confirm',
});
const State = Source.make('units.state', {
  title: 'State',
  description: 'Whether a unit runs.',
  input: Schema.Struct({ unit: Schema.String }),
  value: Schema.Literals(['active', 'inactive']),
  present: (state, { unit }) => ({
    title: unit,
    value: state,
    tone: state === 'active' ? 'positive' : 'neutral',
  }),
});
const Toggle = Action.make('units.toggle', {
  title: 'Toggle',
  description: 'Starts or stops a unit.',
  input: Schema.Struct({ unit: Schema.String }),
  feedback: ({ unit }) => Source.ref(State, { unit }),
});
const Reset = Action.make('units.reset', {
  title: 'Reset',
  description: 'Forgets all units.',
  icon: 'trash',
});
const Units = Plugin.make('units', {
  title: 'Units',
  description: 'Fake units.',
  actions: [Start, Toggle, Reset],
  sources: [State],
});

const fake = Effect.gen(function* () {
  const running = yield* SubscriptionRef.make<ReadonlySet<string>>(new Set());
  const watches = yield* Ref.make(0);
  const layer = Units.toLayer(
    Effect.succeed({
      'units.start': ({ unit }) =>
        unit === 'missing'
          ? Effect.fail(new UnitMissing({ unit }))
          : SubscriptionRef.update(running, (units) => new Set([...units, unit])).pipe(
              Effect.as({ startedAt: DateTime.makeUnsafe(0) }),
            ),
      'units.toggle': ({ unit }) =>
        SubscriptionRef.update(running, (units) =>
          units.has(unit)
            ? new Set([...units].filter((u) => u !== unit))
            : new Set([...units, unit]),
        ),
      'units.reset': () => SubscriptionRef.set(running, new Set()),
      'units.state': ({ unit }) =>
        Stream.unwrap(
          Ref.update(watches, (n) => n + 1).pipe(
            Effect.as(
              SubscriptionRef.changes(running).pipe(
                Stream.map((units): 'active' | 'inactive' =>
                  units.has(unit) ? 'active' : 'inactive',
                ),
              ),
            ),
          ),
        ),
    }),
  );
  return { layer, watches };
});

describe('Registry', () => {
  it.effect('lists plugins with JSON Schemas and runs actions from JSON', () =>
    Effect.gen(function* () {
      const { layer } = yield* fake;
      yield* Effect.gen(function* () {
        const registry = yield* Registry;
        const [plugin] = yield* registry.plugins;
        assert.strictEqual(plugin?.id, 'units');
        assert.deepStrictEqual(
          plugin?.operations.map((operation) => [operation.id, operation.kind, operation.danger]),
          [
            ['units.start', 'action', 'confirm'],
            ['units.toggle', 'action', 'none'],
            ['units.reset', 'action', 'none'],
            ['units.state', 'source', 'none'],
          ],
        );
        assert.deepStrictEqual(yield* registry.invoke('units.start', { unit: 'jellyfin' }), {
          startedAt: 0,
        });
        assert.strictEqual(yield* registry.invoke('units.reset', {}), null);
      }).pipe(Effect.provide(layer.pipe(Layer.provideMerge(Registry.layer))));
    }),
  );

  it.effect('reports invalid input, typed failures and unknown operations as data', () =>
    Effect.gen(function* () {
      const { layer } = yield* fake;
      yield* Effect.gen(function* () {
        const registry = yield* Registry;
        const invalid = yield* Effect.flip(registry.invoke('units.start', { unit: 1 }));
        assert.strictEqual(invalid.reason, 'InvalidInput');
        const extra = yield* Effect.flip(registry.invoke('units.start', { unit: 'a', extra: 1 }));
        assert.strictEqual(extra.reason, 'InvalidInput');
        const failed = yield* Effect.flip(registry.invoke('units.start', { unit: 'missing' }));
        assert.deepStrictEqual(failed.error, { _tag: 'UnitMissing', unit: 'missing' });
        const unknown = yield* Effect.flip(registry.invoke('units.stop', {}));
        assert.instanceOf(unknown, InvocationError);
        assert.strictEqual(unknown.reason, 'NotFound');
        const typed = yield* Effect.flip(registry.run(Start, { unit: 'missing' }));
        assert.instanceOf(typed, UnitMissing);
      }).pipe(Effect.provide(layer.pipe(Layer.provideMerge(Registry.layer))));
    }),
  );

  it.live('shares one upstream subscription per source input across watchers', () =>
    Effect.gen(function* () {
      const { layer, watches } = yield* fake;
      yield* Effect.gen(function* () {
        const registry = yield* Registry;
        const first = yield* registry
          .watch('units.state', { unit: 'jellyfin' })
          .pipe(Stream.take(2), Stream.runCollect, Effect.forkChild);
        const second = yield* registry
          .observe(State, { unit: 'jellyfin' })
          .pipe(Stream.take(2), Stream.runCollect, Effect.forkChild);
        yield* Effect.sleep('20 millis');
        yield* registry.run(Start, { unit: 'jellyfin' });
        const expected = [
          { _tag: 'Ready', value: 'inactive' },
          { _tag: 'Ready', value: 'active' },
        ] as const;
        assert.deepStrictEqual(yield* Fiber.join(first), [...expected]);
        assert.deepStrictEqual(yield* Fiber.join(second), [...expected]);
        assert.strictEqual(yield* Ref.get(watches), 1);
      }).pipe(Effect.provide(layer.pipe(Layer.provideMerge(Registry.layer))));
    }),
  );

  it.live('marks a failing source unavailable and recovers when it does', () =>
    Effect.gen(function* () {
      const attempts = yield* Ref.make(0);
      const Flaky = Source.make('flaky.value', {
        title: 'Flaky',
        description: '',
        value: Schema.Number,
      });
      const layer = Plugin.make('flaky', {
        title: 'Flaky',
        description: '',
        sources: [Flaky],
      }).toLayer(
        Effect.succeed({
          'flaky.value': () =>
            Stream.unwrap(
              Ref.getAndUpdate(attempts, (n) => n + 1).pipe(
                Effect.map((n) => (n === 0 ? Stream.fail(new Error('offline')) : Stream.make(42))),
              ),
            ),
        }),
      );
      const states = yield* Effect.gen(function* () {
        const registry = yield* Registry;
        return yield* registry.watch('flaky.value', {}).pipe(Stream.take(2), Stream.runCollect);
      }).pipe(Effect.provide(layer.pipe(Layer.provideMerge(Registry.layer))));
      assert.deepStrictEqual(states, [
        { _tag: 'Unavailable', message: 'offline' },
        { _tag: 'Ready', value: 42 },
      ]);
    }),
  );

  it.live('shows sources and actions as faces through present and feedback', () =>
    Effect.gen(function* () {
      const { layer } = yield* fake;
      yield* Effect.gen(function* () {
        const registry = yield* Registry;
        const faces = yield* registry
          .face('units.toggle', { unit: 'jellyfin' })
          .pipe(Stream.take(2), Stream.runCollect, Effect.forkChild);
        yield* Effect.sleep('20 millis');
        yield* registry.invoke('units.toggle', { unit: 'jellyfin' });
        assert.deepStrictEqual(yield* Fiber.join(faces), [
          { _tag: 'Ready', value: { title: 'jellyfin', value: 'inactive', tone: 'neutral' } },
          { _tag: 'Ready', value: { title: 'jellyfin', value: 'active', tone: 'positive' } },
        ]);
        const plain = yield* registry.face('units.reset', {}).pipe(Stream.runCollect);
        assert.deepStrictEqual(plain, [
          { _tag: 'Ready', value: { icon: 'trash', title: 'Reset' } },
        ]);
      }).pipe(Effect.provide(layer.pipe(Layer.provideMerge(Registry.layer))));
    }),
  );

  it.effect(
    'opens panels: a source draws its own, or its face larger; an action its feedback',
    () =>
      Effect.gen(function* () {
        const Track = Source.make('player.track', {
          title: 'Track',
          description: '',
          value: Schema.Struct({ title: Schema.String, artist: Schema.String }),
          present: (track) => ({ icon: 'music', title: track.title }),
          panel: (track) => ({ title: track.title, subtitle: track.artist, icon: 'music' }),
        });
        const Plain = Source.make('player.volume', {
          title: 'Volume',
          description: '',
          value: Schema.Number,
        });
        const Play = Action.make('player.play', {
          title: 'Play',
          description: '',
          feedback: () => Source.ref(Track, {}),
        });
        const layer = Plugin.make('player', {
          title: 'Player',
          description: '',
          actions: [Play],
          sources: [Track, Plain],
        }).toLayer(
          Effect.succeed({
            'player.play': () => Effect.void,
            'player.track': () => Stream.make({ title: 'Blue', artist: 'Joni' }),
            'player.volume': () => Stream.make(42),
          }),
        );
        yield* Effect.gen(function* () {
          const registry = yield* Registry;
          const first = (id: string) => registry.panel(id, {}).pipe(Stream.runHead);
          assert.deepStrictEqual(
            yield* first('player.play'),
            Option.some({
              _tag: 'Ready' as const,
              value: { title: 'Blue', subtitle: 'Joni', icon: 'music' },
            }),
          );
          assert.deepStrictEqual(
            yield* first('player.volume'),
            Option.some({ _tag: 'Ready' as const, value: { title: 'Volume', subtitle: '42' } }),
          );
          const [plugin] = yield* registry.plugins;
          assert.deepStrictEqual(
            plugin?.operations
              .filter((operation) => operation.panel)
              .map((operation) => operation.id),
            ['player.track'],
          );
        }).pipe(Effect.provide(layer.pipe(Layer.provideMerge(Registry.layer))));
      }),
  );

  it.effect('unregisters a plugin when its Layer scope closes', () =>
    Effect.gen(function* () {
      const { layer } = yield* fake;
      const registry = yield* Registry;
      const scope = yield* Scope.make();
      yield* Layer.buildWithScope(layer, scope);
      assert.strictEqual((yield* registry.plugins).length, 1);
      yield* Scope.close(scope, Exit.void);
      assert.strictEqual((yield* registry.plugins).length, 0);
      const gone = yield* Effect.flip(registry.invoke('units.reset', {}));
      assert.strictEqual(gone.reason, 'NotFound');
    }).pipe(Effect.provide(Registry.layer)),
  );

  it('rejects operations outside the plugin namespace', () => {
    assert.throws(() => Plugin.make('a', { title: '', description: '', actions: [Reset] }));
  });
});

it.effect('a failing source retries later and later, and at once when an action runs', () =>
  Effect.gen(function* () {
    assert.deepStrictEqual([0, 1, 2, 10].map(backoff), [2000, 4000, 8000, 120_000]);
    let attempts = 0;
    const Down = Source.make('down.value', {
      title: 'Down',
      description: 'Fails.',
      value: Schema.Number,
    });
    const Poke = Action.make('down.poke', { title: 'Poke', description: 'A tap.' });
    const registry = Context.get(
      yield* Layer.build(
        Plugin.make('down', {
          title: 'Down',
          description: 'Fails.',
          sources: [Down],
          actions: [Poke],
        })
          .toLayer(
            Effect.succeed({
              'down.value': () =>
                Stream.suspend(() => {
                  attempts++;
                  return Stream.fail('down');
                }),
              'down.poke': () => Effect.void,
            }),
          )
          .pipe(Layer.provideMerge(Registry.layer)),
      ),
      Registry,
    );
    yield* registry.watch('down.value', {}).pipe(Stream.runDrain, Effect.forkScoped);
    yield* TestClock.adjust('1 second');
    assert.strictEqual(attempts, 1);
    yield* TestClock.adjust('2 seconds');
    assert.strictEqual(attempts, 2);
    // The next try is 4 s away, but a tap tries now.
    yield* registry.invoke('down.poke', {});
    yield* TestClock.adjust('10 millis');
    assert.strictEqual(attempts, 3);
  }).pipe(Effect.scoped),
);
