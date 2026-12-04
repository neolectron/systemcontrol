import * as Action from '@systemcontrol/core/contract/Action.ts';
import type { Face } from '@systemcontrol/core/contract/Face.ts';
import * as Plugin from '@systemcontrol/core/contract/Plugin.ts';
import * as Source from '@systemcontrol/core/contract/Source.ts';
import { Effect, Schema, Stream } from 'effect';
import { IntegrationError } from '../errors.ts';
import * as Sources from '../sources.ts';
import * as State from '../state.ts';
import { Obs, type Status } from './obs.ts';

const Recording = Schema.Literals(['recording', 'paused', 'stopped']);
const ObsStatus = Schema.Struct({
  recording: Recording,
  streaming: Schema.Boolean,
  virtualCamera: Schema.Boolean,
  replayBuffer: Schema.Boolean,
  scene: Schema.String,
  inputMute: Schema.Record(Schema.String, Schema.Boolean),
});
type ObsStatus = typeof ObsStatus.Type;
const normalize = (status: Status): ObsStatus => ({
  recording: status.paused ? 'paused' : status.recording ? 'recording' : 'stopped',
  streaming: status.streaming ?? false,
  virtualCamera: status.virtualCamera ?? false,
  replayBuffer: status.replayBuffer ?? false,
  scene: status.currentScene ?? '',
  inputMute: status.inputMute ?? {},
});

const recordingFace = (recording: ObsStatus['recording']): Face => ({
  icon: recording === 'paused' ? 'circle-pause' : 'circle-dot',
  title: 'Recording',
  value: recording === 'recording' ? 'REC' : recording === 'paused' ? 'Paused' : 'Stopped',
  tone: recording === 'recording' ? 'danger' : recording === 'paused' ? 'warning' : 'neutral',
});
const output = <const Id extends string>(
  id: Id,
  title: string,
  description: string,
  icon: string,
) =>
  Source.make(`obs.${id}`, {
    title,
    description,
    value: Schema.Boolean,
    icon,
    present: (active): Face => ({
      icon,
      title,
      value: active ? 'On' : 'Off',
      tone: active ? 'active' : 'neutral',
    }),
  });

const StatusSource = Source.make('obs.status', {
  title: 'OBS status',
  description:
    'Recording, streaming, virtual camera, replay buffer, current scene and input mute states.',
  value: ObsStatus,
  icon: 'video',
  present: (status) => recordingFace(status.recording),
});
const RecordingSource = Source.make('obs.recording', {
  title: 'Recording',
  description: 'Whether OBS records, is paused or stopped.',
  value: Recording,
  icon: 'circle-dot',
  present: recordingFace,
});
const Streaming = output('streaming', 'Stream', 'Whether OBS is streaming.', 'radio');
const VirtualCamera = output(
  'virtual-camera',
  'Virtual camera',
  'Whether the OBS virtual camera is on.',
  'webcam',
);
const ReplayBuffer = output(
  'replay-buffer',
  'Replay buffer',
  'Whether the OBS replay buffer is running.',
  'history',
);
const Scene = Source.make('obs.scene', {
  title: 'Scene',
  description: 'The current program scene; a tile for `scene` lights up when that scene is live.',
  input: Schema.Struct({ scene: Schema.optionalKey(Schema.String) }),
  value: Schema.String,
  icon: 'clapperboard',
  present: (current, { scene }) => ({
    icon: 'clapperboard',
    title: scene ?? 'Scene',
    value: scene === undefined ? current : scene === current ? 'Live' : current,
    tone: scene !== undefined && scene === current ? 'positive' : 'neutral',
  }),
});
const InputMute = Source.make('obs.input-mute', {
  title: 'Input mute',
  description: 'Whether an OBS audio input is muted, or null until OBS reports it.',
  input: Schema.Struct({ input: Schema.String }),
  value: Schema.NullOr(Schema.Boolean),
  icon: 'mic',
  present: (muted, { input }) => ({
    icon: muted ? 'mic-off' : 'mic',
    title: input,
    value: muted === null ? 'Unknown' : muted ? 'Muted' : 'Live',
    tone: muted ? 'danger' : 'neutral',
  }),
});
const Scenes = Source.make('obs.scenes', {
  title: 'Scenes',
  description: 'Names of the OBS scenes.',
  value: Schema.Array(Schema.String),
  icon: 'clapperboard',
});
const Inputs = Source.make('obs.inputs', {
  title: 'Inputs',
  description: 'Names of the OBS inputs.',
  value: Schema.Array(Schema.String),
  icon: 'audio-lines',
});

const request = <const Id extends string>(
  id: Id,
  title: string,
  description: string,
  icon: string,
  reflects: Source.Any,
  danger: Action.Danger = 'none',
) =>
  Action.make(`obs.${id}`, {
    title,
    description,
    error: IntegrationError,
    danger,
    icon,
    feedback: () => Source.ref(reflects, {}),
  });
