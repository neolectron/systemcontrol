import {
  Context,
  Effect,
  FileSystem,
  Layer,
  Option,
  Path,
  PubSub,
  Random,
  Schema,
  Semaphore,
  Stream,
} from 'effect';
import * as KeyValueStore from 'effect/persistence/KeyValueStore';
import type { Codec } from '../contract/Action.ts';

export class StoreError extends Schema.TaggedError<StoreError>()('StoreError', {
  key: Schema.String,
  reason: Schema.Literals(['InvalidKey', 'Invalid', 'Backend']),
  message: Schema.String,
  cause: Schema.optional(Schema.Defect()),
}) {}

/**
 * Where documents are kept, as encoded JSON text. Keys are relative paths
 * such as `deck/profile`; the Store validates them before a backend sees them.
 */
export interface Backend {
  readonly get: (key: string) => Effect.Effect<string | undefined, StoreError>;
  readonly set: (key: string, text: string) => Effect.Effect<void, StoreError>;
  readonly remove: (key: string) => Effect.Effect<void, StoreError>;
}

/** A typed value under one key. `D` is what reading gives: `Option<A>`, or `A` with a default. */
export interface Document<A, D = Option.Option<A>> {
  readonly key: string;
  readonly get: Effect.Effect<D, StoreError>;
  readonly set: (value: A) => Effect.Effect<void, StoreError>;
  /** Reads, applies `f` and writes under the key's lock. A failure of `f` leaves the stored value as it was. */
  readonly modify: <E, R>(
    f: (current: D) => Effect.Effect<A, E, R>,
  ) => Effect.Effect<A, StoreError | E, R>;
  readonly remove: Effect.Effect<void, StoreError>;
  /** The current value, then every change made through this Store. */
  readonly changes: Stream.Stream<D, StoreError>;
}

const invalidKey = (key: string) =>
  new StoreError({ key, reason: 'InvalidKey', message: `Invalid store key "${key}".` });

const checkKey = (key: string) =>
  key === '' ||
  key
    .split('/')
    .some(
      (part) =>
        part === '' || part === '.' || part === '..' || part.includes('\\') || part.includes('\0'),
    )
    ? Effect.fail(invalidKey(key))
    : Effect.succeed(key);

const backendError = (key: string, action: string) => (cause: unknown) =>
  new StoreError({ key, reason: 'Backend', message: `Could not ${action} ${key}.`, cause });

const invalid = (key: string) => (error: Schema.SchemaError) =>
  new StoreError({ key, reason: 'Invalid', message: error.message, cause: error });

interface Slot {
  readonly lock: Semaphore.Semaphore;
  readonly updates: PubSub.PubSub<string | undefined>;
}

