import { assert, it } from '@effect/vitest';
import { Store } from '@systemcontrol/core/Store.ts';
import { Effect, Fiber, Layer, Stream } from 'effect';
import { Counters } from '../src/counters/counters.ts';
import * as CounterPlugin from '../src/counters/plugin.ts';
import { first, ready, registryOf } from './registry-fixture.ts';

it.live('counter plugin persists increments, restarts on a new start and shows the count', () =>
  Effect.scoped(
    Effect.gen(function* () {
      const storage = yield* Layer.build(Store.layerMemory);
      const plugin = CounterPlugin.layer.pipe(
        Layer.provide(Counters.layer('plugins/counter/state.v1')),
        Layer.provide(Layer.succeedContext(storage)),
      );
      const registry = yield* registryOf(plugin);
      const faces = yield* registry
        .face('counter.increment', { id: 'coffee', start: 3 })
        .pipe(Stream.take(3), Stream.runCollect, Effect.forkChild);
      yield* Effect.sleep('20 millis');
      assert.strictEqual(
        yield* registry.invoke('counter.increment', { id: 'coffee', start: 3 }),
        4,
      );
      assert.strictEqual(
        yield* registry.invoke('counter.increment', { id: 'coffee', start: 3 }),
        5,
      );
      assert.deepStrictEqual(
        [...(yield* Fiber.join(faces))].map(
          (face) => face._tag === 'Ready' && [face.value.title, face.value.value],
        ),
        [
          ['coffee', '3'],
          ['coffee', '4'],
          ['coffee', '5'],
        ],
      );
      assert.strictEqual(yield* registry.invoke('counter.increment', { id: 'coffee' }), 1);
      const restarted = yield* registryOf(
        CounterPlugin.layer.pipe(
          Layer.provide(Counters.layer('plugins/counter/state.v1')),
          Layer.provide(Layer.succeedContext(storage)),
        ),
      );
      assert.deepStrictEqual(
        yield* first(restarted.watch('counter.value', { id: 'coffee', start: 0 })),
        [ready(1)],
      );
    }),
  ),
);
