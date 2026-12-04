import * as Json from '@systemcontrol/core/contract/Json.ts';
import { Registry } from '@systemcontrol/core/registry/Registry.ts';
import { Context, Effect, Layer, Queue, Stream } from 'effect';
import { Dbus } from '../dbus/dbus.ts';
import { Command, CommandError, type Output } from '../process/command.ts';

export type Invocation = readonly [command: string, ...args: ReadonlyArray<string>];

/**
 * A scripted process boundary: `exec`/`run` reply per invocation (stdout, a full
 * Output or a failure), `lines` streams from test-owned queues.
 */
export const makeCommand = (
  reply: (invocation: Invocation) => string | Output | CommandError | undefined = () => '',
) =>
  Effect.sync(() => {
    const runs: Array<Invocation> = [];
    const streams: Array<{
      readonly invocation: Invocation;
      readonly queue: Queue.Queue<string, CommandError>;
    }> = [];
    const exec = (command: string, args: ReadonlyArray<string>) =>
      Effect.suspend((): Effect.Effect<Output, CommandError> => {
        const invocation: Invocation = [command, ...args];
        runs.push(invocation);
        const result = reply(invocation);
        if (result === undefined)
          return Effect.fail(
            new CommandError({ command, message: `unexpected ${invocation.join(' ')}` }),
          );
        if (result instanceof CommandError) return Effect.fail(result);
        return Effect.succeed(
          typeof result === 'string' ? { exitCode: 0, stdout: result, stderr: '' } : result,
        );
      });
    const layer = Layer.succeed(
      Command,
      Command.of({
        exec,
        run: (command, args) =>
          Effect.flatMap(exec(command, args), (output) =>
            output.exitCode === 0
              ? Effect.succeed(output.stdout)
              : Effect.fail(
                  new CommandError({ command, exitCode: output.exitCode, message: output.stderr }),
                ),
          ),
        lines: (command, args) =>
          Stream.unwrap(
            Effect.map(Queue.make<string, CommandError>(), (queue) => {
              streams.push({ invocation: [command, ...args], queue });
              return Stream.fromQueue(queue);
            }),
          ),
      }),
    );
    /** Emits on the latest stream whose invocation has every fragment, once a consumer started it. */
    const emit = (line: string, ...fragments: ReadonlyArray<string>) => {
      const attempt = (remaining: number): Effect.Effect<void> =>
        Effect.suspend(() => {
          const stream = streams.findLast(({ invocation }) =>
            fragments.every((fragment) => invocation.includes(fragment)),
          );
          if (stream !== undefined) return Queue.offer(stream.queue, line).pipe(Effect.asVoid);
          return remaining === 0
            ? Effect.die(`no stream for ${fragments.join(' ')}`)
            : Effect.andThen(Effect.yieldNow, attempt(remaining - 1));
        });
      return attempt(1000);
    };
    return { layer, runs, streams, emit };
  });

export const json = (type: string, data: unknown) => Json.stringify({ type, data });

/** Builds a plugin Layer with its domain service over the scripted command, and returns the Registry. */
export const registryWith = <RIn, E1, E2>(
  plugin: Layer.Layer<never, E1, Registry | Command | RIn>,
  domain: Layer.Layer<RIn, E2, Command | Dbus>,
  command: Layer.Layer<Command>,
) =>
  Effect.map(
    Layer.build(
      plugin.pipe(
        Layer.provide(domain),
        Layer.provide(Dbus.layerWithoutCommand),
        Layer.provide(command),
        Layer.provideMerge(Registry.layer),
      ),
    ),
    Context.get(Registry),
  );

/** Lets forked consumers process pending elements, e.g. before a TestClock adjustment. */
export const settle = Effect.forEach(Array.from({ length: 100 }), () => Effect.yieldNow, {
  discard: true,
});

/**
 * An invocation that started an app in its own systemd scope: the unit name
 * and the app's own command line, or undefined for anything else.
 */
export const inScope = (invocation: Invocation | undefined) => {
  if (invocation?.[0] !== 'systemd-run') return undefined;
  const separator = invocation.indexOf('--');
  const options = invocation.slice(1, separator);
  if (
    !['--user', '--scope', '--collect', '--slice=app.slice'].every((flag) => options.includes(flag))
  )
    return undefined;
  return {
    unit: options.find((option) => option.startsWith('--unit='))?.slice('--unit='.length),
    argv: invocation.slice(separator + 1),
  };
};
