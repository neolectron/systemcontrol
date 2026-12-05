import * as Action from '@systemcontrol/core/contract/Action.ts';
import * as Plugin from '@systemcontrol/core/contract/Plugin.ts';
import * as Source from '@systemcontrol/core/contract/Source.ts';
import type { Tone } from '@systemcontrol/core/contract/Face.ts';
import { Effect, Schema, Stream } from 'effect';
import { DbusError } from '../dbus/dbus.ts';
import { CommandError } from '../process/command.ts';
import { UnsupportedError } from '../unsupported.ts';
import { Capabilities, Inhibitor, Power, Profiles, Session, type Transition } from './power.ts';

const TransitionError = Schema.Union([DbusError, UnsupportedError]);
const transition = <const Id extends string>(
  id: Id,
  title: string,
  description: string,
  icon: string,
  tone: Tone,
) =>
  Action.make(`power.${id}`, {
    title,
    description,
    error: TransitionError,
    danger: 'confirm',
    icon,
    tone,
  });

const ProfilesSource = Source.make('power.profiles', {
  title: 'Power profile',
  description: 'The active power profile and the available ones.',
  value: Profiles,
  icon: 'gauge',
  present: ({ active }) => ({
    icon: 'gauge',
    title: 'Power',
    value: active,
    tone: active === 'performance' ? 'active' : active === 'power-saver' ? 'warning' : 'neutral',
  }),
});
const SessionSource = Source.make('power.session', {
  title: 'Session',
  description: 'Whether the graphical session is locked or idle.',
  value: Session,
  icon: 'lock',
  present: ({ locked, idle }) => ({
    icon: locked ? 'lock' : 'lock-open',
    title: 'Session',
    value: locked ? 'Locked' : idle ? 'Idle' : 'Active',
    tone: locked ? 'active' : 'neutral',
  }),
});
const CapabilitiesSource = Source.make('power.capabilities', {
  title: 'Power capabilities',
  description: 'Whether suspend, hibernate, reboot and power off are allowed.',
  value: Capabilities,
  icon: 'power',
});
const InhibitorsSource = Source.make('power.inhibitors', {
  title: 'Inhibitors',
  description: 'Applications currently delaying or blocking sleep and shutdown.',
  value: Schema.Array(Inhibitor),
  icon: 'shield',
});

const Lock = Action.make('power.lock', {
  title: 'Lock',
  description: 'Locks the session with the Noctalia lock screen.',
  error: CommandError,
  icon: 'lock',
  feedback: () => Source.ref(SessionSource, {}),
});
const Suspend = transition(
  'suspend',
  'Suspend',
  'Suspends the computer to RAM.',
  'moon',
  'warning',
);
const Hibernate = transition(
  'hibernate',
  'Hibernate',
  'Hibernates the computer to disk.',
  'snowflake',
  'warning',
);
const Reboot = transition('reboot', 'Reboot', 'Restarts the computer.', 'rotate-ccw', 'warning');
const PowerOff = transition('poweroff', 'Power off', 'Shuts the computer down.', 'power', 'danger');
const SetProfile = Action.make('power.set-profile', {
  title: 'Set power profile',
  description: 'Activates a power profile such as power-saver, balanced or performance.',
  input: Schema.Struct({ profile: Schema.String }),
  error: TransitionError,
  icon: 'gauge',
  feedback: () => Source.ref(ProfilesSource, {}),
});
const CycleProfile = Action.make('power.cycle-profile', {
  title: 'Next power profile',
  description: 'Activates the next available power profile and returns its name.',
  output: Schema.String,
  error: TransitionError,
  icon: 'gauge',
  feedback: () => Source.ref(ProfilesSource, {}),
});

export const plugin = Plugin.make('power', {
  title: 'Power',
  description: 'Lock, sleep, restart and power profiles through logind and power-profiles-daemon.',
  icon: 'power',
  actions: [Lock, Suspend, Hibernate, Reboot, PowerOff, SetProfile, CycleProfile],
  sources: [ProfilesSource, SessionSource, CapabilitiesSource, InhibitorsSource],
});

export const layer = plugin.toLayer(
  Effect.gen(function* () {
    const power = yield* Power;
    const run = (to: Transition) => () => power.transition(to);
    return {
      'power.lock': () => power.lock,
      'power.suspend': run('suspend'),
      'power.hibernate': run('hibernate'),
      'power.reboot': run('reboot'),
      'power.poweroff': run('power-off'),
      'power.set-profile': ({ profile }) => power.setProfile(profile),
      'power.cycle-profile': () => power.cycleProfile,
      'power.profiles': () => power.profiles,
      'power.session': () => power.session,
      'power.capabilities': () => Stream.fromEffect(power.capabilities),
      'power.inhibitors': () => Stream.fromEffect(power.inhibitors),
    };
  }),
);
