import { Context, Duration, Effect, Layer, Schema, Stream } from 'effect';
import { ChildProcess, ChildProcessSpawner } from 'effect/process';

export class CommandError extends Schema.TaggedError<CommandError>()('CommandError', {
  command: Schema.String,
  exitCode: Schema.optional(Schema.Number),
  message: Schema.String,
}) {}

const failure = (command: string, message: string, exitCode?: number) =>
  new CommandError({ command, message, ...(exitCode === undefined ? {} : { exitCode }) });

export interface RunOptions {
  readonly timeout?: Duration.Input;
  /** Working directory; the caller's when omitted. */
  readonly cwd?: string;
}

export const Output = Schema.Struct({
  exitCode: Schema.Number,
  stdout: Schema.String,
  stderr: Schema.String,
});
export type Output = typeof Output.Type;

/** The single process boundary of the system integrations; tests replace it with a fake. */
export class Command extends Context.Service<
  Command,
  {
    /** Exit code and complete output, whatever the exit code. */
    readonly exec: (
      command: string,
      args: ReadonlyArray<string>,
      options?: RunOptions,
    ) => Effect.Effect<Output, CommandError>;
    /** Stdout of a command that must exit with 0. */
    readonly run: (
      command: string,
      args: ReadonlyArray<string>,
      options?: RunOptions,
    ) => Effect.Effect<string, CommandError>;
    /** Stdout lines of a long-running process, which is killed when consumption stops. */
    readonly lines: (
      command: string,
      args: ReadonlyArray<string>,
    ) => Stream.Stream<string, CommandError>;
  }
>()('@systemcontrol/linux/process/Command') {
  static readonly layer = Layer.effect(
    Command,
    Effect.gen(function* () {
      const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
      const exec = (command: string, args: ReadonlyArray<string>, options: RunOptions = {}) =>
        Effect.scoped(
          Effect.gen(function* () {
            const handle = yield* spawner.spawn(
              ChildProcess.make(command, args, {
                stdin: 'ignore',
                ...(options.cwd === undefined ? {} : { cwd: options.cwd }),
              }),
            );
            const [stdout, stderr, exitCode] = yield* Effect.all(
              [
                Stream.mkString(Stream.decodeText(handle.stdout)),
                Stream.mkString(Stream.decodeText(handle.stderr)),
                handle.exitCode,
              ],
              { concurrency: 'unbounded' },
            );
            return { exitCode, stdout, stderr } satisfies Output;
          }),
        ).pipe(
          Effect.timeoutOrElse({
            duration: options.timeout ?? '10 seconds',
            orElse: () => Effect.fail(failure(command, 'timed out')),
          }),
          Effect.catchTag('PlatformError', (cause) => Effect.fail(failure(command, cause.message))),
        );
      const run = (command: string, args: ReadonlyArray<string>, options?: RunOptions) =>
        Effect.flatMap(exec(command, args, options), ({ exitCode, stdout, stderr }) =>
          exitCode === 0
            ? Effect.succeed(stdout)
            : Effect.fail(
                failure(command, stderr.trim().slice(-600) || `exited with ${exitCode}`, exitCode),
              ),
        );
      const lines = (command: string, args: ReadonlyArray<string>) =>
        Stream.unwrap(
          Effect.map(
            spawner.spawn(ChildProcess.make(command, args, { stdin: 'ignore' })),
            (handle) =>
              Stream.splitLines(Stream.decodeText(handle.stdout)).pipe(
                Stream.concat(
                  Stream.fromEffectDrain(
                    Effect.flatMap(handle.exitCode, (code) =>
                      code === 0
                        ? Effect.void
                        : Effect.flatMap(Stream.mkString(Stream.decodeText(handle.stderr)), (err) =>
                            Effect.fail(
                              failure(
                                command,
                                err.trim().slice(-600) || `exited with ${code}`,
                                code,
                              ),
                            ),
                          ),
                    ),
                  ),
                ),
              ),
          ),
        ).pipe(
          Stream.mapError((cause) =>
            cause._tag === 'CommandError' ? cause : failure(command, cause.message),
          ),
        );
      return Command.of({ exec, run, lines });
    }),
  );
}
