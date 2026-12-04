import * as Action from '@systemcontrol/core/contract/Action.ts';
import * as Plugin from '@systemcontrol/core/contract/Plugin.ts';
import * as Source from '@systemcontrol/core/contract/Source.ts';
import type { Face } from '@systemcontrol/core/contract/Face.ts';
import { Effect, Schema, Stream } from 'effect';
import { CommandError } from '../process/command.ts';
import { UnsupportedError } from '../unsupported.ts';
import { Container, Docker, type Verb } from './docker.ts';

const ContainerInput = Schema.Struct({ container: Schema.String });
const find = (containers: ReadonlyArray<Container>, reference: string) =>
  containers.find(
    (candidate) => candidate.name === reference || candidate.id.startsWith(reference),
  ) ?? null;
const tone = (container: Container): Face['tone'] =>
  container.state === 'running'
    ? container.health === 'unhealthy'
      ? 'warning'
      : 'positive'
    : container.state === 'restarting' || container.state === 'dead'
      ? 'danger'
      : 'neutral';

const ContainersSource = Source.make('docker.containers', {
  title: 'Containers',
  description: 'Docker containers, optionally only those of one compose project.',
  input: Schema.Struct({ project: Schema.optionalKey(Schema.String) }),
  value: Schema.Array(Container),
  icon: 'container',
  present: (containers, { project }) => {
    const running = containers.filter((container) => container.state === 'running').length;
    return {
      icon: 'container',
      title: project ?? 'Docker',
      value: `${running}/${containers.length}`,
      tone: containers.some((container) => tone(container) === 'danger')
        ? 'danger'
        : running === containers.length
          ? 'positive'
          : 'neutral',
    };
  },
});
const ContainerSource = Source.make('docker.container', {
  title: 'Container',
  description: 'One container by name or id prefix.',
  input: ContainerInput,
  value: Schema.NullOr(Container),
  icon: 'container',
  present: (container, input) => ({
    icon: 'container',
    title: container?.service ?? container?.name ?? input.container,
    value: container === null ? 'Missing' : container.status,
    tone: container === null ? 'neutral' : tone(container),
  }),
});

const control = <const Id extends Verb | 'toggle'>(
  verb: Id,
  title: string,
  description: string,
  icon: string,
  danger: Action.Danger,
) =>
  Action.make(`docker.${verb}`, {
    title,
    description,
    input: ContainerInput,
    error: Schema.Union([CommandError, UnsupportedError]),
    danger,
    icon,
    feedback: (input) => Source.ref(ContainerSource, input),
  });
const Start = control('start', 'Start container', 'Starts a container.', 'play', 'none');
const Stop = control('stop', 'Stop container', 'Stops a container.', 'square', 'confirm');
const Restart = control(
  'restart',
  'Restart container',
  'Restarts a container.',
  'refresh-cw',
  'confirm',
);
const Toggle = control(
  'toggle',
  'Start or stop container',
  'Stops the container when running, starts it otherwise.',
  'power',
  'confirm',
);

export const plugin = Plugin.make('docker', {
  title: 'Docker',
  description: 'Docker containers and compose projects: state and lifecycle.',
  icon: 'container',
  actions: [Start, Stop, Restart, Toggle],
  sources: [ContainersSource, ContainerSource],
});

export const layer = plugin.toLayer(
  Effect.gen(function* () {
    const docker = yield* Docker;
    const resolve = (reference: string) =>
      Effect.flatMap(docker.containers, (containers) =>
        Effect.fromNullishOr(find(containers, reference)).pipe(
          Effect.mapError(
            () => new UnsupportedError({ message: `No container named ${reference}.` }),
          ),
        ),
      );
    const run = (verb: Verb) => (input: typeof ContainerInput.Type) =>
      Effect.flatMap(resolve(input.container), (container) => docker.control(container.id, verb));
    return {
      'docker.start': run('start'),
      'docker.stop': run('stop'),
      'docker.restart': run('restart'),
      'docker.toggle': ({ container }) =>
        Effect.flatMap(resolve(container), (found) =>
          docker.control(found.id, found.state === 'running' ? 'stop' : 'start'),
        ),
      'docker.containers': ({ project }) =>
        docker.watch.pipe(
          Stream.map((containers) =>
            project === undefined
              ? containers
              : containers.filter((container) => container.project === project),
          ),
        ),
      'docker.container': ({ container }) =>
        docker.watch.pipe(Stream.map((containers) => find(containers, container))),
    };
  }),
);
