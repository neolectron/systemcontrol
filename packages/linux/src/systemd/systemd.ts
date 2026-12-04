import { Context, Effect, Layer, Schema, Stream } from 'effect';
import { Dbus, DbusError, decode, type ObjectRef } from '../dbus/dbus.ts';
import { Command, CommandError } from '../process/command.ts';

export const UnitScope = Schema.Literals(['system', 'user']);
export type UnitScope = typeof UnitScope.Type;

export const UnitName = Schema.String.check(
  Schema.isPattern(
    /^[A-Za-z0-9:_.\\@-]+\.(service|socket|target|timer|mount|path|scope|slice|device|swap|automount)$/,
  ),
);
export const UnitRef = Schema.Struct({ scope: UnitScope, unit: UnitName });
export type UnitRef = typeof UnitRef.Type;

export const Unit = Schema.Struct({
  scope: UnitScope,
  unit: Schema.String,
  description: Schema.String,
  load: Schema.String,
  active: Schema.String,
  sub: Schema.String,
  /** Unix milliseconds of the last activation, null while never activated. */
  activeSince: Schema.NullOr(Schema.Number),
});
export type Unit = typeof Unit.Type;

/** Lifecycle verbs; every verb except `start` and `reload` can interrupt a running service. */
export const Verb = Schema.Literals(['start', 'stop', 'restart', 'reload']);
export type Verb = typeof Verb.Type;

export const LogEntry = Schema.Struct({
  timestamp: Schema.Number,
  priority: Schema.Number,
  identifier: Schema.String,
  message: Schema.String,
});
export type LogEntry = typeof LogEntry.Type;

const manager = (scope: UnitScope): ObjectRef => ({
  bus: scope === 'user' ? 'session' : 'system',
  service: 'org.freedesktop.systemd1',
  path: '/org/freedesktop/systemd1',
  interface: 'org.freedesktop.systemd1.Manager',
});
const methods = {
  start: 'StartUnit',
  stop: 'StopUnit',
  restart: 'RestartUnit',
  reload: 'ReloadUnit',
} as const satisfies Record<Verb, string>;

const UnitProperties = Schema.Struct({
  Id: Schema.String,
  Description: Schema.String,
  LoadState: Schema.String,
  ActiveState: Schema.String,
  SubState: Schema.String,
  ActiveEnterTimestamp: Schema.Number,
});
/** `ListUnitFilesByPatterns`: each unit file's path and enablement state. */
const FileRows = Schema.Tuple([Schema.Array(Schema.Tuple([Schema.String, Schema.String]))]);
/** An installed unit, loaded or not, as its unit file names it. */
export const UnitFile = Schema.Struct({
  scope: UnitScope,
  unit: Schema.String,
  state: Schema.String,
});
export type UnitFile = typeof UnitFile.Type;

const UnitRows = Schema.Tuple([
  Schema.Array(
    Schema.Tuple([
      Schema.String,
      Schema.String,
      Schema.String,
      Schema.String,
      Schema.String,
      Schema.String,
      Schema.String,
      Schema.Number,
      Schema.String,
      Schema.String,
    ]),
  ),
]);
const JournalLine = Schema.fromJsonString(
  Schema.Struct({
    __REALTIME_TIMESTAMP: Schema.String,
    PRIORITY: Schema.optional(Schema.String),
    SYSLOG_IDENTIFIER: Schema.optional(Schema.String),
    _SYSTEMD_UNIT: Schema.optional(Schema.String),
    MESSAGE: Schema.optional(
      Schema.Union([Schema.String, Schema.Array(Schema.Number), Schema.Null]),
    ),
  }),
);
const decoder = new TextDecoder();
const toLogEntry = (line: string) =>
  Schema.decodeUnknownEffect(JournalLine)(line).pipe(
    Effect.map((entry): LogEntry => ({
      timestamp: Math.floor(Number(entry.__REALTIME_TIMESTAMP) / 1000),
      priority: Number(entry.PRIORITY ?? 6),
      identifier: entry.SYSLOG_IDENTIFIER ?? entry._SYSTEMD_UNIT ?? '',
      message:
        typeof entry.MESSAGE === 'string'
          ? entry.MESSAGE
          : entry.MESSAGE
            ? decoder.decode(Uint8Array.from(entry.MESSAGE))
            : '',
    })),
    Effect.mapError((cause) => new CommandError({ command: 'journalctl', message: cause.message })),
  );

const toUnit = (scope: UnitScope) => (properties: unknown) =>
  decode(
    UnitProperties,
    'Unit',
  )(properties).pipe(
    Effect.map((unit): Unit => ({
      scope,
      unit: unit.Id,
      description: unit.Description,
      load: unit.LoadState,
      active: unit.ActiveState,
      sub: unit.SubState,
      activeSince:
        unit.ActiveEnterTimestamp === 0 ? null : Math.floor(unit.ActiveEnterTimestamp / 1000),
    })),
  );

const journal = (ref: UnitRef, args: ReadonlyArray<string>) => [
  ...(ref.scope === 'user' ? ['--user'] : []),
  '--unit',
  ref.unit,
  '--output=json',
  '--no-pager',
  ...args,
];

