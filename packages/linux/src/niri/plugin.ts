import * as Action from '@systemcontrol/core/contract/Action.ts';
import * as Plugin from '@systemcontrol/core/contract/Plugin.ts';
import * as Source from '@systemcontrol/core/contract/Source.ts';
import { Effect, Schema, Stream } from 'effect';
import { CommandError } from '../process/command.ts';
import { UnsupportedError } from '../unsupported.ts';
import { Niri, Window, Workspace, type Desktop } from './niri.ts';

export const WorkspaceTile = Schema.Struct({ ...Workspace.fields, windows: Schema.Number });
const WorkspaceRef = Schema.Struct({ output: Schema.String, index: Schema.Int });
const WindowId = Schema.Struct({ id: Schema.Int });

const tile = (desktop: Desktop, output: string, index: number) => {
  const workspace = desktop.workspaces.find(
    (candidate) => candidate.output === output && candidate.index === index,
  );
  return workspace === undefined
    ? null
    : {
        ...workspace,
        windows: desktop.windows.filter((window) => window.workspaceId === workspace.id).length,
      };
};

const WorkspacesSource = Source.make('niri.workspaces', {
  title: 'Workspaces',
  description: 'Every workspace of every output.',
  value: Schema.Array(Workspace),
  icon: 'layout-grid',
});
const WorkspaceSource = Source.make('niri.workspace', {
  title: 'Workspace',
  description: 'One workspace by output and index: focus, urgency and window count.',
  input: WorkspaceRef,
  value: Schema.NullOr(WorkspaceTile),
  icon: 'square',
  present: (workspace, { index }) => ({
    icon: 'square',
    title: workspace?.name ?? String(index),
    value: workspace === null ? '' : `${workspace.windows}`,
    tone:
      workspace === null
        ? 'neutral'
        : workspace.urgent
          ? 'warning'
          : workspace.focused
            ? 'active'
            : workspace.active
              ? 'positive'
              : 'neutral',
  }),
});
const WindowsSource = Source.make('niri.windows', {
  title: 'Windows',
  description: 'Every open window.',
  value: Schema.Array(Window),
  icon: 'app-window',
});
const FocusedWindowSource = Source.make('niri.focused-window', {
  title: 'Focused window',
  description: 'The window with keyboard focus, if any.',
  value: Schema.NullOr(Window),
  icon: 'app-window',
  present: (window) => ({
    icon: 'app-window',
    title: window?.appId ?? 'Desktop',
    value: window?.title ?? '',
  }),
});

const FocusWorkspace = Action.make('niri.focus-workspace', {
  title: 'Focus workspace',
  description: 'Focuses a workspace by index on the focused output, or by name.',
  input: Schema.Struct({ reference: Schema.Union([Schema.Int, Schema.String]) }),
  error: CommandError,
  icon: 'square',
});
const FocusWindow = Action.make('niri.focus-window', {
  title: 'Focus window',
  description: 'Focuses a window by id.',
  input: WindowId,
  error: CommandError,
  icon: 'app-window',
});
const CloseWindow = Action.make('niri.close-window', {
  title: 'Close window',
  description: 'Closes the focused window, or a window by id.',
  input: Schema.Struct({ id: Schema.optionalKey(Schema.Int) }),
  error: CommandError,
  danger: 'confirm',
  icon: 'x',
  feedback: () => Source.ref(FocusedWindowSource, {}),
});
const Fullscreen = Action.make('niri.fullscreen-window', {
  title: 'Fullscreen',
  description: 'Toggles fullscreen on the focused window.',
  error: CommandError,
  icon: 'maximize',
  feedback: () => Source.ref(FocusedWindowSource, {}),
});
const ToggleFloating = Action.make('niri.toggle-floating', {
  title: 'Float window',
  description: 'Moves the focused window between the floating and tiling layouts.',
  error: CommandError,
  icon: 'picture-in-picture-2',
  feedback: () => Source.ref(FocusedWindowSource, {}),
});
const ToggleOverview = Action.make('niri.toggle-overview', {
  title: 'Overview',
  description: 'Opens or closes the workspace overview.',
  error: CommandError,
  icon: 'layout-grid',
});
const Screenshot = Action.make('niri.screenshot', {
  title: 'Screenshot',
  description: 'Takes an interactive, screen or window screenshot with niri.',
  input: Schema.Struct({ kind: Schema.Literals(['interactive', 'screen', 'window']) }),
  error: CommandError,
  icon: 'camera',
});
const PowerOffMonitors = Action.make('niri.power-off-monitors', {
  title: 'Monitors off',
  description: 'Powers off the monitors until the next input.',
  error: CommandError,
  icon: 'monitor-off',
});
const forbidden = new Set(['quit', 'spawn', 'spawn-sh']);
const RunAction = Action.make('niri.action', {
  title: 'Niri action',
  description:
    'Runs any `niri msg action`, e.g. move-column-left or focus-monitor-next; quit and spawn are refused.',
  input: Schema.Struct({
    name: Schema.String.check(Schema.isPattern(/^[a-z][a-z-]*$/)),
    args: Schema.Array(Schema.String),
  }),
  error: Schema.Union([CommandError, UnsupportedError]),
  icon: 'command',
});

export const plugin = Plugin.make('niri', {
  title: 'Windows',
  description: 'niri workspaces and windows: focus, layout, overview and screenshots.',
  icon: 'layout-grid',
  actions: [
    FocusWorkspace,
    FocusWindow,
    CloseWindow,
    Fullscreen,
    ToggleFloating,
    ToggleOverview,
    Screenshot,
    PowerOffMonitors,
    RunAction,
  ],
  sources: [WorkspacesSource, WorkspaceSource, WindowsSource, FocusedWindowSource],
});

export const layer = plugin.toLayer(
  Effect.gen(function* () {
    const niri = yield* Niri;
    return {
      'niri.focus-workspace': ({ reference }) => niri.action('focus-workspace', String(reference)),
      'niri.focus-window': ({ id }) => niri.action('focus-window', '--id', String(id)),
      'niri.close-window': ({ id }) =>
        niri.action('close-window', ...(id === undefined ? [] : ['--id', String(id)])),
      'niri.fullscreen-window': () => niri.action('fullscreen-window'),
      'niri.toggle-floating': () => niri.action('toggle-window-floating'),
      'niri.toggle-overview': () => niri.action('toggle-overview'),
      'niri.screenshot': ({ kind }) =>
        niri.action(kind === 'interactive' ? 'screenshot' : `screenshot-${kind}`),
      'niri.power-off-monitors': () => niri.action('power-off-monitors'),
      'niri.action': ({ name, args }) =>
        forbidden.has(name)
          ? Effect.fail(
              new UnsupportedError({ message: `niri action ${name} is not allowed here.` }),
            )
          : niri.action(name, ...args),
      'niri.workspaces': () => niri.desktop.pipe(Stream.map((desktop) => desktop.workspaces)),
      'niri.workspace': ({ output, index }) =>
        niri.desktop.pipe(Stream.map((desktop) => tile(desktop, output, index))),
      'niri.windows': () => niri.desktop.pipe(Stream.map((desktop) => desktop.windows)),
      'niri.focused-window': () =>
        niri.desktop.pipe(
          Stream.map((desktop) => desktop.windows.find((window) => window.focused) ?? null),
        ),
    };
  }),
);
