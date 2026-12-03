import { assert, describe, it } from '@effect/vitest';
import { NodeServices } from '@effect/platform-node';
import { Context, Effect, Fiber, FileSystem, Layer, Option, Result, Schema, Stream } from 'effect';
import * as KeyValueStore from 'effect/persistence/KeyValueStore';
import { Store, StoreError } from '../src/Store.ts';

const Counter = Schema.Struct({ count: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)) });

const contract = Effect.gen(function* () {
  const store = yield* Store;
  const a = store.document('plugins/a', Counter);
  const b = store.document('plugins/b', Counter, { default: { count: 500 } });
  assert.ok(Option.isNone(yield* a.get));
  assert.deepStrictEqual(yield* b.get, { count: 500 });

  yield* a.set({ count: 0 });
  yield* Effect.all(
    Array.from({ length: 50 }, () =>
      a.modify((current) =>
        Effect.yieldNow.pipe(Effect.as({ count: Option.getOrThrow(current).count + 1 })),
      ),
    ),
    { concurrency: 'unbounded' },
  );
  assert.strictEqual(Option.getOrThrow(yield* a.get).count, 50);
  assert.deepStrictEqual(yield* b.get, { count: 500 });

  const negative = yield* Effect.flip(a.set({ count: -1 }));
  assert.strictEqual(negative.reason, 'Invalid');
  const rejected = yield* Effect.flip(a.modify(() => Effect.fail('conflict' as const)));
  assert.strictEqual(rejected, 'conflict');
  assert.strictEqual(Option.getOrThrow(yield* a.get).count, 50);

  const text = store.document('plugins/a', Schema.String);
  const unreadable = yield* Effect.flip(text.get);
  assert.instanceOf(unreadable, StoreError);
  assert.strictEqual(unreadable.reason, 'Invalid');

  for (const key of ['', '.', '..', '../escape', '/absolute', 'a/../b', 'a\\b', 'a//b'])
    assert.strictEqual(
      (yield* Effect.flip(store.document(key, Counter).set({ count: 1 }))).reason,
      'InvalidKey',
    );

  yield* a.remove;
  yield* a.remove;
  assert.ok(Option.isNone(yield* a.get));
  yield* b.set({ count: 1 });
  yield* b.remove;
  assert.deepStrictEqual(yield* b.get, { count: 500 });
});

const changes = Effect.gen(function* () {
  const store = yield* Store;
  const doc = store.document('deck/profile', Counter, { default: { count: 0 } });
  yield* doc.set({ count: 1 });
  const seen = yield* doc.changes.pipe(Stream.take(4), Stream.runCollect, Effect.forkChild);
  yield* Effect.sleep('20 millis');
  yield* doc.set({ count: 2 });
  yield* doc.modify((current) => Effect.succeed({ count: current.count + 1 }));
  yield* doc.remove;
  assert.deepStrictEqual(yield* Fiber.join(seen), [
    { count: 1 },
    { count: 2 },
    { count: 3 },
    { count: 0 },
  ]);
});

const backends = {
  memory: Effect.succeed(Store.layerMemory),
  keyValueStore: Effect.succeed(
    Store.layerKeyValueStore.pipe(Layer.provide(KeyValueStore.layerMemory)),
  ),
  file: Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const root = yield* fs.makeTempDirectoryScoped({ prefix: 'store-contract-' });
    return Store.layerFile(root);
  }),
};

describe('Store', () => {
  for (const [name, backend] of Object.entries(backends)) {
    it.live(`${name} keeps typed documents`, () =>
      Effect.flatMap(backend, (layer) => contract.pipe(Effect.provide(layer))).pipe(
        Effect.scoped,
        Effect.provide(NodeServices.layer),
      ),
    );
    it.live(`${name} streams the current value then every change`, () =>
      Effect.flatMap(backend, (layer) => changes.pipe(Effect.provide(layer))).pipe(
        Effect.scoped,
        Effect.provide(NodeServices.layer),
      ),
    );
  }

  it.live(
    'file backend writes private JSON files atomically, reopens them and stays inside its directory',
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const root = yield* fs.makeTempDirectoryScoped({ prefix: 'store-file-' });
        yield* fs.writeFileString(`${root}/profile with spaces.json`, '{"count":7}');
        const open = Effect.map(Layer.build(Store.layerFile(root)), Context.get(Store));

        yield* Effect.scoped(
          Effect.gen(function* () {
            const store = yield* open;
            const profile = store.document('profile with spaces', Counter);
            assert.strictEqual(Option.getOrThrow(yield* profile.get).count, 7);
            yield* profile.set({ count: 8 });
            assert.strictEqual(
              (yield* fs.stat(`${root}/profile with spaces.json`)).mode & 0o777,
              0o600,
            );
            yield* store.document('deck/profile', Counter).set({ count: 1 });
            assert.strictEqual((yield* fs.stat(`${root}/deck`)).mode & 0o777, 0o700);
            assert.strictEqual(
              yield* fs.readFileString(`${root}/deck/profile.json`),
              '{"count":1}',
            );
            const escape = yield* Effect.result(
              store.document('../escape', Counter).set({ count: 1 }),
            );
            assert.ok(Result.isFailure(escape));
            assert.deepStrictEqual((yield* fs.readDirectory(root)).sort(), [
              'deck',
              'profile with spaces.json',
            ]);
          }),
        );

        const store = yield* open;
        assert.strictEqual(
          Option.getOrThrow(yield* store.document('profile with spaces', Counter).get).count,
          8,
        );
        assert.strictEqual(
          Option.getOrThrow(yield* store.document('deck/profile', Counter).get).count,
          1,
        );
      }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );

  it.live('file backend keeps the previous file when a write cannot be encoded', () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const root = yield* fs.makeTempDirectoryScoped({ prefix: 'store-file-' });
      const store = yield* Effect.map(Layer.build(Store.layerFile(root)), Context.get(Store));
      const doc = store.document('counter', Counter);
      yield* doc.set({ count: 3 });
      yield* Effect.flip(doc.set({ count: -1 }));
      yield* Effect.flip(doc.modify(() => Effect.fail('stop')));
      assert.strictEqual(yield* fs.readFileString(`${root}/counter.json`), '{"count":3}');
      assert.deepStrictEqual(yield* fs.readDirectory(root), ['counter.json']);
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );
});
