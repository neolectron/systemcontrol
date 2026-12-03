import { Context, Effect, Layer, Schema, Stream } from 'effect';
import { Command, CommandError } from '../process/command.ts';

export const Kind = Schema.Literals(['sink', 'source']);
export type Kind = typeof Kind.Type;

export const Device = Schema.Struct({
  name: Schema.String,
  description: Schema.String,
  muted: Schema.Boolean,
  /** Volume of the first channel in percent. */
  volume: Schema.Number,
});
export type Device = typeof Device.Type;

export const Devices = Schema.Struct({
  /** Name of the default device. */
  default: Schema.String,
  devices: Schema.Array(Device),
});
export type Devices = typeof Devices.Type;

const Rows = Schema.fromJsonString(
  Schema.Array(
    Schema.Struct({
      name: Schema.String,
      description: Schema.String,
      mute: Schema.Boolean,
      volume: Schema.Record(Schema.String, Schema.Struct({ value_percent: Schema.String })),
    }),
  ),
);
const decodeRows = Schema.decodeUnknownEffect(Rows);

/** Default output and input devices through PipeWire's PulseAudio server (`pactl`). */
export class Pipewire extends Context.Service<
  Pipewire,
  {
    /** Devices of a kind, monitors excluded, and the default one. */
    readonly devices: (kind: Kind) => Effect.Effect<Devices, CommandError>;
    /** Devices again after every sink, source or default change. */
    readonly watch: (kind: Kind) => Stream.Stream<Devices, CommandError>;
    readonly setDefault: (kind: Kind, name: string) => Effect.Effect<void, CommandError>;
    readonly setMuted: (kind: Kind, muted: boolean | 'toggle') => Effect.Effect<void, CommandError>;
  }
>()('@systemcontrol/linux/pipewire/Pipewire') {
  static readonly layerWithoutDependencies = Layer.effect(
    Pipewire,
    Effect.gen(function* () {
      const command = yield* Command;
      const pactl = (...args: ReadonlyArray<string>) => command.run('pactl', args);
      const devices = (kind: Kind) =>
        Effect.all(
          [
            pactl(`get-default-${kind}`),
            pactl('--format=json', 'list', `${kind}s`).pipe(
              Effect.flatMap(decodeRows),
              Effect.mapError((cause) =>
                cause._tag === 'CommandError'
                  ? cause
                  : new CommandError({ command: 'pactl', message: cause.message }),
              ),
            ),
          ],
          { concurrency: 'unbounded' },
        ).pipe(
          Effect.map(([name, rows]): Devices => ({
            default: name.trim(),
            devices: rows
              .filter((row) => !row.name.endsWith('.monitor'))
              .map((row) => ({
                name: row.name,
                description: row.description,
                muted: row.mute,
                volume: Number.parseInt(Object.values(row.volume)[0]?.value_percent ?? '0', 10),
              })),
          })),
        );
      const events = command.lines('pactl', ['subscribe']).pipe(
        Stream.filter((line) => / on (sink|source|server) /.test(line)),
        Stream.debounce('100 millis'),
      );
      return Pipewire.of({
        devices,
        watch: (kind) =>
          Stream.concat(Stream.succeed(undefined), events).pipe(
            Stream.mapEffect(() => devices(kind)),
          ),
        setDefault: (kind, name) => pactl(`set-default-${kind}`, name).pipe(Effect.asVoid),
        setMuted: (kind, muted) =>
          pactl(
            `set-${kind}-mute`,
            `@DEFAULT_${kind.toUpperCase()}@`,
            muted === 'toggle' ? 'toggle' : muted ? '1' : '0',
          ).pipe(Effect.asVoid),
      });
    }),
  );
  static readonly layer = Pipewire.layerWithoutDependencies.pipe(Layer.provide(Command.layer));
}
