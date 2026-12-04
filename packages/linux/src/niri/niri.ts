import { Context, Effect, Layer, Option, Schema, Stream } from 'effect';
import { Command, CommandError } from '../process/command.ts';

export const Workspace = Schema.Struct({
  id: Schema.Number,
  index: Schema.Number,
  name: Schema.NullOr(Schema.String),
  output: Schema.NullOr(Schema.String),
  active: Schema.Boolean,
  focused: Schema.Boolean,
  urgent: Schema.Boolean,
  activeWindowId: Schema.NullOr(Schema.Number),
});
export type Workspace = typeof Workspace.Type;

export const Window = Schema.Struct({
  id: Schema.Number,
  title: Schema.NullOr(Schema.String),
  appId: Schema.NullOr(Schema.String),
  pid: Schema.NullOr(Schema.Number),
  workspaceId: Schema.NullOr(Schema.Number),
  focused: Schema.Boolean,
  floating: Schema.Boolean,
  urgent: Schema.Boolean,
});
export type Window = typeof Window.Type;

export const Desktop = Schema.Struct({
  workspaces: Schema.Array(Workspace),
  windows: Schema.Array(Window),
  overview: Schema.Boolean,
  keyboardLayout: Schema.NullOr(Schema.String),
});
export type Desktop = typeof Desktop.Type;

const RawWorkspace = Schema.Struct({
  id: Schema.Number,
  idx: Schema.Number,
  name: Schema.NullOr(Schema.String),
  output: Schema.NullOr(Schema.String),
  is_active: Schema.Boolean,
  is_focused: Schema.Boolean,
  is_urgent: Schema.optional(Schema.Boolean),
  active_window_id: Schema.NullOr(Schema.Number),
});
const RawWindow = Schema.Struct({
  id: Schema.Number,
  title: Schema.NullOr(Schema.String),
  app_id: Schema.NullOr(Schema.String),
  pid: Schema.NullOr(Schema.Number),
  workspace_id: Schema.NullOr(Schema.Number),
  is_focused: Schema.Boolean,
  is_floating: Schema.optional(Schema.Boolean),
  is_urgent: Schema.optional(Schema.Boolean),
});
const toWorkspace = (raw: typeof RawWorkspace.Type): Workspace => ({
  id: raw.id,
  index: raw.idx,
  name: raw.name,
  output: raw.output,
  active: raw.is_active,
  focused: raw.is_focused,
  urgent: raw.is_urgent ?? false,
  activeWindowId: raw.active_window_id,
});
const toWindow = (raw: typeof RawWindow.Type): Window => ({
  id: raw.id,
  title: raw.title,
  appId: raw.app_id,
  pid: raw.pid,
  workspaceId: raw.workspace_id,
  focused: raw.is_focused,
  floating: raw.is_floating ?? false,
  urgent: raw.is_urgent ?? false,
});

export const Event = Schema.Union([
  Schema.Struct({ WorkspacesChanged: Schema.Struct({ workspaces: Schema.Array(RawWorkspace) }) }),
  Schema.Struct({
    WorkspaceActivated: Schema.Struct({ id: Schema.Number, focused: Schema.Boolean }),
  }),
  Schema.Struct({
    WorkspaceUrgencyChanged: Schema.Struct({ id: Schema.Number, urgent: Schema.Boolean }),
  }),
  Schema.Struct({
    WorkspaceActiveWindowChanged: Schema.Struct({
      workspace_id: Schema.Number,
      active_window_id: Schema.NullOr(Schema.Number),
    }),
  }),
  Schema.Struct({ WindowsChanged: Schema.Struct({ windows: Schema.Array(RawWindow) }) }),
  Schema.Struct({ WindowOpenedOrChanged: Schema.Struct({ window: RawWindow }) }),
  Schema.Struct({ WindowClosed: Schema.Struct({ id: Schema.Number }) }),
  Schema.Struct({ WindowFocusChanged: Schema.Struct({ id: Schema.NullOr(Schema.Number) }) }),
  Schema.Struct({
    WindowUrgencyChanged: Schema.Struct({ id: Schema.Number, urgent: Schema.Boolean }),
  }),
  Schema.Struct({
    KeyboardLayoutsChanged: Schema.Struct({
      keyboard_layouts: Schema.Struct({
        names: Schema.Array(Schema.String),
        current_idx: Schema.Number,
      }),
    }),
  }),
  Schema.Struct({ KeyboardLayoutSwitched: Schema.Struct({ idx: Schema.Number }) }),
  Schema.Struct({ OverviewOpenedOrClosed: Schema.Struct({ is_open: Schema.Boolean }) }),
]);
export type Event = typeof Event.Type;
const decodeEvent = Schema.decodeUnknownOption(Schema.fromJsonString(Event));

export const State = Schema.Struct({
  desktop: Desktop,
  layouts: Schema.Array(Schema.String),
  /** Both initial snapshots (workspaces and windows) were received. */
  ready: Schema.Struct({ workspaces: Schema.Boolean, windows: Schema.Boolean }),
});
export type State = typeof State.Type;
export const initial: State = {
  desktop: { workspaces: [], windows: [], overview: false, keyboardLayout: null },
  layouts: [],
  ready: { workspaces: false, windows: false },
};

