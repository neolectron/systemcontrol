import { Context, Effect, Layer, Schedule, Schema, Stream } from 'effect';
import { Command, CommandError } from '../process/command.ts';

export const ShellStatus = Schema.Struct({
  barVisible: Schema.Boolean,
  panelOpen: Schema.Boolean,
  activePanelId: Schema.NullOr(Schema.String),
  locked: Schema.Boolean,
});
export type ShellStatus = typeof ShellStatus.Type;

export const NightLight = Schema.Struct({
  /** The schedule is active. */
  enabled: Schema.Boolean,
  /** Forced on regardless of the schedule. */
  forced: Schema.Boolean,
});
export type NightLight = typeof NightLight.Type;

export const ScreenshotKind = Schema.Literals(['region', 'window', 'fullscreen']);
export type ScreenshotKind = typeof ScreenshotKind.Type;

export const WallpaperStep = Schema.Literals(['next', 'previous', 'random']);
export type WallpaperStep = typeof WallpaperStep.Type;

const decodeStatus = Schema.decodeUnknownEffect(Schema.fromJsonString(ShellStatus));

const invalid = (cause: { readonly message: string }) =>
  new CommandError({ command: 'noctalia', message: cause.message });

/** `key = value` lines, as printed by `noctalia msg config-get <table>`. */
export const parseTable = (output: string): Readonly<Record<string, string>> =>
  Object.fromEntries(
    output
      .split('\n')
      .map((line) => line.split(' = '))
      .filter((pair): pair is [string, string] => pair.length === 2)
      .map(([key, value]) => [key.trim(), value.trim().replace(/^'(.*)'$/, '$1')]),
  );

/** The shell publishes no change events: watched state is re-read every two seconds while observed. */
export const poll = <A, E>(read: Effect.Effect<A, E>) =>
  Stream.fromEffectSchedule(read, Schedule.spaced('2 seconds'));

/**
 * The Noctalia shell through its IPC (`noctalia msg`).
 */
export class Noctalia extends Context.Service<
  Noctalia,
  {
    readonly msg: (...args: ReadonlyArray<string>) => Effect.Effect<string, CommandError>;
    readonly status: Effect.Effect<ShellStatus, CommandError>;
    readonly nightLight: Effect.Effect<NightLight, CommandError>;
    readonly wallpaper: Effect.Effect<string, CommandError>;
  }
>()('@systemcontrol/linux/noctalia/Noctalia') {
  static readonly layerWithoutDependencies = Layer.effect(
    Noctalia,
    Effect.gen(function* () {
      const command = yield* Command;
      const msg = (...args: ReadonlyArray<string>) => command.run('noctalia', ['msg', ...args]);
      return Noctalia.of({
        msg,
        status: msg('status').pipe(Effect.flatMap(decodeStatus), Effect.mapError(invalid)),
        nightLight: msg('config-get', 'nightlight').pipe(
          Effect.map(parseTable),
          Effect.map(({ enabled, force }) => ({
            enabled: enabled === 'true',
            forced: force === 'true',
          })),
        ),
        wallpaper: msg('wallpaper-get').pipe(Effect.map((output) => output.trim())),
      });
    }),
  );
  static readonly layer = Noctalia.layerWithoutDependencies.pipe(Layer.provide(Command.layer));
}
