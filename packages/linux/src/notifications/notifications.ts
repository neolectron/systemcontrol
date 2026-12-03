import { Context, Effect, Layer, Schedule, Schema, Stream } from 'effect';
import { Dbus, DbusError, decode, unwrapDict, type ObjectRef } from '../dbus/dbus.ts';
import { Command, CommandError } from '../process/command.ts';

export const Urgency = Schema.Literals(['low', 'normal', 'critical']);
export type Urgency = typeof Urgency.Type;

export const NotificationAction = Schema.Struct({ key: Schema.String, label: Schema.String });

export const Notification = Schema.Struct({
  id: Schema.Number,
  app: Schema.String,
  summary: Schema.String,
  body: Schema.String,
  urgency: Urgency,
  actions: Schema.Array(NotificationAction),
  icon: Schema.String,
  desktopEntry: Schema.String,
});
export type Notification = typeof Notification.Type;

export const NewNotification = Schema.Struct({
  summary: Schema.String,
  body: Schema.optionalKey(Schema.String),
  app: Schema.optionalKey(Schema.String),
  urgency: Schema.optionalKey(Urgency),
  /** Milliseconds on screen; omitted for the server default, 0 to keep it until dismissed. */
  timeoutMs: Schema.optionalKey(Schema.Int.check(Schema.isGreaterThanOrEqualTo(0))),
});
export type NewNotification = typeof NewNotification.Type;

const server: ObjectRef = {
  bus: 'session',
  service: 'org.freedesktop.Notifications',
  path: '/org/freedesktop/Notifications',
  interface: 'org.freedesktop.Notifications',
};
const urgencies = ['low', 'normal', 'critical'] as const;

const Entry = Schema.Struct({
  id: Schema.Number,
  app_name: Schema.String,
  summary: Schema.String,
  body: Schema.String,
  urgency: Schema.Number,
  actions: Schema.Array(Schema.String),
  icon: Schema.String,
  desktop_entry: Schema.String,
});
const toNotification = (entry: typeof Entry.Type): Notification => ({
  id: entry.id,
  app: entry.app_name,
  summary: entry.summary,
  body: entry.body,
  urgency: urgencies[entry.urgency] ?? 'normal',
  actions: Array.from({ length: Math.floor(entry.actions.length / 2) }, (_, index) => ({
    key: entry.actions[index * 2] ?? '',
    label: entry.actions[index * 2 + 1] ?? '',
  })),
  icon: entry.icon,
  desktopEntry: entry.desktop_entry,
});

/**
 * Desktop notifications of the Noctalia shell: the standard freedesktop
 * interface plus Noctalia's `GetNotifications` and its IPC for Do Not Disturb.
 */
export class Notifications extends Context.Service<
  Notifications,
  {
    readonly list: Effect.Effect<ReadonlyArray<Notification>, DbusError>;
    /** Active notifications, re-read whenever one is posted or closed. */
    readonly active: Stream.Stream<ReadonlyArray<Notification>, DbusError>;
    readonly notify: (notification: NewNotification) => Effect.Effect<number, DbusError>;
    readonly dismiss: (id: number) => Effect.Effect<void, DbusError>;
    readonly invoke: (id: number, action: string) => Effect.Effect<void, DbusError>;
    readonly dismissAll: Effect.Effect<void, CommandError>;
    readonly clearHistory: Effect.Effect<void, CommandError>;
    readonly doNotDisturb: Effect.Effect<boolean, CommandError>;
    /** Do Not Disturb has no change notification; this polls it every two seconds. */
    readonly watchDoNotDisturb: Stream.Stream<boolean, CommandError>;
    readonly setDoNotDisturb: (enabled: boolean) => Effect.Effect<void, CommandError>;
  }
>()('@systemcontrol/linux/notifications/Notifications') {
  static readonly layerWithoutDependencies = Layer.effect(
    Notifications,
    Effect.gen(function* () {
      const dbus = yield* Dbus;
      const command = yield* Command;
      const noctalia = (...args: ReadonlyArray<string>) =>
        command.run('noctalia', ['msg', ...args]);

      const list = dbus.call(server, 'GetNotifications').pipe(
        Effect.flatMap(decode(Schema.Tuple([Schema.Array(Schema.Unknown)]), 'GetNotifications')),
        Effect.flatMap(([entries]) =>
          Effect.forEach(entries, (entry) =>
            decode(Entry, 'GetNotifications')(unwrapDict(entry)).pipe(Effect.map(toNotification)),
          ),
        ),
      );
      const changes = Stream.merge(
        dbus
          .monitor(`type='method_call',interface='${server.interface}',member='Notify'`)
          .pipe(Stream.debounce('150 millis')),
        dbus.signals({ ...server, member: 'NotificationClosed' }),
      );
      const active = Stream.concat(Stream.succeed(undefined), changes).pipe(
        Stream.mapEffect(() => list),
      );

      const notify = (notification: NewNotification) =>
        dbus
          .call(server, 'Notify', 'susssasa{sv}i', [
            notification.app ?? 'systemcontrol',
            0,
            '',
            notification.summary,
            notification.body ?? '',
            0,
            1,
            'urgency',
            'y',
            urgencies.indexOf(notification.urgency ?? 'normal'),
            notification.timeoutMs ?? -1,
          ])
          .pipe(
            Effect.flatMap(decode(Schema.Tuple([Schema.Number]), 'Notify')),
            Effect.map(([id]) => id),
          );

      const doNotDisturb = noctalia('notification-dnd-status').pipe(
        Effect.map((output) => output.trim() === 'on'),
      );
      return Notifications.of({
        list,
        active,
        notify,
        dismiss: (id) => dbus.call(server, 'CloseNotification', 'u', [id]).pipe(Effect.asVoid),
        invoke: (id, action) =>
          dbus.call(server, 'InvokeAction', 'us', [id, action]).pipe(Effect.asVoid),
        dismissAll: noctalia('notification-clear-active').pipe(Effect.asVoid),
        clearHistory: noctalia('notification-clear-history').pipe(Effect.asVoid),
        doNotDisturb,
        watchDoNotDisturb: Stream.fromEffectSchedule(
          doNotDisturb,
          Schedule.spaced('2 seconds'),
        ).pipe(Stream.changes),
        setDoNotDisturb: (enabled) =>
          noctalia('notification-dnd-set', enabled ? 'on' : 'off').pipe(Effect.asVoid),
      });
    }),
  );
  static readonly layer = Notifications.layerWithoutDependencies.pipe(
    Layer.provide(Dbus.layerWithoutCommand),
    Layer.provideMerge(Command.layer),
  );
}