/** Folds niri's event stream into the desktop state, as niri-ipc's EventStreamState does. */
export const reduce = (state: State, event: Event): State => {
  const { desktop } = state;
  const withWorkspaces = (workspaces: ReadonlyArray<Workspace>) => ({
    ...state,
    desktop: { ...desktop, workspaces },
  });
  const withWindows = (windows: ReadonlyArray<Window>) => ({
    ...state,
    desktop: { ...desktop, windows },
  });
  if ('WorkspacesChanged' in event)
    return {
      ...withWorkspaces(event.WorkspacesChanged.workspaces.map(toWorkspace)),
      ready: { ...state.ready, workspaces: true },
    };
  if ('WorkspaceActivated' in event) {
    const { id, focused } = event.WorkspaceActivated;
    const output = desktop.workspaces.find((workspace) => workspace.id === id)?.output;
    return withWorkspaces(
      desktop.workspaces.map((workspace) => ({
        ...workspace,
        active: workspace.output === output ? workspace.id === id : workspace.active,
        focused: focused ? workspace.id === id : workspace.focused,
      })),
    );
  }
  if ('WorkspaceUrgencyChanged' in event) {
    const { id, urgent } = event.WorkspaceUrgencyChanged;
    return withWorkspaces(
      desktop.workspaces.map((workspace) =>
        workspace.id === id ? { ...workspace, urgent } : workspace,
      ),
    );
  }
  if ('WorkspaceActiveWindowChanged' in event) {
    const { workspace_id, active_window_id } = event.WorkspaceActiveWindowChanged;
    return withWorkspaces(
      desktop.workspaces.map((workspace) =>
        workspace.id === workspace_id
          ? { ...workspace, activeWindowId: active_window_id }
          : workspace,
      ),
    );
  }
  if ('WindowsChanged' in event)
    return {
      ...withWindows(event.WindowsChanged.windows.map(toWindow)),
      ready: { ...state.ready, windows: true },
    };
  if ('WindowOpenedOrChanged' in event) {
    const window = toWindow(event.WindowOpenedOrChanged.window);
    const others = desktop.windows
      .filter((candidate) => candidate.id !== window.id)
      .map((candidate) => (window.focused ? { ...candidate, focused: false } : candidate));
    const index = desktop.windows.findIndex((candidate) => candidate.id === window.id);
    return withWindows(index === -1 ? [...others, window] : others.toSpliced(index, 0, window));
  }
  if ('WindowClosed' in event)
    return withWindows(desktop.windows.filter((window) => window.id !== event.WindowClosed.id));
  if ('WindowFocusChanged' in event)
    return withWindows(
      desktop.windows.map((window) => ({
        ...window,
        focused: window.id === event.WindowFocusChanged.id,
      })),
    );
  if ('WindowUrgencyChanged' in event) {
    const { id, urgent } = event.WindowUrgencyChanged;
    return withWindows(
      desktop.windows.map((window) => (window.id === id ? { ...window, urgent } : window)),
    );
  }
  if ('KeyboardLayoutsChanged' in event) {
    const { names, current_idx } = event.KeyboardLayoutsChanged.keyboard_layouts;
    return {
      ...state,
      layouts: names,
      desktop: { ...desktop, keyboardLayout: names[current_idx] ?? null },
    };
  }
  if ('KeyboardLayoutSwitched' in event)
    return {
      ...state,
      desktop: {
        ...desktop,
        keyboardLayout: state.layouts[event.KeyboardLayoutSwitched.idx] ?? null,
      },
    };
  return { ...state, desktop: { ...desktop, overview: event.OverviewOpenedOrClosed.is_open } };
};

/** The niri compositor: one shared event stream for every observer, actions through `niri msg action`. */
export class Niri extends Context.Service<
  Niri,
  {
    /** Desktop state after niri's initial snapshot, then after every compositor event. */
    readonly desktop: Stream.Stream<Desktop, CommandError>;
    readonly action: (
      name: string,
      ...args: ReadonlyArray<string>
    ) => Effect.Effect<void, CommandError>;
  }
>()('@systemcontrol/linux/niri/Niri') {
  static readonly layerWithoutDependencies = Layer.effect(
    Niri,
    Effect.gen(function* () {
      const command = yield* Command;
      const desktop = yield* command.lines('niri', ['msg', '--json', 'event-stream']).pipe(
        Stream.map((line) => decodeEvent(line)),
        Stream.filter(Option.isSome),
        Stream.map((event) => event.value),
        Stream.scan(() => initial, reduce),
        Stream.filter((state) => state.ready.workspaces && state.ready.windows),
        Stream.map((state) => state.desktop),
        Stream.share({ capacity: 1, strategy: 'sliding', replay: 1 }),
      );
      return Niri.of({
        desktop,
        action: (name, ...args) =>
          command.run('niri', ['msg', 'action', name, ...args]).pipe(Effect.asVoid),
      });
    }),
  );
  static readonly layer = Niri.layerWithoutDependencies.pipe(Layer.provide(Command.layer));
}
