import * as Action from '@systemcontrol/core/contract/Action.ts';
import * as Plugin from '@systemcontrol/core/contract/Plugin.ts';
import * as Source from '@systemcontrol/core/contract/Source.ts';
import { Effect, Schema } from 'effect';
import { DbusError } from '../dbus/dbus.ts';
import { CommandError } from '../process/command.ts';
import { NewNotification, Notification, Notifications } from './notifications.ts';

const Id = Schema.Struct({ id: Schema.Int });

const Active = Source.make('notifications.active', {
  title: 'Notifications',
  description: 'Notifications currently shown or pending.',
  value: Schema.Array(Notification),
  icon: 'bell',
  present: (notifications) => ({
    icon: 'bell',
    title: notifications.at(-1)?.app ?? 'Notifications',
    value: String(notifications.length),
    tone: notifications.some((notification) => notification.urgency === 'critical')
      ? 'danger'
      : notifications.length > 0
        ? 'active'
        : 'neutral',
  }),
});
const DoNotDisturb = Source.make('notifications.dnd', {
  title: 'Do Not Disturb',
  description: 'Whether Do Not Disturb is on.',
  value: Schema.Boolean,
  icon: 'bell-off',
  present: (enabled) => ({
    icon: enabled ? 'bell-off' : 'bell',
    title: 'Do Not Disturb',
    value: enabled ? 'On' : 'Off',
    tone: enabled ? 'active' : 'neutral',
  }),
});

const Notify = Action.make('notifications.notify', {
  title: 'Send notification',
  description: 'Shows a desktop notification and returns its id.',
  input: NewNotification,
  output: Schema.Number,
  error: DbusError,
  icon: 'bell',
});
const Dismiss = Action.make('notifications.dismiss', {
  title: 'Dismiss notification',
  description: 'Closes one notification by id.',
  input: Id,
  error: DbusError,
  icon: 'x',
});
const Invoke = Action.make('notifications.invoke', {
  title: 'Open notification',
  description: 'Runs a notification action, "default" being what a click does.',
  input: Schema.Struct({ ...Id.fields, action: Schema.String }),
  error: DbusError,
  icon: 'mouse-pointer-click',
});
const DismissAll = Action.make('notifications.dismiss-all', {
  title: 'Dismiss all',
  description: 'Closes every notification on screen.',
  error: CommandError,
  icon: 'bell-minus',
  feedback: () => Source.ref(Active, {}),
});
const ClearHistory = Action.make('notifications.clear-history', {
  title: 'Clear history',
  description: 'Deletes the notification history.',
  error: CommandError,
  danger: 'confirm',
  icon: 'trash',
});
const SetDoNotDisturb = Action.make('notifications.set-dnd', {
  title: 'Do Not Disturb',
  description: 'Turns Do Not Disturb on or off.',
  input: Schema.Struct({ enabled: Schema.Boolean }),
  error: CommandError,
  icon: 'bell-off',
  feedback: () => Source.ref(DoNotDisturb, {}),
});
const ToggleDoNotDisturb = Action.make('notifications.toggle-dnd', {
  title: 'Toggle Do Not Disturb',
  description: 'Toggles Do Not Disturb and returns whether it is now on.',
  output: Schema.Boolean,
  error: CommandError,
  icon: 'bell-off',
  feedback: () => Source.ref(DoNotDisturb, {}),
});

export const plugin = Plugin.make('notifications', {
  title: 'Notifications',
  description: 'Desktop notifications and Do Not Disturb of the Noctalia shell.',
  icon: 'bell',
  actions: [Notify, Dismiss, Invoke, DismissAll, ClearHistory, SetDoNotDisturb, ToggleDoNotDisturb],
  sources: [Active, DoNotDisturb],
});

export const layer = plugin.toLayer(
  Effect.gen(function* () {
    const notifications = yield* Notifications;
    return {
      'notifications.notify': notifications.notify,
      'notifications.dismiss': ({ id }) => notifications.dismiss(id),
      'notifications.invoke': ({ id, action }) => notifications.invoke(id, action),
      'notifications.dismiss-all': () => notifications.dismissAll,
      'notifications.clear-history': () => notifications.clearHistory,
      'notifications.set-dnd': ({ enabled }) => notifications.setDoNotDisturb(enabled),
      'notifications.toggle-dnd': () =>
        Effect.flatMap(notifications.doNotDisturb, (enabled) =>
          notifications.setDoNotDisturb(!enabled).pipe(Effect.as(!enabled)),
        ),
      'notifications.active': () => notifications.active,
      'notifications.dnd': () => notifications.watchDoNotDisturb,
    };
  }),
);
