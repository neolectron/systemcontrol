import * as Action from '@systemcontrol/core/contract/Action.ts';
import * as Plugin from '@systemcontrol/core/contract/Plugin.ts';
import * as Source from '@systemcontrol/core/contract/Source.ts';
import type { Face } from '@systemcontrol/core/contract/Face.ts';
import { Effect, Schema, Stream } from 'effect';
import { DbusError } from '../dbus/dbus.ts';
import { LogEntry, Systemd, Unit, UnitRef, UnitScope, type Verb } from './systemd.ts';

const label = (unit: string) => unit.replace(/\.service$/, '');
const unitFace = (unit: Unit): Face => ({
  icon: 'server',
  title: label(unit.unit),
  value:
    unit.active === 'active'
      ? 'Running'
      : unit.active === 'failed'
        ? 'Failed'
        : unit.active === 'inactive'
          ? 'Stopped'
          : unit.sub,
  tone:
    unit.active === 'active'
      ? 'positive'
      : unit.active === 'failed'
        ? 'danger'
        : unit.active === 'inactive'
          ? 'neutral'
          : 'warning',
});

const UnitSource = Source.make('systemd.unit', {
  title: 'Unit state',
  description: 'Active and sub state of a systemd unit.',
  input: UnitRef,
  value: Unit,
  icon: 'server',
  present: unitFace,
});
const UnitsSource = Source.make('systemd.units', {
  title: 'Units',
  description: 'Loaded units matching glob patterns, e.g. ["*.service"].',
  input: Schema.Struct({ scope: UnitScope, patterns: Schema.Array(Schema.String) }),
  value: Schema.Array(Unit),
  icon: 'list',
  present: (units) => {
    const failed = units.filter((unit) => unit.active === 'failed').length;
    return {
      icon: 'list',
      title: 'Units',
      value: `${units.filter((unit) => unit.active === 'active').length}/${units.length}`,
      tone: failed > 0 ? 'danger' : 'neutral',
    };
  },
});
const LogsSource = Source.make('systemd.logs', {
  title: 'Unit logs',
  description: 'The latest journal entries of a unit, following new ones.',
  input: Schema.Struct({
    ...UnitRef.fields,
    lines: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 500 })),
  }),
  value: Schema.Array(LogEntry),
  icon: 'scroll-text',
  present: (entries, { unit }) => {
    const last = entries.at(-1);
    return {
      icon: 'scroll-text',
      title: label(unit),
      value: last?.message ?? '',
      tone:
        last === undefined
          ? 'neutral'
          : last.priority <= 3
            ? 'danger'
            : last.priority === 4
              ? 'warning'
              : 'neutral',
    };
  },
});

const control = <const V extends Verb | 'toggle'>(
  verb: V,
  title: string,
  description: string,
  icon: string,
  danger: Action.Danger,
) =>
  Action.make(`systemd.${verb}`, {
    title,
    description,
    input: UnitRef,
    error: DbusError,
    danger,
    icon,
    feedback: (ref) => Source.ref(UnitSource, ref),
  });

const Start = control('start', 'Start unit', 'Starts a systemd unit.', 'play', 'none');
const Stop = control('stop', 'Stop unit', 'Stops a systemd unit.', 'square', 'confirm');
const Restart = control(
  'restart',
  'Restart unit',
  'Restarts a systemd unit.',
  'refresh-cw',
  'confirm',
);
const Reload = control(
  'reload',
  'Reload unit',
  'Reloads the configuration of a running unit.',
  'rotate-cw',
  'none',
);
const Toggle = control(
  'toggle',
  'Start or stop unit',
  'Stops the unit when active, starts it otherwise.',
  'power',
  'confirm',
);

export const plugin = Plugin.make('systemd', {
  title: 'Services',
  description: 'System and user systemd units: state, control and logs.',
  icon: 'server',
  actions: [Start, Stop, Restart, Reload, Toggle],
  sources: [UnitSource, UnitsSource, LogsSource],
});

export const layer = plugin.toLayer(
  Effect.gen(function* () {
    const systemd = yield* Systemd;
    const run = (verb: Verb) => (ref: UnitRef) => systemd.control(ref, verb);
    return {
      'systemd.start': run('start'),
      'systemd.stop': run('stop'),
      'systemd.restart': run('restart'),
      'systemd.reload': run('reload'),
      'systemd.toggle': (ref) =>
        Effect.flatMap(systemd.status(ref), (unit) =>
          systemd.control(
            ref,
            unit.active === 'active' || unit.active === 'activating' ? 'stop' : 'start',
          ),
        ),
      'systemd.unit': systemd.watch,
      'systemd.units': ({ scope, patterns }) =>
        Stream.concat(
          Stream.succeed(undefined),
          systemd.changes(scope).pipe(Stream.debounce('500 millis')),
        ).pipe(Stream.mapEffect(() => systemd.list(scope, patterns))),
      'systemd.logs': ({ lines, ...ref }) =>
        Stream.unwrap(
          Effect.map(systemd.logs(ref, lines), (initial) =>
            systemd.followLogs(ref).pipe(
              Stream.scan(
                () => initial,
                (entries, entry) => [...entries, entry].slice(-lines),
              ),
            ),
          ),
        ),
    };
  }),
);
