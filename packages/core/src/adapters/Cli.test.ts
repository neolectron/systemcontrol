import { assert, describe, it } from '@effect/vitest';
import { Effect, Fiber, FileSystem, Layer, Path, Stdio, SubscriptionRef } from 'effect';
import { ChildProcessSpawner } from 'effect/process';
import { TestConsole, TestTerminal } from 'effect/testing';
import * as Cli from './Cli.ts';
import { units } from '../testing/fixture.ts';

const environment = (terminal: boolean) =>
  Layer.mergeAll(
    FileSystem.layerNoop({}),
    Path.layer,
    TestConsole.layer,
    TestTerminal.layer(),
    Stdio.layerTest({
      stdinIsTerminal: Effect.succeed(terminal),
      stdoutIsTerminal: Effect.succeed(terminal),
    }),
    Layer.succeed(
      ChildProcessSpawner.ChildProcessSpawner,
      ChildProcessSpawner.make(() => Effect.die('unused')),
    ),
  );

const cli = (options: { readonly terminal: boolean } = { terminal: false }) =>
  Effect.gen(function* () {
    const { layer, running } = yield* units;
    const context = yield* Layer.build(Layer.mergeAll(layer, environment(options.terminal)));
    const run = (...argv: ReadonlyArray<string>) =>
      Cli.run(argv).pipe(Effect.provideContext(context));
    const lines = TestConsole.logLines.pipe(Effect.provideContext(context));
    return { run, lines, running, context };
  });

describe('Cli', () => {
  it.effect('runs an action from flags derived from its input schema', () =>
    Effect.gen(function* () {
      const { run, lines } = yield* cli();
      yield* run('units', 'scale', '--unit', 'web', '--count', '3');
      yield* run('units', 'scale', '--json', '{"unit":"db","count":1}', '--force');
      assert.deepStrictEqual(yield* lines, [
        '{"unit":"web","count":3,"force":false}',
        '{"unit":"db","count":1,"force":true}',
      ]);
    }).pipe(Effect.scoped),
  );

  it.effect('fails with the invocation error and prints nothing', () =>
    Effect.gen(function* () {
      const { run, lines } = yield* cli();
      const missing = yield* Effect.flip(run('units', 'scale', '--unit', 'web'));
      assert.strictEqual(missing._tag, 'UserError');
      const failed = yield* Effect.flip(run('units', 'start', '--unit', 'missing', '--yes'));
      assert.include(failed._tag === 'UserError' ? failed.userMessage : '', '"_tag":"UnitMissing"');
      assert.deepStrictEqual(yield* lines, []);
    }).pipe(Effect.scoped),
  );

  it.effect('requires --yes for dangerous actions without a terminal', () =>
    Effect.gen(function* () {
      const { run, running } = yield* cli();
      const refused = yield* Effect.flip(run('units', 'start', '--unit', 'web'));
      assert.include(refused._tag === 'UserError' ? refused.userMessage : '', '--yes');
      assert.strictEqual((yield* SubscriptionRef.get(running)).size, 0);
      yield* run('units', 'start', '--unit', 'web', '--yes');
      assert.isTrue((yield* SubscriptionRef.get(running)).has('web'));
    }).pipe(Effect.scoped),
  );

  it.effect('asks before a dangerous action in a terminal', () =>
    Effect.gen(function* () {
      const { run, running, context } = yield* cli({ terminal: true });
      yield* TestTerminal.inputText('y').pipe(Effect.provideContext(context));
      yield* run('units', 'start', '--unit', 'web', '--mode', 'replace');
      assert.isTrue((yield* SubscriptionRef.get(running)).has('web'));
    }).pipe(Effect.scoped),
  );

  it.effect('prints the first value of a source', () =>
    Effect.gen(function* () {
      const piped = yield* cli();
      yield* piped.run('units', 'state', '--unit', 'web');
      assert.deepStrictEqual(yield* piped.lines, ['"inactive"']);
      const offline = yield* Effect.flip(piped.run('units', 'offline'));
      assert.strictEqual(offline._tag === 'UserError' ? offline.userMessage : '', 'offline');
    }).pipe(Effect.scoped),
  );

  it.effect('prints strings as plain text in a terminal', () =>
    Effect.gen(function* () {
      const { run, lines } = yield* cli({ terminal: true });
      yield* run('units', 'state', '--unit', 'web');
      assert.deepStrictEqual(yield* lines, ['inactive']);
    }).pipe(Effect.scoped),
  );

  it.live('follows a source as JSON lines', () =>
    Effect.gen(function* () {
      const { run, lines, running } = yield* cli();
      const follow = yield* Effect.forkChild(run('units', 'state', '--unit', 'web', '--follow'));
      yield* Effect.sleep('20 millis');
      yield* SubscriptionRef.set(running, new Set(['web']));
      yield* Effect.sleep('20 millis');
      yield* Fiber.interrupt(follow);
      assert.deepStrictEqual(yield* lines, ['"inactive"', '"active"']);
    }).pipe(Effect.scoped),
  );

  it.effect('lists plugins as JSON when piped', () =>
    Effect.gen(function* () {
      const { run, lines } = yield* cli();
      yield* run('plugins');
      const [output] = yield* lines;
      const plugins = JSON.parse(output as string) as ReadonlyArray<{
        id: string;
        operations: ReadonlyArray<unknown>;
      }>;
      assert.strictEqual(plugins[0]?.id, 'units');
      assert.strictEqual(plugins[0]?.operations.length, 5);
    }).pipe(Effect.scoped),
  );
});