/** systemd units of the system and of the user manager, controlled through D-Bus. */
export class Systemd extends Context.Service<
  Systemd,
  {
    readonly status: (ref: UnitRef) => Effect.Effect<Unit, DbusError>;
    /** Unit state, then every change. */
    readonly watch: (ref: UnitRef) => Stream.Stream<Unit, DbusError>;
    readonly list: (
      scope: UnitScope,
      patterns?: ReadonlyArray<string>,
    ) => Effect.Effect<ReadonlyArray<Unit>, DbusError>;
    /** The installed units matching `patterns`, loaded or not, such as a stopped service. */
    readonly files: (
      scope: UnitScope,
      patterns: ReadonlyArray<string>,
    ) => Effect.Effect<ReadonlyArray<UnitFile>, DbusError>;
    /** Ticks when units appear, disappear or finish a job, and at least every 15 seconds. */
    readonly changes: (scope: UnitScope) => Stream.Stream<void, DbusError>;
    readonly control: (ref: UnitRef, verb: Verb) => Effect.Effect<void, DbusError>;
    readonly logs: (
      ref: UnitRef,
      lines: number,
    ) => Effect.Effect<ReadonlyArray<LogEntry>, CommandError>;
    readonly followLogs: (ref: UnitRef) => Stream.Stream<LogEntry, CommandError>;
  }
>()('@systemcontrol/linux/systemd/Systemd') {
  static readonly layerWithoutDependencies = Layer.effect(
    Systemd,
    Effect.gen(function* () {
      const dbus = yield* Dbus;
      const command = yield* Command;

      const unitObject = (ref: UnitRef) =>
        dbus.call(manager(ref.scope), 'LoadUnit', 's', [ref.unit]).pipe(
          Effect.flatMap(decode(Schema.Tuple([Schema.String]), 'LoadUnit')),
          Effect.map(([path]): ObjectRef => ({
            ...manager(ref.scope),
            path,
            interface: 'org.freedesktop.systemd1.Unit',
          })),
        );
      const status = (ref: UnitRef) =>
        unitObject(ref).pipe(Effect.flatMap(dbus.getAll), Effect.flatMap(toUnit(ref.scope)));

      // systemd only broadcasts unit changes while some client is subscribed; the slow poll covers that gap.
      const watch = (ref: UnitRef) =>
        Stream.unwrap(
          Effect.map(unitObject(ref), (object) =>
            Stream.merge(
              dbus.properties(object),
              Stream.tick('15 seconds').pipe(
                Stream.drop(1),
                Stream.mapEffect(() => dbus.getAll(object)),
              ),
            ),
          ),
        ).pipe(Stream.mapEffect(toUnit(ref.scope)), Stream.changesWith(Schema.toEquivalence(Unit)));

      const list = (scope: UnitScope, patterns: ReadonlyArray<string> = []) =>
        dbus
          .call(manager(scope), 'ListUnitsByPatterns', 'asas', [0, patterns.length, ...patterns])
          .pipe(
            Effect.flatMap(decode(UnitRows, 'ListUnitsByPatterns')),
            Effect.map(([rows]) =>
              rows.map(([unit, description, load, active, sub]): Unit => ({
                scope,
                unit,
                description,
                load,
                active,
                sub,
                activeSince: null,
              })),
            ),
          );

      const files = (scope: UnitScope, patterns: ReadonlyArray<string>) =>
        dbus
          .call(manager(scope), 'ListUnitFilesByPatterns', 'asas', [
            0,
            patterns.length,
            ...patterns,
          ])
          .pipe(
            Effect.flatMap(decode(FileRows, 'ListUnitFilesByPatterns')),
            Effect.map(([rows]) =>
              rows.map(([path, state]): UnitFile => ({
                scope,
                unit: path.slice(path.lastIndexOf('/') + 1),
                state,
              })),
            ),
          );

      const changes = (scope: UnitScope) =>
        Stream.mergeAll(
          [
            ...['UnitNew', 'UnitRemoved', 'JobRemoved'].map((member) =>
              dbus.signals({ ...manager(scope), member }).pipe(Stream.as(undefined)),
            ),
            Stream.tick('15 seconds').pipe(Stream.drop(1)),
          ],
          { concurrency: 'unbounded' },
        );

      const control = (ref: UnitRef, verb: Verb) =>
        dbus
          .call(manager(ref.scope), methods[verb], 'ss', [ref.unit, 'replace'], {
            interactive: ref.scope === 'system',
          })
          .pipe(Effect.asVoid);

      const logs = (ref: UnitRef, lines: number) =>
        command
          .run('journalctl', journal(ref, ['--lines', String(Math.max(1, Math.floor(lines)))]))
          .pipe(
            Effect.flatMap((output) =>
              Effect.forEach(
                output.split('\n').filter((line) => line.trim() !== ''),
                toLogEntry,
              ),
            ),
          );
      const followLogs = (ref: UnitRef) =>
        command.lines('journalctl', journal(ref, ['--follow', '--lines=0'])).pipe(
          Stream.filter((line) => line.trim() !== ''),
          Stream.mapEffect(toLogEntry),
        );

      return Systemd.of({ status, watch, list, files, changes, control, logs, followLogs });
    }),
  );
  static readonly layer = Systemd.layerWithoutDependencies.pipe(
    Layer.provide(Dbus.layerWithoutCommand),
    Layer.provideMerge(Command.layer),
  );
}
