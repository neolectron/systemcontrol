import { Context, Effect, Layer, Schema, Stream } from 'effect';
import { Command, CommandError } from '../process/command.ts';

export const Container = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  image: Schema.String,
  /** `running`, `exited`, `restarting`, `paused`, `created`, `dead`. */
  state: Schema.String,
  /** Human status such as `Up 2 days`. */
  status: Schema.String,
  /** `healthy`, `unhealthy`, `starting` or `none`. */
  health: Schema.String,
  /** Compose project and service, when started by docker compose. */
  project: Schema.NullOr(Schema.String),
  service: Schema.NullOr(Schema.String),
});
export type Container = typeof Container.Type;

export const Verb = Schema.Literals(['start', 'stop', 'restart']);
export type Verb = typeof Verb.Type;

const Row = Schema.fromJsonString(
  Schema.Struct({
    ID: Schema.String,
    Names: Schema.String,
    Image: Schema.String,
    State: Schema.String,
    Status: Schema.String,
    HealthStatus: Schema.optional(Schema.String),
    Labels: Schema.String,
  }),
);
const decodeRow = Schema.decodeUnknownEffect(Row);

const labels = (text: string): ReadonlyMap<string, string> =>
  new Map(
    text
      .split(',')
      .filter((entry) => entry.includes('='))
      .map((entry) => [entry.slice(0, entry.indexOf('=')), entry.slice(entry.indexOf('=') + 1)]),
  );

const toContainers = (output: string) =>
  Effect.forEach(
    output.split('\n').filter((line) => line.trim() !== ''),
    (line) =>
      decodeRow(line).pipe(
        Effect.map((row): Container => {
          const tags = labels(row.Labels);
          return {
            id: row.ID.slice(0, 12),
            name: row.Names,
            image: row.Image,
            state: row.State,
            status: row.Status,
            health: row.HealthStatus ?? 'none',
            project: tags.get('com.docker.compose.project') ?? null,
            service: tags.get('com.docker.compose.service') ?? null,
          };
        }),
        Effect.mapError((cause) => new CommandError({ command: 'docker', message: cause.message })),
      ),
  );

/** Docker containers through the docker CLI; `docker events` drives updates, no polling. */
export class Docker extends Context.Service<
  Docker,
  {
    readonly containers: Effect.Effect<ReadonlyArray<Container>, CommandError>;
    /** Every container, then again after each container event. */
    readonly watch: Stream.Stream<ReadonlyArray<Container>, CommandError>;
    readonly control: (container: string, verb: Verb) => Effect.Effect<void, CommandError>;
  }
>()('@systemcontrol/linux/docker/Docker') {
  static readonly layerWithoutDependencies = Layer.effect(
    Docker,
    Effect.gen(function* () {
      const command = yield* Command;
      const containers = command
        .run('docker', ['ps', '--all', '--no-trunc', '--format', '{{json .}}'])
        .pipe(Effect.flatMap(toContainers));
      const watch = yield* Stream.concat(
        Stream.succeed(undefined),
        command
          .lines('docker', ['events', '--filter', 'type=container', '--format', '{{json .}}'])
          .pipe(Stream.debounce('250 millis')),
      ).pipe(
        Stream.mapEffect(() => containers),
        Stream.share({ capacity: 1, strategy: 'sliding', replay: 1 }),
      );
      return Docker.of({
        containers,
        watch,
        control: (container, verb) =>
          command.run('docker', [verb, container], { timeout: '60 seconds' }).pipe(Effect.asVoid),
      });
    }),
  );
  static readonly layer = Docker.layerWithoutDependencies.pipe(Layer.provide(Command.layer));
}
