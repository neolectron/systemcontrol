import { assert, it } from '@effect/vitest';
import {
  Context,
  Effect,
  Layer,
  Logger,
  Metric,
  Option,
  PlatformError,
  Schema,
  Stream,
} from 'effect';
import { TestClock } from 'effect/testing';
import { ChildProcess, ChildProcessSpawner } from 'effect/process';
import * as Action from '../contract/Action.ts';
import * as Plugin from '../contract/Plugin.ts';
import * as Source from '../contract/Source.ts';
import { Registry } from '../registry/Registry.ts';
import * as Telemetry from './Telemetry.ts';

/** A spawner that remembers the span each process started in, then fails to start it. */
const recording = () => {
  const started: Array<{ readonly span?: string; readonly parent?: string }> = [];
  const layer = Layer.succeed(
    ChildProcessSpawner.ChildProcessSpawner,
    ChildProcessSpawner.make(() =>
      Effect.flatMap(Effect.option(Effect.currentSpan), (span) => {
        started.push(
          Option.match(span, {
            onNone: () => ({}),
            onSome: (each) => ({
              span: each.name,
              ...Option.match(each.parent, {
                onNone: () => ({}),
                onSome: (parent) => ({ parent: parent._tag === 'Span' ? parent.name : 'external' }),
              }),
            }),
          }),
        );
        return Effect.fail(
          PlatformError.systemError({ _tag: 'NotFound', module: 'ChildProcess', method: 'spawn' }),
        );
      }),
    ),
  );
  return { started, layer: Telemetry.tracedProcesses.pipe(Layer.provide(layer)) };
};

const run = Effect.gen(function* () {
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  return yield* Effect.scoped(
    spawner.spawn(
      ChildProcess.make('/run/bin/pactl', ['set-sink-volume', '@DEFAULT_SINK@', '+5%']),
    ),
  );
});

it.effect('a process run for an action is a span in its trace; one run by a poll is not', () =>
  Effect.gen(function* () {
    const { started, layer } = recording();
    const Volume = Action.make('sound.up', {
      title: 'Up',
      description: 'Louder.',
      input: Schema.Struct({}),
    });
    const registry = Context.get(
      yield* Layer.build(
        Plugin.make('sound', { title: 'Sound', description: 'Sound.', actions: [Volume] })
          .toLayer(
            Effect.gen(function* () {
              const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
              return {
                'sound.up': () =>
                  run.pipe(
                    Effect.provideService(ChildProcessSpawner.ChildProcessSpawner, spawner),
                    Effect.ignore,
                  ),
              };
            }),
          )
          .pipe(Layer.provideMerge(Registry.layer), Layer.provide(layer)),
      ),
      Registry,
    );
    yield* registry.invoke('sound.up', {});
    // Outside any span, as a poll runs it.
    yield* run.pipe(Effect.provide(layer), Effect.ignore);
    assert.deepStrictEqual(started, [{ span: 'exec pactl', parent: 'invoke sound.up' }, {}]);

    const count = (outcome: string) =>
      Metric.value(
        Metric.withAttributes(Telemetry.invocations, { operation: 'sound.up', outcome }),
      ).pipe(Effect.map((state) => state.count));
    assert.strictEqual(yield* count('ok'), 1);
    const spawned = yield* Metric.value(
      Metric.withAttributes(Telemetry.processes, { command: 'pactl' }),
    );
    assert.strictEqual(spawned.count, 2);
  }).pipe(Effect.scoped),
);

it.effect('a failing action counts as failed', () =>
  Effect.gen(function* () {
    const Broken = Action.make('broken.run', {
      title: 'Broken',
      description: 'Fails.',
      input: Schema.Struct({}),
      error: Schema.String,
    });
    const registry = Context.get(
      yield* Layer.build(
        Plugin.make('broken', { title: 'Broken', description: 'Fails.', actions: [Broken] })
          .toLayer(Effect.succeed({ 'broken.run': () => Effect.fail('nope') }))
          .pipe(Layer.provideMerge(Registry.layer)),
      ),
      Registry,
    );
    yield* registry.invoke('broken.run', {}).pipe(Effect.ignore);
    const failed = yield* Metric.value(
      Metric.withAttributes(Telemetry.invocations, { operation: 'broken.run', outcome: 'failed' }),
    );
    assert.strictEqual(failed.count, 1);
  }).pipe(Effect.scoped),
);

it.effect('each value a source gives is counted', () =>
  Effect.gen(function* () {
    const Ticks = Source.make('ticks.count', {
      title: 'Ticks',
      description: 'Counts.',
      value: Schema.Number,
    });
    const registry = Context.get(
      yield* Layer.build(
        Plugin.make('ticks', { title: 'Ticks', description: 'Counts.', sources: [Ticks] })
          .toLayer(Effect.succeed({ 'ticks.count': () => Stream.make(1, 2, 3) }))
          .pipe(Layer.provideMerge(Registry.layer)),
      ),
      Registry,
    );
    yield* registry.watch('ticks.count', {}).pipe(Stream.take(3), Stream.runDrain);
    const updates = yield* Metric.value(
      Metric.withAttributes(Telemetry.sourceUpdates, { operation: 'ticks.count' }),
    );
    assert.strictEqual(updates.count, 3);
  }).pipe(Effect.scoped),
);

it.effect('a failing source is logged once per outage, however often it is retried', () =>
  Effect.gen(function* () {
    const logged: Array<string> = [];
    // Attempts 0–2 fail, 3 gives a value then fails, 4–5 fail.
    let attempt = 0;
    const Flaky = Source.make('flaky.value', {
      title: 'Flaky',
      description: 'Fails.',
      value: Schema.Number,
    });
    const registry = Context.get(
      yield* Layer.build(
        Plugin.make('flaky', { title: 'Flaky', description: 'Fails.', sources: [Flaky] })
          .toLayer(
            Effect.succeed({
              'flaky.value': () =>
                Stream.suspend(() => {
                  const now = attempt++;
                  return now === 3
                    ? Stream.concat(Stream.succeed(7), Stream.fail('down'))
                    : Stream.fail('down');
                }),
            }),
          )
          .pipe(Layer.provideMerge(Registry.layer)),
      ),
      Registry,
    );
    yield* registry.watch('flaky.value', {}).pipe(
      Stream.runDrain,
      Effect.provide(
        Logger.layer([
          Logger.make(({ message }) => {
            logged.push(String(Array.isArray(message) ? message[0] : message));
          }),
        ]),
      ),
      Effect.forkScoped,
    );
    // Retries back off up to 2 minutes apart.
    for (let step = 0; step < 6; step++) yield* TestClock.adjust('2 minutes');
    assert.isAtLeast(attempt, 6);
    assert.deepStrictEqual(logged, [
      'Source flaky.value failed: down',
      'Source flaky.value failed: down',
    ]);
  }).pipe(Effect.scoped),
);
