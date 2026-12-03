import { assert, it } from '@effect/vitest';
import { Effect, Fiber, Stream } from 'effect';
import { TestClock } from 'effect/testing';
import { Docker } from '../src/docker/docker.ts';
import * as DockerPlugin from '../src/docker/plugin.ts';
import { makeCommand, registryWith, settle } from './command-fixture.ts';

const row = (name: string, state: string, project: string | null) =>
  JSON.stringify({
    ID: `${name.padEnd(12, '0')}ffffffff`,
    Names: name,
    Image: 'image',
    State: state,
    Status: state === 'running' ? 'Up 2 days' : 'Exited (0)',
    HealthStatus: 'none',
    Labels:
      project === null
        ? ''
        : `com.docker.compose.project=${project},com.docker.compose.service=${name}`,
  });

it.effect('docker re-lists containers on docker events and controls them by id', () =>
  Effect.scoped(
    Effect.gen(function* () {
      let maple = 'running';
      const command = yield* makeCommand((invocation) =>
        invocation.includes('ps')
          ? [
              row('maple', maple, 'geos'),
              row('bucket', 'running', 'geos'),
              row('loose', 'exited', null),
            ].join('\n')
          : invocation.length === 3
            ? ''
            : undefined,
      );
      const registry = yield* registryWith(
        DockerPlugin.layer,
        Docker.layerWithoutDependencies,
        command.layer,
      );
      const faces = yield* registry
        .face('docker.containers', { project: 'geos' })
        .pipe(Stream.take(2), Stream.runCollect, Effect.forkChild);
      yield* settle;
      maple = 'restarting';
      yield* command.emit('{"status":"die"}', 'events');
      yield* settle;
      yield* TestClock.adjust('1 second');
      assert.deepStrictEqual(
        (yield* Fiber.join(faces)).map(
          (face) => face._tag === 'Ready' && [face.value.value, face.value.tone],
        ),
        [
          ['2/2', 'positive'],
          ['1/2', 'danger'],
        ],
      );
      yield* registry.invoke('docker.toggle', { container: 'loose' });
      const missing = yield* Effect.flip(registry.invoke('docker.stop', { container: 'nope' }));
      assert.strictEqual((missing.error as { _tag: string })._tag, 'UnsupportedError');
      assert.deepStrictEqual(command.runs.at(-2), ['docker', 'start', 'loose0000000']);
    }),
  ),
);
