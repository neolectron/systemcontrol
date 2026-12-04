import * as Action from '@systemcontrol/core/contract/Action.ts';
import * as Plugin from '@systemcontrol/core/contract/Plugin.ts';
import * as Source from '@systemcontrol/core/contract/Source.ts';
import { Effect, Schema, Stream } from 'effect';
import { CommandError } from '../process/command.ts';
import { UnsupportedError } from '../unsupported.ts';
import { Device, Devices, Kind, Pipewire } from './pipewire.ts';

const KindInput = Schema.Struct({ kind: Kind });
const icon = (kind: Kind, muted: boolean) =>
  kind === 'sink' ? (muted ? 'volume-x' : 'volume-2') : muted ? 'mic-off' : 'mic';

const DevicesSource = Source.make('pipewire.devices', {
  title: 'Audio devices',
  description: 'Output (sink) or input (source) devices and which one is the default.',
  input: KindInput,
  value: Devices,
  icon: 'audio-lines',
});
const DefaultSource = Source.make('pipewire.default', {
  title: 'Default device',
  description: 'The default output or input device, its volume and mute state.',
  input: KindInput,
  value: Schema.NullOr(Device),
  icon: 'speaker',
  present: (device, { kind }) => ({
    icon: icon(kind, device?.muted ?? false),
    title: device?.description ?? (kind === 'sink' ? 'Output' : 'Input'),
    value: device === null ? 'None' : device.muted ? 'Muted' : `${device.volume} %`,
    tone: device?.muted ? 'danger' : 'neutral',
    ...(device === null ? {} : { progress: Math.min(1, device.volume / 100) }),
  }),
});

const feedback = (input: typeof KindInput.Type) => Source.ref(DefaultSource, input);
const SetDefault = Action.make('pipewire.set-default', {
  title: 'Set default device',
  description: 'Makes a device the default output (sink) or input (source).',
  input: Schema.Struct({ kind: Kind, name: Schema.String }),
  error: CommandError,
  icon: 'speaker',
  feedback,
});
const CycleDefault = Action.make('pipewire.cycle-default', {
  title: 'Next device',
  description: 'Makes the next output or input device the default and returns its name.',
  input: KindInput,
  output: Schema.String,
  error: Schema.Union([CommandError, UnsupportedError]),
  icon: 'repeat',
  feedback,
});
const SetMuted = Action.make('pipewire.set-muted', {
  title: 'Mute device',
  description: 'Mutes or unmutes the default output or input device.',
  input: Schema.Struct({ kind: Kind, muted: Schema.Boolean }),
  error: CommandError,
  icon: 'mic-off',
  feedback,
});
const ToggleMuted = Action.make('pipewire.toggle-muted', {
  title: 'Toggle mute',
  description: 'Toggles mute on the default output or input device, e.g. the microphone.',
  input: KindInput,
  error: CommandError,
  icon: 'mic-off',
  feedback,
});

export const plugin = Plugin.make('pipewire', {
  title: 'Audio devices',
  description: 'Default output and input devices and their mute state.',
  icon: 'audio-lines',
  actions: [SetDefault, CycleDefault, SetMuted, ToggleMuted],
  sources: [DevicesSource, DefaultSource],
});

export const layer = plugin.toLayer(
  Effect.gen(function* () {
    const pipewire = yield* Pipewire;
    return {
      'pipewire.set-default': ({ kind, name }) => pipewire.setDefault(kind, name),
      'pipewire.cycle-default': Effect.fn('pipewire.cycle-default')(function* ({ kind }) {
        const { default: current, devices } = yield* pipewire.devices(kind);
        const next =
          devices[(devices.findIndex((device) => device.name === current) + 1) % devices.length];
        if (next === undefined)
          return yield* new UnsupportedError({ message: `No ${kind} device.` });
        yield* pipewire.setDefault(kind, next.name);
        return next.name;
      }),
      'pipewire.set-muted': ({ kind, muted }) => pipewire.setMuted(kind, muted),
      'pipewire.toggle-muted': ({ kind }) => pipewire.setMuted(kind, 'toggle'),
      'pipewire.devices': ({ kind }) => pipewire.watch(kind),
      'pipewire.default': ({ kind }) =>
        pipewire
          .watch(kind)
          .pipe(
            Stream.map(
              ({ default: name, devices }) =>
                devices.find((device) => device.name === name) ?? null,
            ),
          ),
    };
  }),
);
