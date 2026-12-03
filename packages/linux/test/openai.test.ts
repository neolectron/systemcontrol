import { assert, it } from '@effect/vitest';
import { ConfigProvider, Effect, Fiber, Layer, Ref, Stream } from 'effect';
import { TestClock } from 'effect/testing';
import { CodexBackend, CodexPrompt } from '../src/openai/codex-prompt.ts';
import { DotCall, DotCallBackend, idle, type Status } from '../src/openai/dot-call.ts';
import * as OpenAIPlugin from '../src/openai/plugin.ts';
import { SelectionBackend, TextSelection, type Selection } from '../src/openai/text-selection.ts';
import { TextTransform } from '../src/openai/text-transform.ts';
import { makeCommand, settle } from './command-fixture.ts';
import { first, ready, registryOf } from './registry-fixture.ts';

const selected: Selection = { window: 1, text: 'helo' };

it.effect(
  'openai plugin runs prompts, rewrites the selection and follows dot calls through the Registry',
  () =>
    Effect.scoped(
      Effect.gen(function* () {
        const call = yield* Ref.make<Status>(idle);
        const pasted: Array<string> = [];
        const command = yield* makeCommand(() => '');
        const services = Layer.mergeAll(
          CodexPrompt.serviceLayer.pipe(
            Layer.provide(
              Layer.succeed(CodexBackend, {
                run: ({ prompt }) => Effect.succeed(`answer to ${prompt}`),
              }),
            ),
          ),
          TextSelection.serviceLayer.pipe(
            Layer.provide(
              Layer.succeed(SelectionBackend, {
                capture: Effect.succeed(selected),
                replace: (_selection, text) => Effect.sync(() => void pasted.push(text)),
              }),
            ),
            Layer.provideMerge(
              Layer.succeed(TextTransform, {
                transform: ({ text, prompt }) => Effect.succeed(`${prompt.split(' ')[0]}:${text}`),
              }),
            ),
          ),
          DotCall.serviceLayer.pipe(
            Layer.provide(
              Layer.succeed(DotCallBackend, {
                read: Ref.get(call),
                call: Ref.setAndGet(call, { phase: 'active', callId: 'c1', startedAt: 0 }),
                hangup: () => Ref.setAndGet(call, idle),
              }),
            ),
          ),
          command.layer,
        );
        const registry = yield* registryOf(OpenAIPlugin.layer.pipe(Layer.provide(services)));
        assert.strictEqual(
          yield* registry.invoke('openai.run-prompt', {
            prompt: 'hi',
            directory: '',
            access: 'read-only',
          }),
          'answer to hi',
        );
        assert.deepStrictEqual(
          yield* first(
            registry.face('openai.run-prompt', {
              prompt: 'hi',
              directory: '',
              access: 'read-only',
            }),
          ),
          [ready({ icon: 'bot', title: 'Codex', value: 'Ready', tone: 'neutral' as const })],
        );
        yield* registry.invoke('openai.correct-selection', {});
        assert.deepStrictEqual(pasted, ['Correct:helo']);
        assert.strictEqual(
          yield* registry.invoke('openai.transform-text', { text: 'a', prompt: 'Upper it' }),
          'Upper:a',
        );
        assert.deepStrictEqual(yield* first(registry.face('openai.dot-toggle-call', {})), [
          ready({ icon: 'phone', title: 'Dot', value: 'Call', tone: 'neutral' as const }),
        ]);
        yield* registry.invoke('openai.dot-toggle-call', {});
        const faces = yield* registry
          .face('openai.dot-toggle-call', {})
          .pipe(Stream.take(2), Stream.runCollect, Effect.forkChild);
        yield* settle;
        yield* TestClock.adjust('1 second');
        assert.deepStrictEqual(
          [...(yield* Fiber.join(faces))].map((face) => face._tag === 'Ready' && face.value.value),
          ['00:00', '00:01'],
        );
        yield* registry
          .invoke('openai.dot-talk-start', {})
          .pipe(
            Effect.provide(
              ConfigProvider.layer(
                ConfigProvider.fromUnknown({ STREAMDECK_DOT_START: '["dot","talk"]' }),
              ),
            ),
          );
        assert.deepStrictEqual(command.runs, [['dot', 'talk']]);
      }),
    ),
);
