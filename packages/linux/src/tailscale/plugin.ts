import * as Action from '@systemcontrol/core/contract/Action.ts';
import * as Plugin from '@systemcontrol/core/contract/Plugin.ts';
import * as Source from '@systemcontrol/core/contract/Source.ts';
import { Effect, Schema, Stream } from 'effect';
import { CommandError } from '../process/command.ts';
import { UnsupportedError } from '../unsupported.ts';
import { Peer, Status, Tailscale } from './tailscale.ts';

const PeerInput = Schema.Struct({ name: Schema.String });

const StatusSource = Source.make('tailscale.status', {
  title: 'Tailscale',
  description: 'Connection state, exit node and peers of this machine.',
  value: Status,
  icon: 'network',
  present: ({ backend, exitNode }) => ({
    icon: 'network',
    title: 'Tailscale',
    value: backend === 'Running' ? (exitNode === null ? 'Connected' : `Via ${exitNode}`) : backend,
    tone: backend === 'Running' ? (exitNode === null ? 'positive' : 'active') : 'neutral',
  }),
});
const PeerSource = Source.make('tailscale.peer', {
  title: 'Tailscale peer',
  description: 'Whether a peer of the tailnet is online.',
  input: PeerInput,
  value: Peer,
  icon: 'monitor-smartphone',
  present: (peer) => ({
    icon: 'monitor-smartphone',
    title: peer.name,
    value: peer.online ? 'Online' : 'Offline',
    tone: peer.online ? 'positive' : 'neutral',
  }),
});

const feedback = () => Source.ref(StatusSource, {});
const Up = Action.make('tailscale.up', {
  title: 'Connect',
  description: 'Connects this machine to the tailnet.',
  error: CommandError,
  icon: 'plug',
  feedback,
});
const Down = Action.make('tailscale.down', {
  title: 'Disconnect',
  description: 'Disconnects this machine from the tailnet, including remote access to it.',
  error: CommandError,
  danger: 'confirm',
  icon: 'unplug',
  feedback,
});
const Toggle = Action.make('tailscale.toggle', {
  title: 'Toggle Tailscale',
  description: 'Disconnects when connected, connects otherwise.',
  error: CommandError,
  danger: 'confirm',
  icon: 'network',
  feedback,
});
const SetExitNode = Action.make('tailscale.set-exit-node', {
  title: 'Exit node',
  description: 'Routes internet traffic through a peer, or directly when peer is null.',
  input: Schema.Struct({ peer: Schema.NullOr(Schema.String) }),
  error: Schema.Union([CommandError, UnsupportedError]),
  icon: 'globe',
  feedback,
});

export const plugin = Plugin.make('tailscale', {
  title: 'Tailscale',
  description: 'Tailnet connection, exit node and peer presence.',
  icon: 'network',
  actions: [Up, Down, Toggle, SetExitNode],
  sources: [StatusSource, PeerSource],
});

export const layer = plugin.toLayer(
  Effect.gen(function* () {
    const tailscale = yield* Tailscale;
    return {
      'tailscale.up': () => tailscale.up,
      'tailscale.down': () => tailscale.down,
      'tailscale.toggle': () =>
        Effect.flatMap(tailscale.status, ({ backend }) =>
          backend === 'Running' ? tailscale.down : tailscale.up,
        ),
      'tailscale.set-exit-node': Effect.fn('tailscale.set-exit-node')(function* ({ peer }) {
        if (peer !== null) {
          const { peers } = yield* tailscale.status;
          if (!peers.some((candidate) => candidate.exitNodeOption && candidate.name === peer))
            return yield* new UnsupportedError({ message: `${peer} does not offer an exit node.` });
        }
        yield* tailscale.setExitNode(peer);
      }),
      'tailscale.status': () => tailscale.watch,
      'tailscale.peer': ({ name }) =>
        tailscale.watch.pipe(
          Stream.mapEffect(({ peers }) =>
            Effect.fromNullishOr(peers.find((peer) => peer.name === name)).pipe(
              Effect.mapError(() => new UnsupportedError({ message: `No peer named ${name}.` })),
            ),
          ),
        ),
    };
  }),
);
