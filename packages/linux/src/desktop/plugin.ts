import * as Action from '@systemcontrol/core/contract/Action.ts';
import type { Face } from '@systemcontrol/core/contract/Face.ts';
import * as Plugin from '@systemcontrol/core/contract/Plugin.ts';
import * as Preset from '@systemcontrol/core/contract/Preset.ts';
import * as Source from '@systemcontrol/core/contract/Source.ts';
import { Effect, Schema, Stream } from 'effect';
import { Base64 } from 'effect/encoding';
import { IntegrationError } from '../errors.ts';
import * as State from '../state.ts';
import { Desktop, statusOf, Target, type Application, type Window } from './desktop.ts';
import { DesktopIcons } from './icons.ts';

const AppState = Schema.Struct({
  name: Schema.NullOr(Schema.String),
  installed: Schema.Boolean,
  running: Schema.Boolean,
  windows: Schema.Int,
  icon: Schema.NullOr(Schema.String),
});
const InstalledApp = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  icon: Schema.NullOr(Schema.String),
});
const WindowInfo = Schema.Struct({
  id: Schema.Int,
  appId: Schema.NullOr(Schema.String),
  title: Schema.String,
  focused: Schema.Boolean,
});
const ActiveWindow = Schema.Struct({
  ...WindowInfo.fields,
  application: Schema.NullOr(Schema.String),
  icon: Schema.NullOr(Schema.String),
});

const withImage = (face: Face, image: string | null): Face => (image ? { ...face, image } : face);
const AppSource = Source.make('desktop.app', {
  title: 'Application',
  description: 'Whether an application is installed and has open windows.',
  input: Target,
  value: AppState,
  icon: 'app-window',
  present: (app, { applications }) =>
    withImage(
      {
        title: app.name ?? applications[0],
        value: app.running ? 'Open' : app.installed ? 'Closed' : 'Not installed',
        tone: app.running ? 'positive' : app.installed ? 'neutral' : 'warning',
      },
      app.icon,
    ),
});
const Apps = Source.make('desktop.apps', {
  title: 'Installed applications',
  description: 'Desktop applications that can be opened, with their desktop ID.',
  value: Schema.Array(InstalledApp),
  icon: 'layout-grid',
  present: (apps) => ({ icon: 'layout-grid', title: 'Applications', value: String(apps.length) }),
});
const Windows = Source.make('desktop.windows', {
  title: 'Windows',
  description: 'Open windows of the niri session.',
  value: Schema.Array(WindowInfo),
  icon: 'app-window',
  present: (windows) => ({ icon: 'app-window', title: 'Windows', value: String(windows.length) }),
});
const Active = Source.make('desktop.active-window', {
  title: 'Active window',
  description: 'Title, application and icon of the focused window.',
  value: Schema.NullOr(ActiveWindow),
  icon: 'app-window',
  present: (window) =>
    window
      ? withImage(
          { title: window.application ?? window.appId ?? 'Window', value: window.title },
          window.icon,
        )
      : { icon: 'app-window', title: 'Active window', value: 'None' },
});

const OpenApp = Action.make('desktop.open-app', {
  title: 'Open app',
  description:
    'Focuses the application window when it is open, or launches the first installed application.',
  input: Target,
  output: Schema.Literals(['focused', 'launched']),
  error: IntegrationError,
  icon: 'app-window',
  feedback: (target) => Source.ref(AppSource, target),
});

/** An app's key: opens or focuses it, and shows whether it runs. */
const AppKey = Preset.make('desktop.app-key', {
  title: 'App',
  description: 'Opens an application, or focuses its window when it is open.',
  icon: 'app-window',
  surface: 'key',
  config: Target,
  tile: (target) => ({
    tap: { action: 'desktop.open-app', input: target },
    show: { operation: 'desktop.app', input: target },
  }),
});

export const plugin = Plugin.make('desktop', {
  title: 'Desktop',
  description:
    'Installed applications and niri windows: open or focus apps, follow the active window.',
  icon: 'app-window',
  actions: [OpenApp],
  sources: [AppSource, Apps, Windows, Active],
  presets: [AppKey],
});

const windowInfo = (window: Window) => ({
  id: window.id,
  appId: window.app_id,
  title: window.title ?? '',
  focused: window.is_focused ?? false,
});
const owner = (applications: ReadonlyArray<Application>, appId: string | null) => {
  const identity = appId?.toLowerCase();
  return identity
    ? applications.find((app) =>
        [app.id.replace(/\.desktop$/, ''), app.windowClass].some(
          (name) => name?.toLowerCase() === identity,
        ),
      )
    : undefined;
};

export const layer = plugin.toLayer(
  Effect.gen(function* () {
    const desktop = yield* Desktop;
    const icons = yield* DesktopIcons;
    const windows = State.values(desktop.observe);
    const image = (name: string | undefined) =>
      name === undefined
        ? Effect.succeed(null)
        : Effect.map(icons.resolve(name), (icon) =>
            icon ? `data:${icon.contentType};base64,${Base64.encode(icon.bytes)}` : null,
          );
    return {
      'desktop.open-app': (target) => desktop.open(target),
      'desktop.app': (target) =>
        windows.pipe(
          Stream.map((open) => statusOf(desktop.applications, open, target)),
          Stream.mapEffect((status) =>
            Effect.map(image(status.application?.icon), (icon) => ({
              name: status.application?.name ?? null,
              installed: status.application !== null,
              running: status.running,
              windows: status.windows.length,
              icon,
            })),
          ),
        ),
      'desktop.apps': () =>
        Stream.make(
          desktop.applications.map((app) => ({
            id: app.id,
            name: app.name,
            icon: app.icon ?? null,
          })),
        ),
      'desktop.windows': () => windows.pipe(Stream.map((open) => open.map(windowInfo))),
      'desktop.active-window': () =>
        windows.pipe(
          Stream.map((open) => open.find((window) => window.is_focused) ?? null),
          Stream.changesWith((a, b) => a?.id === b?.id && a?.title === b?.title),
          Stream.mapEffect((window) => {
            if (window === null) return Effect.succeed(null);
            const application = owner(desktop.applications, window.app_id);
            return Effect.map(image(application?.icon), (icon) => ({
              ...windowInfo(window),
              application: application?.name ?? null,
              icon,
            }));
          }),
        ),
    };
  }),
);
