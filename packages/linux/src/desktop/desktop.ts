import { Config, Context, Effect, FileSystem, Layer, Path, Result, Schema, Stream } from 'effect';
import { ChildProcess, ChildProcessSpawner } from 'effect/process';
import { IntegrationError } from '../errors.ts';
import { inOwnScope } from '../process/app-scope.ts';
import * as State from '../state.ts';

/** An installed application, from its desktop entry. */
export const Application = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  file: Schema.String,
  windowClass: Schema.optionalKey(Schema.String),
  icon: Schema.optionalKey(Schema.String),
});
export type Application = typeof Application.Type;
/** An app to launch or focus: its desktop entries in order of preference, and its windows. */
export const Target = Schema.Struct({
  applications: Schema.NonEmptyArray(Schema.String).annotate({
    description:
      'Desktop IDs in order of preference, e.g. ["spotifast.desktop", "spotify.desktop"].',
  }),
  windows: Schema.optionalKey(
    Schema.Array(Schema.String).annotate({
      description: 'Extra window app IDs that belong to the app.',
    }),
  ),
});
export type Target = typeof Target.Type;
/** A window as the compositor lists it. */
export const Window = Schema.Struct({
  id: Schema.Number,
  app_id: Schema.NullOr(Schema.String),
  is_focused: Schema.optionalKey(Schema.Boolean),
  title: Schema.optionalKey(Schema.String),
});
export type Window = typeof Window.Type;
export const Status = Schema.Struct({
  application: Schema.NullOr(Application),
  windows: Schema.Array(Window),
  running: Schema.Boolean,
});
export type Status = typeof Status.Type;

/** XDG precedence and stable desktop IDs; discovery never launches anything. */
export const discover = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const home = yield* Config.String('HOME');
  const dataHome = yield* Config.String('XDG_DATA_HOME').pipe(
    Config.withDefault(path.join(home, '.local/share')),
  );
  const dataDirs = yield* Config.String('XDG_DATA_DIRS').pipe(
    Config.withDefault('/usr/local/share:/usr/share'),
  );
  const seen = new Set<string>();
  const entries: Application[] = [];
  for (const root of [dataHome, ...dataDirs.split(':')]) {
    const directory = path.join(root, 'applications');
    const files = yield* fs.readDirectory(directory).pipe(Effect.catch(() => Effect.succeed([])));
    for (const id of files.filter((file) => file.endsWith('.desktop')).toSorted()) {
      if (seen.has(id)) continue;
      seen.add(id);
      const file = path.join(directory, id);
      const text = yield* fs.readFileString(file).pipe(Effect.catch(() => Effect.succeed('')));
      const section = text.split('[Desktop Entry]')[1]?.split(/\n\[/)[0] ?? '';
      const properties = Object.fromEntries(
        section.split('\n').flatMap((line) => {
          const at = line.indexOf('=');
          return at > 0 ? [[line.slice(0, at).trim(), line.slice(at + 1).trim()]] : [];
        }),
      );
      if (
        properties.Type !== 'Application' ||
        properties.Hidden === 'true' ||
        properties.NoDisplay === 'true' ||
        !properties.Exec
      )
        continue;
      const name = properties['Name[fr]'] ?? properties.Name;
      if (name)
        entries.push({
          id,
          name,
          file,
          ...(properties.StartupWMClass ? { windowClass: properties.StartupWMClass } : {}),
          ...(properties.Icon ? { icon: properties.Icon } : {}),
        });
    }
  }
  return entries.toSorted((a, b) => a.name.localeCompare(b.name));
});

/** Replace this boundary for a different desktop or for deterministic tests. */
export class DesktopBackend extends Context.Service<
  DesktopBackend,
  {
    readonly applications: Effect.Effect<ReadonlyArray<Application>, IntegrationError>;
    readonly windows: Effect.Effect<ReadonlyArray<Window>, IntegrationError>;
    readonly launch: (application: Application) => Effect.Effect<void, IntegrationError>;
    readonly focus: (window: Window) => Effect.Effect<void, IntegrationError>;
  }
