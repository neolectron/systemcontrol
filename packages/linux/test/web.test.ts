import { assert, it } from '@effect/vitest';
import { Effect, Fiber, Layer, Stream } from 'effect';
import { HttpClient, HttpClientResponse } from 'effect/http';
import { TestClock } from 'effect/testing';
import * as ClipboardPlugin from '../src/clipboard/plugin.ts';
import * as HttpPlugin from '../src/http/plugin.ts';
import * as ScriptPlugin from '../src/script/plugin.ts';
import { makeCommand, registryWith, settle } from './command-fixture.ts';

it('http selects dotted paths in JSON values', () => {
  assert.strictEqual(HttpPlugin.select({ a: { b: [10, 20] } }, 'a.b.1'), 20);
  assert.strictEqual(HttpPlugin.select({ a: 1 }, 'a.missing'), null);
  assert.deepStrictEqual(HttpPlugin.select({ a: 1 }, undefined), { a: 1 });
});

it.effect('http polls JSON values for tiles and sends webhooks with JSON bodies', () =>
  Effect.scoped(
    Effect.gen(function* () {
      const requests: Array<{ method: string; url: string; body: string }> = [];
      let queued = 3;
      const client = HttpClient.make((request, url) =>
        Effect.promise(async () => {
          const body =
            request.body._tag === 'Uint8Array' ? new TextDecoder().decode(request.body.body) : '';
          requests.push({ method: request.method, url: url.toString(), body });
          return HttpClientResponse.fromWeb(
            request,
            new Response(JSON.stringify({ totalRecords: queued }), { status: 200 }),
          );
        }),
      );
      const command = yield* makeCommand();
      const registry = yield* registryWith(
        HttpPlugin.layer,
        Layer.succeed(HttpClient.HttpClient, client),
        command.layer,
      );
      const faces = yield* registry
        .face('http.json', {
          url: 'http://localhost:8990/api/v3/queue',
          path: 'totalRecords',
          title: 'Sonarr',
          everySeconds: 10,
        })
        .pipe(Stream.take(2), Stream.runCollect, Effect.forkChild);
      yield* settle;
      queued = 4;
      yield* TestClock.adjust('10 seconds');
      assert.deepStrictEqual(
        (yield* Fiber.join(faces)).map((face) => face._tag === 'Ready' && face.value.value),
        ['3', '4'],
      );
      assert.deepStrictEqual(
        yield* registry.invoke('http.request', {
          method: 'POST',
          url: 'http://hass.local/api/webhook/deck',
          json: { on: true },
        }),
        { status: 200, body: '{"totalRecords":4}' },
      );
      assert.deepStrictEqual(requests.at(-1), {
        method: 'POST',
        url: 'http://hass.local/api/webhook/deck',
        body: '{"on":true}',
      });
      const invalid = yield* Effect.flip(
        registry.invoke('http.get', { url: 'file:///etc/passwd' }),
      );
      assert.strictEqual(invalid.reason, 'InvalidInput');
    }),
  ),
);

it.effect('script returns the exit code and output, even on failure', () =>
  Effect.scoped(
    Effect.gen(function* () {
      const command = yield* makeCommand(() => ({
        exitCode: 2,
        stdout: 'partial',
        stderr: 'boom',
      }));
      const registry = yield* registryWith(ScriptPlugin.layer, Layer.empty, command.layer);
      assert.deepStrictEqual(
        yield* registry.invoke('script.run', { command: 'make', args: ['deploy'], cwd: '/tmp' }),
        { exitCode: 2, stdout: 'partial', stderr: 'boom' },
      );
      assert.deepStrictEqual(command.runs, [['make', 'deploy']]);
      assert.strictEqual((yield* registry.plugins)[0]?.operations[0]?.danger, 'confirm');
    }),
  ),
);

it.effect('clipboard re-reads the text whenever wl-paste reports a new selection', () =>
  Effect.scoped(
    Effect.gen(function* () {
      let text = 'first\n';
      const command = yield* makeCommand((invocation) =>
        invocation.includes('clipboard-text')
          ? text
          : invocation[0] === 'noctalia'
            ? ''
            : undefined,
      );
      const registry = yield* registryWith(ClipboardPlugin.layer, Layer.empty, command.layer);
      const values = yield* registry
        .watch('clipboard.text', {})
        .pipe(Stream.take(2), Stream.runCollect, Effect.forkChild);
      yield* command.emit('', '--watch');
      yield* settle;
      text = 'second';
      yield* command.emit('', '--watch');
      assert.deepStrictEqual(
        (yield* Fiber.join(values)).map((value) => value._tag === 'Ready' && value.value),
        ['first', 'second'],
      );
      yield* registry.invoke('clipboard.copy', { text: 'hello' });
      assert.deepStrictEqual(command.runs.at(-1), ['noctalia', 'msg', 'clipboard-copy', 'hello']);
    }),
  ),
);