export const make = (backend: Backend) => {
  const slots = new Map<string, Slot>();
  const slot = Effect.fnUntraced(function* (key: string) {
    const existing = slots.get(key);
    if (existing) return existing;
    const created: Slot = {
      lock: yield* Semaphore.make(1),
      updates: yield* PubSub.unbounded<string | undefined>(),
    };
    slots.set(key, created);
    return created;
  });

  function document<S extends Codec>(key: string, schema: S): Document<S['Type']>;
  function document<S extends Codec>(
    key: string,
    schema: S,
    options: { readonly default: S['Type'] },
  ): Document<S['Type'], S['Type']>;
  function document<S extends Codec>(
    key: string,
    schema: S,
    options?: { readonly default: S['Type'] },
  ): Document<S['Type'], unknown> {
    const codec = Schema.fromJsonString(Schema.toCodecJson(schema));
    const decode = Schema.decodeEffect(codec);
    const encode = Schema.encodeEffect(codec);
    const fallback = (value: Option.Option<S['Type']>): unknown =>
      options ? Option.getOrElse(value, () => options.default) : value;
    const parse = (text: string | undefined) =>
      text === undefined
        ? Effect.succeed(fallback(Option.none()))
        : decode(text).pipe(
            Effect.map((value) => fallback(Option.some(value))),
            Effect.mapError(invalid(key)),
          );
    const ready = Effect.flatMap(checkKey(key), slot);
    const locked = <A, E, R>(f: (slot: Slot) => Effect.Effect<A, E, R>) =>
      Effect.flatMap(ready, (found) => Semaphore.withPermits(found.lock, 1)(f(found)));
    const read = Effect.flatMap(checkKey(key), backend.get);
    const write = (found: Slot, value: S['Type']) =>
      Effect.gen(function* () {
        const text = yield* encode(value).pipe(Effect.mapError(invalid(key)));
        yield* backend.set(key, text);
        yield* PubSub.publish(found.updates, text);
      });

    return {
      key,
      get: Effect.flatMap(read, parse),
      set: (value) => locked((found) => write(found, value)),
      modify: (f) =>
        locked((found) =>
          Effect.gen(function* () {
            const next = yield* f(yield* Effect.flatMap(read, parse));
            yield* write(found, next);
            return next;
          }),
        ),
      remove: locked((found) =>
        backend.remove(key).pipe(Effect.andThen(PubSub.publish(found.updates, undefined))),
      ),
      changes: Stream.unwrap(
        locked((found) =>
          Effect.all([PubSub.subscribe(found.updates), backend.get(key)]).pipe(
            Effect.map(([updates, current]) =>
              Stream.concat(Stream.succeed(current), Stream.fromSubscription(updates)),
            ),
          ),
        ),
      ).pipe(Stream.mapEffect(parse)),
    };
  }

  return { document };
};

export class Store extends Context.Service<Store, ReturnType<typeof make>>()(
  '@systemcontrol/core/Store',
) {
  static readonly layer = (backend: Backend) => Layer.sync(Store, () => make(backend));

  /** Any Effect `KeyValueStore` (memory, SQL, Redis, Web Storage…), one entry per key. */
  static readonly layerKeyValueStore = Layer.effect(
    Store,
    Effect.gen(function* () {
      const store = yield* KeyValueStore.KeyValueStore;
      return make({
        get: (key) => store.get(key).pipe(Effect.mapError(backendError(key, 'read'))),
        set: (key, text) => store.set(key, text).pipe(Effect.mapError(backendError(key, 'write'))),
        remove: (key) => store.remove(key).pipe(Effect.mapError(backendError(key, 'remove'))),
      });
    }),
  );

  static readonly layerMemory = Store.layerKeyValueStore.pipe(
    Layer.provide(KeyValueStore.layerMemory),
  );

  /**
   * One private JSON file per key under `directory` (`deck/profile` is
   * `deck/profile.json`), replaced atomically by writing a temporary file and
   * renaming it.
   */
  static readonly layerFile = (directory: string) =>
    Layer.effect(
      Store,
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const file = (key: string) => `${path.join(directory, ...key.split('/'))}.json`;
        return make({
          get: (key) =>
            fs.readFileString(file(key)).pipe(
              Effect.catchTag('PlatformError', (error) =>
                error.reason._tag === 'NotFound' ? Effect.undefined : Effect.fail(error),
              ),
              Effect.mapError(backendError(key, 'read')),
            ),
          set: (key, text) =>
            Effect.gen(function* () {
              const target = file(key);
              yield* fs.makeDirectory(path.dirname(target), { recursive: true, mode: 0o700 });
              const temporary = `${target}.${(yield* Random.nextInt).toString(36)}.tmp`;
              yield* Effect.uninterruptible(
                fs
                  .writeFileString(temporary, text, { mode: 0o600 })
                  .pipe(
                    Effect.andThen(fs.rename(temporary, target)),
                    Effect.ensuring(fs.remove(temporary, { force: true }).pipe(Effect.ignore)),
                  ),
              );
            }).pipe(Effect.mapError(backendError(key, 'write'))),
          remove: (key) =>
            fs
              .remove(file(key), { force: true })
              .pipe(Effect.mapError(backendError(key, 'remove'))),
        });
      }),
    );
}