const requests = {
  'obs.toggle-record': 'ToggleRecord',
  'obs.start-record': 'StartRecord',
  'obs.stop-record': 'StopRecord',
  'obs.pause-record': 'PauseRecord',
  'obs.resume-record': 'ResumeRecord',
  'obs.toggle-record-pause': 'ToggleRecordPause',
  'obs.toggle-stream': 'ToggleStream',
  'obs.start-stream': 'StartStream',
  'obs.stop-stream': 'StopStream',
  'obs.toggle-virtual-camera': 'ToggleVirtualCam',
  'obs.start-virtual-camera': 'StartVirtualCam',
  'obs.stop-virtual-camera': 'StopVirtualCam',
  'obs.toggle-replay-buffer': 'ToggleReplayBuffer',
  'obs.start-replay-buffer': 'StartReplayBuffer',
  'obs.stop-replay-buffer': 'StopReplayBuffer',
  'obs.save-replay': 'SaveReplayBuffer',
} as const;
const SetScene = Action.make('obs.set-scene', {
  title: 'Switch scene',
  description: 'Makes a scene the program scene.',
  input: Schema.Struct({ scene: Schema.NonEmptyString }),
  error: IntegrationError,
  icon: 'clapperboard',
  feedback: ({ scene }) => Source.ref(Scene, { scene }),
});
const ToggleInputMute = Action.make('obs.toggle-input-mute', {
  title: 'Toggle input mute',
  description: 'Mutes or unmutes an OBS audio input.',
  input: Schema.Struct({ input: Schema.NonEmptyString }),
  error: IntegrationError,
  icon: 'mic-off',
  feedback: ({ input }) => Source.ref(InputMute, { input }),
});

export const plugin = Plugin.make('obs', {
  title: 'OBS Studio',
  description: 'Recording, streaming, scenes and inputs through obs-websocket 5.',
  icon: 'video',
  actions: [
    request(
      'toggle-record',
      'Toggle recording',
      'Starts or stops recording.',
      'circle-dot',
      RecordingSource,
    ),
    request('start-record', 'Start recording', 'Starts recording.', 'circle-dot', RecordingSource),
    request(
      'stop-record',
      'Stop recording',
      'Stops recording and saves the file.',
      'square',
      RecordingSource,
    ),
    request(
      'pause-record',
      'Pause recording',
      'Pauses the current recording.',
      'circle-pause',
      RecordingSource,
    ),
    request(
      'resume-record',
      'Resume recording',
      'Resumes a paused recording.',
      'circle-play',
      RecordingSource,
    ),
    request(
      'toggle-record-pause',
      'Pause / resume recording',
      'Pauses or resumes the current recording.',
      'circle-pause',
      RecordingSource,
    ),
    request(
      'toggle-stream',
      'Toggle stream',
      'Starts or stops streaming.',
      'radio',
      Streaming,
      'confirm',
    ),
    request('start-stream', 'Start stream', 'Starts streaming.', 'radio', Streaming),
    request('stop-stream', 'Stop stream', 'Stops streaming.', 'square', Streaming, 'confirm'),
    request(
      'toggle-virtual-camera',
      'Toggle virtual camera',
      'Starts or stops the virtual camera.',
      'webcam',
      VirtualCamera,
    ),
    request(
      'start-virtual-camera',
      'Start virtual camera',
      'Starts the virtual camera.',
      'webcam',
      VirtualCamera,
    ),
    request(
      'stop-virtual-camera',
      'Stop virtual camera',
      'Stops the virtual camera.',
      'square',
      VirtualCamera,
    ),
    request(
      'toggle-replay-buffer',
      'Toggle replay buffer',
      'Starts or stops the replay buffer.',
      'history',
      ReplayBuffer,
    ),
    request(
      'start-replay-buffer',
      'Start replay buffer',
      'Starts the replay buffer.',
      'history',
      ReplayBuffer,
    ),
    request(
      'stop-replay-buffer',
      'Stop replay buffer',
      'Stops the replay buffer.',
      'square',
      ReplayBuffer,
    ),
    request(
      'save-replay',
      'Save replay',
      'Saves the replay buffer when it runs.',
      'save',
      ReplayBuffer,
    ),
    SetScene,
    ToggleInputMute,
  ],
  sources: [
    StatusSource,
    RecordingSource,
    Streaming,
    VirtualCamera,
    ReplayBuffer,
    Scene,
    InputMute,
    Scenes,
    Inputs,
  ],
});

const names = (list: unknown, property: string): ReadonlyArray<string> =>
  Array.isArray(list)
    ? list.flatMap((item: unknown) => {
        const value =
          typeof item === 'object' && item !== null
            ? (item as Record<string, unknown>)[property]
            : undefined;
        return typeof value === 'string' ? [value] : [];
      })
    : [];

export const layer = plugin.toLayer(
  Effect.gen(function* () {
    const obs = yield* Obs;
    const status = State.values(obs.observe).pipe(Stream.map(normalize));
    const send = (requestType: string) => () => Effect.asVoid(obs.request(requestType));
    const list = (requestType: string, field: string, property: string) =>
      Sources.poll(
        Effect.map(obs.request(requestType), (reply) => names(reply[field], property)),
        '5 seconds',
      );
    return {
      ...(Object.fromEntries(
        Object.entries(requests).map(([id, requestType]) => [id, send(requestType)]),
      ) as {
        readonly [Id in keyof typeof requests]: () => Effect.Effect<void, IntegrationError>;
      }),
      'obs.set-scene': ({ scene }) =>
        Effect.asVoid(obs.request('SetCurrentProgramScene', { sceneName: scene })),
      'obs.toggle-input-mute': ({ input }) =>
        Effect.asVoid(obs.request('ToggleInputMute', { inputName: input })),
      'obs.status': () => status,
      'obs.recording': () => status.pipe(Stream.map((value) => value.recording)),
      'obs.streaming': () => status.pipe(Stream.map((value) => value.streaming)),
      'obs.virtual-camera': () => status.pipe(Stream.map((value) => value.virtualCamera)),
      'obs.replay-buffer': () => status.pipe(Stream.map((value) => value.replayBuffer)),
      'obs.scene': () => status.pipe(Stream.map((value) => value.scene)),
      'obs.input-mute': ({ input }) =>
        status.pipe(Stream.map((value) => value.inputMute[input] ?? null)),
      'obs.scenes': () => list('GetSceneList', 'scenes', 'sceneName'),
      'obs.inputs': () => list('GetInputList', 'inputs', 'inputName'),
    };
  }),
);
