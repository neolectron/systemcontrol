import { assert, it } from '@effect/vitest';
import { Effect, Fiber, Stream } from 'effect';
import { TestClock } from 'effect/testing';
import { Noctalia, parseTable } from '../src/noctalia/noctalia.ts';
import * as NoctaliaPlugin from '../src/noctalia/plugin.ts';
import { makeCommand, registryWith, settle } from './command-fixture.ts';

it('noctalia parses config tables, unquoting strings', () => {
  assert.deepStrictEqual(
    parseTable("enabled = true\nforce = false\ndirectory = '/home/me/Pictures'\n"),
    {
      enabled: 'true',
      force: 'false',
      directory: '/home/me/Pictures',
    },
  );
});

it.effect('noctalia night light tile follows the shell and its actions map to IPC commands', () =>
  Effect.scoped(
    Effect.gen(function* () {
      let enabled = 'false';
      const command = yield* makeCommand((invocation) =>
        invocation.includes('config-get')
          ? `enabled = ${enabled}\nforce = false\ntemperature_day = 6500\n`
          : invocation[0] === 'noctalia'
            ? 'ok\n'
            : undefined,
      );
      const registry = yield* registryWith(
        NoctaliaPlugin.layer,
        Noctalia.layerWithoutDependencies,
        command.layer,
      );
      const faces = yield* registry
        .face('noctalia.toggle-nightlight', {})
        .pipe(Stream.take(2), Stream.runCollect, Effect.forkChild);
      yield* settle;
      yield* registry.invoke('noctalia.toggle-nightlight', {});
      enabled = 'true';
      yield* TestClock.adjust('2 seconds');
      assert.deepStrictEqual(
        (yield* Fiber.join(faces)).map((face) => face._tag === 'Ready' && face.value.value),
        ['Off', 'Scheduled'],
      );
      yield* registry.invoke('noctalia.toggle-panel', { id: 'control-center', context: 'audio' });
      yield* registry.invoke('noctalia.screens', { on: false });
      yield* registry.invoke('noctalia.change-wallpaper', { step: 'random' });
      assert.deepStrictEqual(
        command.runs.filter((run) => !run.includes('config-get')).map((run) => run.slice(2)),
        [
          ['nightlight-toggle'],
          ['panel-toggle', 'control-center', 'audio'],
          ['dpms-off'],
          ['wallpaper-random'],
        ],
      );
    }),
  ),
);
