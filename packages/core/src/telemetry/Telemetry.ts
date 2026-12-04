import { Duration, Effect, Layer, Metric, Option } from 'effect';
import { ChildProcess, ChildProcessSpawner } from 'effect/process';

/**
 * What systemcontrol reports about itself, wherever it runs: spans, metrics
 * and the names they share. Exporting them is the executable's business
 * (OpenTelemetry over OTLP, configured by the standard `OTEL_*` variables);
 * without an exporter they cost next to nothing.
 */

/**
 * Runs `self` in a span named `name`, but only when it already runs inside
 * one: a `pactl` call made for a key press shows in that press's trace,
 * while the same call made by a poll every half second traces nothing.
 */
export const childSpan =
  (name: string, attributes: Record<string, unknown> = {}) =>
  <A, E, R>(self: Effect.Effect<A, E, R>): Effect.Effect<A, E, R> =>
    Effect.flatMap(Effect.option(Effect.currentParentSpan), (parent) =>
      Option.isSome(parent) ? Effect.withSpan(self, name, { attributes }) : self,
    );

/** Every action run: how many, and how it ended (`ok`, `failed`, `defect`, `interrupted`). */
export const invocations = Metric.counter('systemcontrol.invocations', {
  description: 'Actions run, by operation and outcome.',
  incremental: true,
});
export const invocationDuration = Metric.timer('systemcontrol.invocation.duration', {
  description: 'How long an action takes, by operation.',
});
/** Each new value a source gives, and each time it becomes unavailable. */
export const sourceUpdates = Metric.counter('systemcontrol.source.updates', {
  description: 'Values sources gave, by operation.',
  incremental: true,
});
export const sourceFailures = Metric.counter('systemcontrol.source.failures', {
  description: 'Times a source failed and was retried, by operation.',
  incremental: true,
});
/** Sources watched right now, each shared by everyone watching it. */
export const sourcesWatched = Metric.gauge('systemcontrol.sources.watched', {
  description: 'Sources currently watched.',
});
export const processes = Metric.counter('systemcontrol.processes', {
  description: 'Child processes started, by command.',
  incremental: true,
});

/** Records a duration on a timer, with attributes. */
export const time = (
  timer: Metric.Histogram<Duration.Duration>,
  started: number,
  ended: number,
  attributes: Record<string, string>,
) => Metric.update(Metric.withAttributes(timer, attributes), Duration.millis(ended - started));

/** A command's program, without its path: `/run/…/bin/pactl` is `pactl`. */
const program = (command: string) => command.slice(command.lastIndexOf('/') + 1);

/**
 * Child processes, counted, and each traced for its whole life when it is
 * started inside a span: the command, its arguments and how it exited.
 */
export const tracedProcesses = Layer.effect(
  ChildProcessSpawner.ChildProcessSpawner,
  Effect.gen(function* () {
    const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
    return ChildProcessSpawner.make((command) => {
      const standard = ChildProcess.isStandardCommand(command) ? command : undefined;
      const name = standard === undefined ? 'pipeline' : program(standard.command);
      const counted = Metric.update(Metric.withAttributes(processes, { command: name }), 1);
      return Effect.flatMap(Effect.option(Effect.currentParentSpan), (parent) =>
        Option.isNone(parent)
          ? Effect.andThen(counted, spawner.spawn(command))
          : Effect.gen(function* () {
              yield* counted;
              // The span ends when the process's scope closes, with its exit.
              const span = yield* Effect.makeSpanScoped(`exec ${name}`, {
                attributes: {
                  'process.command': name,
                  'process.command_args': standard?.args.map(String).join(' ') ?? '',
                },
              });
              return yield* spawner.spawn(command).pipe(Effect.withParentSpan(span));
            }),
      );
    });
  }),
);
