import type { SecureRandom } from 'effect/crypto';
import { Config, Context, Effect, Layer, Redacted, Result, Schema } from 'effect';
import { IntegrationError } from '../errors.ts';
import { JsonSocket, type Message } from '../json-socket.ts';
import * as Rpc from './rpc.ts';
import * as State from '../state.ts';

const offline = () =>
  new IntegrationError({
    message: 'OBS is offline: start OBS and enable its WebSocket server.',
  });
/** What OBS reported so far; each part arrives with its own event. */
export const Status = Schema.Struct({
  connected: Schema.Literal(true),
  recording: Schema.optionalKey(Schema.Boolean),
  paused: Schema.optionalKey(Schema.Boolean),
  streaming: Schema.optionalKey(Schema.Boolean),
  virtualCamera: Schema.optionalKey(Schema.Boolean),
  replayBuffer: Schema.optionalKey(Schema.Boolean),
  currentScene: Schema.optionalKey(Schema.String),
  inputMute: Schema.optionalKey(Schema.Record(Schema.String, Schema.Boolean)),
});
export type Status = typeof Status.Type;
/** Activation is independent of connectivity. The scope owns reconnects and sockets. */
export const make = (options: Parameters<typeof Rpc.make>[0]) =>
  Effect.gen(function* () {
    const context = yield* Effect.context<JsonSocket | SecureRandom.SecureRandom>();
    const store = yield* State.make<Status, IntegrationError>(offline());
    let active: Effect.Success<ReturnType<typeof Rpc.make>> | undefined;
    let eventRevision = 0;
    const publish = (patch: Partial<Status>) =>
      Effect.gen(function* () {
        const current = yield* store.snapshot;
        yield* store.publish(
          Result.succeed({
            ...(Result.isSuccess(current) ? current.success : {}),
            connected: true,
            ...patch,
          }),
        );
      });
    const onEvent = (type: string, data: Message) =>
      Effect.gen(function* () {
        eventRevision++;
        if (type === 'RecordStateChanged')
          yield* publish({
            recording: data.outputActive === true,
            paused: data.outputState === 'OBS_WEBSOCKET_OUTPUT_PAUSED',
          });
        else if (type === 'StreamStateChanged')
          yield* publish({ streaming: data.outputActive === true });
        else if (type === 'VirtualcamStateChanged')
          yield* publish({ virtualCamera: data.outputActive === true });
        else if (type === 'ReplayBufferStateChanged')
          yield* publish({ replayBuffer: data.outputActive === true });
        else if (type === 'CurrentProgramSceneChanged' && typeof data.sceneName === 'string')
          yield* publish({ currentScene: data.sceneName });
        else if (type === 'InputMuteStateChanged' && typeof data.inputName === 'string') {
          const current = yield* store.snapshot;
          yield* publish({
            inputMute: {
              ...(Result.isSuccess(current) ? current.success.inputMute : {}),
              [data.inputName]: data.inputMuted === true,
            },
          });
        }
      });
    const refresh = Effect.gen(function* () {
      const api = active;
      if (!api) return yield* offline();
      const revision = eventRevision;
      const values = yield* Effect.all(
        {
          record: api.request('GetRecordStatus').pipe(Effect.orElseSucceed((): Message => ({}))),
          stream: api.request('GetStreamStatus').pipe(Effect.orElseSucceed((): Message => ({}))),
          scene: api
            .request('GetCurrentProgramScene')
            .pipe(Effect.orElseSucceed((): Message => ({}))),
          camera: api
            .request('GetVirtualCamStatus')
            .pipe(Effect.orElseSucceed((): Message => ({}))),
          replay: api
            .request('GetReplayBufferStatus')
            .pipe(Effect.orElseSucceed((): Message => ({}))),
        },
        { concurrency: 'unbounded' },
      );
      if (eventRevision === revision)
        yield* publish({
          recording: values.record.outputActive === true,
          paused: values.record.outputPaused === true,
          streaming: values.stream.outputActive === true,
          virtualCamera: values.camera.outputActive === true,
          replayBuffer: values.replay.outputActive === true,
          currentScene:
            typeof values.scene.currentProgramSceneName === 'string'
              ? values.scene.currentProgramSceneName
              : '',
        });
    });
    const session = Effect.scoped(
      Effect.gen(function* () {
        yield* Effect.addFinalizer(() =>
          Effect.sync(() => {
            active = undefined;
          }),
        );
        active = yield* Rpc.make({ ...options, onEvent });
        yield* store.publish(Result.succeed({ connected: true }));
        yield* refresh;
        return yield* active.failure;
      }),
    ).pipe(
      Effect.provideContext(context),
      Effect.catch((error) => store.publish(Result.fail(error))),
    );
    yield* Effect.forkScoped(
      Effect.forever(session.pipe(Effect.andThen(Effect.sleep('1 second')))),
    );
    return {
      state: store.state,
      snapshot: store.snapshot,
      observe: store.observe,
      refresh: store.guard(refresh),
      request: (requestType: string, requestData: Message = {}) =>
        store.guard(
          Effect.suspend(() =>
            active
              ? active
                  .request(requestType, requestData)
                  .pipe(
                    Effect.mapError((error) =>
                      error instanceof IntegrationError
                        ? error
                        : new IntegrationError({ message: 'OBS request failed.' }),
                    ),
                  )
              : Effect.fail(offline()),
          ),
        ),
    };
  });
export type Controller = Omit<Effect.Success<ReturnType<typeof make>>, 'refresh'> & {
  readonly refresh?: Effect.Effect<void, IntegrationError>;
};
export class Obs extends Context.Service<Obs, Controller>()('@systemcontrol/linux/Obs') {
  static readonly serviceLayer = (options: Parameters<typeof make>[0]) =>
    Layer.effect(Obs, make(options));
  static readonly layer = Layer.effect(
    Obs,
    Effect.gen(function* () {
      const url = yield* Config.String('STREAMDECK_OBS_URL').pipe(
        Config.withDefault('ws://127.0.0.1:4455'),
      );
      const password = yield* Config.Redacted('STREAMDECK_OBS_PASSWORD').pipe(
        Config.withDefault(Redacted.make('')),
      );
      return yield* make({ url, password });
    }),
  ).pipe(Layer.provide(JsonSocket.layer));
}