>()('@systemcontrol/linux/DesktopBackend') {
  static readonly layer = Layer.effect(
    DesktopBackend,
    Effect.gen(function* () {
      const processes = yield* ChildProcessSpawner.ChildProcessSpawner;
      const platform = yield* Effect.context<FileSystem.FileSystem | Path.Path>();
      const run = (command: string, args: ReadonlyArray<string>, launch = false) =>
        Effect.scoped(
          Effect.gen(function* () {
            const handle = yield* processes.spawn(
              ChildProcess.make(command, args, {
                stdin: 'ignore',
                ...(launch ? { stdout: 'ignore' as const, stderr: 'ignore' as const } : {}),
              }),
            );
            // A launched GUI belongs to the user, not the service's resource scope.
            if (launch) yield* Effect.asVoid(handle.unref);
            const [out, err, code] = yield* Effect.all(
              [
                Stream.mkString(Stream.decodeText(handle.stdout)),
                Stream.mkString(Stream.decodeText(handle.stderr)),
                handle.exitCode,
              ],
              { concurrency: 'unbounded' },
            );
            if (code !== 0)
              return yield* new IntegrationError({
                message: `${command}: ${err.trim() || `exit code ${code}`}`,
              });
            return out;
          }),
        ).pipe(
          Effect.timeout('3 seconds'),
          Effect.mapError((error) =>
            error instanceof IntegrationError
              ? error
              : new IntegrationError({ message: `${command} is not available.` }),
          ),
        );
      return {
        applications: discover.pipe(
          Effect.provideContext(platform),
          Effect.mapError(() => new IntegrationError({ message: 'Could not list applications.' })),
        ),
        windows: run('niri', ['msg', '--json', 'windows']).pipe(
          Effect.flatMap(
            Schema.decodeUnknownEffect(
              Schema.fromJsonString(
                Schema.Array(
                  Schema.Struct({
                    id: Schema.Int,
                    app_id: Schema.NullOr(Schema.String),
                    is_focused: Schema.optionalKey(Schema.Boolean),
                    title: Schema.optionalKey(Schema.String),
                  }),
                ),
              ),
            ),
          ),
          Effect.mapError(() => new IntegrationError({ message: 'Could not read niri windows.' })),
        ),
        // In a scope of its own, so restarting the service doesn't close it.
        launch: (application: Application) =>
          Effect.flatMap(inOwnScope(application.id, ['gio', 'launch', application.file]), (args) =>
            run('systemd-run', args, true),
          ).pipe(Effect.asVoid),
        focus: (window: Window) =>
          run('niri', ['msg', 'action', 'focus-window', '--id', String(window.id)]).pipe(
            Effect.asVoid,
          ),
      };
    }),
  );
}

/** Where a target stands: its preferred installed application and its open windows. */
export const statusOf = (
  applications: ReadonlyArray<Application>,
  windows: ReadonlyArray<Window>,
  target: Target,
): Status => {
  const application =
    target.applications
      .map((id) => applications.find((app) => app.id === id))
      .find((app) => !!app) ?? null;
  const names = new Set(
    [
      ...(target.windows ?? []),
      ...applications
        .filter((app) => target.applications.includes(app.id))
        .map((app) => app.windowClass ?? app.id.replace(/\.desktop$/, '')),
    ].map((name) => name.toLowerCase()),
  );
  const open = windows.filter((window) => window.app_id && names.has(window.app_id.toLowerCase()));
  return { application, windows: open, running: open.length > 0 };
};

export const make = Effect.gen(function* () {
  const backend = yield* DesktopBackend;
  const applications = yield* backend.applications;
  const store = yield* State.polling(
    backend.windows,
    '1 second',
    new IntegrationError({ message: 'Windows unavailable.' }),
  );
  const status = (target: Target) =>
    Effect.map(store.state, (windows) => statusOf(applications, windows, target));
  return {
    applications,
    snapshot: store.snapshot,
    observe: store.observe,
    /** Window-manager focus, independent from application launch/running state. */
    focused: store.state.pipe(
      Effect.map((windows) => windows.find((window) => window.is_focused) ?? null),
    ),
    focusChanges: store.observe.pipe(
      Stream.map((state) =>
        Result.map(state, (windows) => windows.find((window) => window.is_focused) ?? null),
      ),
    ),
    status,
    refresh: store.refresh,
    open: (target: Target) =>
      store.guard(
        Effect.gen(function* () {
          // Re-read at invocation so a cached tile cannot create a duplicate window.
          yield* store.refresh;
          const current = yield* status(target);
          const window = current.windows[0];
          if (window) yield* backend.focus(window);
          else if (current.application) yield* backend.launch(current.application);
          else
            return yield* new IntegrationError({
              message: `Not installed: ${target.applications.join(', ')}.`,
            });
          return window ? ('focused' as const) : ('launched' as const);
        }),
      ),
  };
});
export type Controller = Effect.Success<typeof make>;
export class Desktop extends Context.Service<Desktop, Controller>()(
  '@systemcontrol/linux/Desktop',
) {
  static readonly serviceLayer = Layer.effect(Desktop, make);
  static readonly layer = Desktop.serviceLayer.pipe(Layer.provide(DesktopBackend.layer));
}
