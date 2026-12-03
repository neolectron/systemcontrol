import { NodeCrypto } from '@effect/platform-node';
import { assert, it } from '@effect/vitest';
import { Deferred, Effect, Layer, Redacted, Stream } from 'effect';
import { IntegrationError } from '../src/errors.ts';
import { JsonSocket, type Message } from '../src/json-socket.ts';
import { Obs } from '../src/obs/obs.ts';
import * as ObsPlugin from '../src/obs/plugin.ts';
import { first, ready, registryOf } from './registry-fixture.ts';

const replies: Readonly<Record<string, Message>> = {
  GetRecordStatus: { outputActive: false, outputPaused: false },
  GetCurrentProgramScene: { currentProgramSceneName: 'Desktop' },
  GetSceneList: { scenes: [{ sceneName: 'Desktop' }, { sceneName: 'Camera' }] },
};

it.live('obs plugin sends requests and follows OBS events through the Registry', () =>
  Effect.scoped(
    Effect.gen(function* () {
      const requested: Array<{ readonly type: unknown; readonly data: unknown }> = [];
      let event: ((frame: Message) => Effect.Effect<void, IntegrationError>) | undefined;
      const socket = Layer.succeed(JsonSocket, {
        connect: (_url, receive) =>
          Effect.gen(function* () {
            event = receive;
            yield* receive({ op: 0, d: {} });
            return {
              failure: Deferred.await(yield* Deferred.make<never, IntegrationError>()),
              send: (frame: Message) => {
                if (frame.op === 1) return receive({ op: 2, d: {} });
                const d = frame.d as Message;
                requested.push({ type: d.requestType, data: d.requestData });
                return receive({
                  op: 7,
                  d: {
                    requestId: d.requestId,
                    requestStatus: { result: true },
                    responseData: replies[String(d.requestType)] ?? {},
                  },
                });
              },
            };
          }),
      });
      const registry = yield* registryOf(
        ObsPlugin.layer.pipe(
          Layer.provide(Obs.serviceLayer({ url: 'ws://fake', password: Redacted.make('') })),
          Layer.provide(Layer.mergeAll(socket, NodeCrypto.layer)),
        ),
      );
      const status = yield* registry.watch('obs.scene', { scene: 'Desktop' }).pipe(
        Stream.filter((state) => state._tag === 'Ready'),
        Stream.runHead,
        Effect.timeout('2 seconds'),
      );
      assert.deepStrictEqual(status._tag === 'Some' && status.value, ready('Desktop'));
      yield* registry.invoke('obs.set-scene', { scene: 'Camera' });
      yield* registry.invoke('obs.toggle-record', {});
      assert.deepStrictEqual(requested.slice(-2), [
        { type: 'SetCurrentProgramScene', data: { sceneName: 'Camera' } },
        { type: 'ToggleRecord', data: {} },
      ]);
      assert.ok(event);
      yield* event({
        op: 5,
        d: {
          eventType: 'RecordStateChanged',
          eventData: { outputActive: true, outputState: 'OBS_WEBSOCKET_OUTPUT_STARTED' },
        },
      });
      yield* event({
        op: 5,
        d: {
          eventType: 'InputMuteStateChanged',
          eventData: { inputName: 'Mic', inputMuted: true },
        },
      });
      assert.deepStrictEqual(yield* first(registry.face('obs.toggle-record', {})), [
        ready({ icon: 'circle-dot', title: 'Recording', value: 'REC', tone: 'danger' as const }),
      ]);
      assert.deepStrictEqual(
        yield* first(registry.face('obs.toggle-input-mute', { input: 'Mic' })),
        [ready({ icon: 'mic-off', title: 'Mic', value: 'Muted', tone: 'danger' as const })],
      );
      assert.deepStrictEqual(yield* first(registry.watch('obs.scenes', {})), [
        ready(['Desktop', 'Camera']),
      ]);
      const [info] = yield* registry.plugins;
      assert.strictEqual(
        info?.operations.find((operation) => operation.id === 'obs.stop-stream')?.danger,
        'confirm',
      );
    }),
  ),
);
