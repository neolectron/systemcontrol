import { NodeCrypto } from '@effect/platform-node';
import { assert, it } from '@effect/vitest';
import { Registry } from '@systemcontrol/core/registry/Registry.ts';
import { Store } from '@systemcontrol/core/store/Store.ts';
import {
  ConfigProvider,
  Context,
  Effect,
  FileSystem,
  Layer,
  Path,
  PlatformError,
  Stream,
} from 'effect';
import { ChildProcessSpawner } from 'effect/process';
import { layer, plugins } from './plugins.ts';

it.effect(
  'every plugin registers on fake platform services and a missing tool only makes a source unavailable',
  () =>
    Effect.scoped(
      Effect.gen(function* () {
        const spawner = Layer.succeed(
          ChildProcessSpawner.ChildProcessSpawner,
          ChildProcessSpawner.make(() =>
            Effect.fail(
              PlatformError.systemError({
                _tag: 'NotFound',
                module: 'ChildProcess',
                method: 'spawn',
              }),
            ),
          ),
        );
        const platform = Layer.mergeAll(
          spawner,
          FileSystem.layerNoop({}),
          Path.layer,
          NodeCrypto.layer,
          Store.layerMemory,
          Layer.succeed(
            ConfigProvider.ConfigProvider,
            ConfigProvider.fromEnvRecord({ HOME: '/home/test' }),
          ),
        );
        const context = yield* Layer.build(
          layer({ discordConnectionFile: '/home/test/discord.json' }).pipe(
            Layer.provideMerge(Registry.layer),
            Layer.provide(platform),
          ),
        );
        const registry = Context.get(context, Registry);
        const registered = (yield* registry.plugins).map((plugin) => plugin.id).toSorted();
        assert.deepStrictEqual(registered, plugins.map((plugin) => plugin.id).toSorted());
        const [profiles] = yield* registry
          .watch('power.profiles', {})
          .pipe(Stream.take(1), Stream.runCollect);
        assert.strictEqual(profiles?._tag, 'Unavailable');
      }),
    ),
);
