import * as Action from '@systemcontrol/core/contract/Action.ts';
import * as Plugin from '@systemcontrol/core/contract/Plugin.ts';
import * as Source from '@systemcontrol/core/contract/Source.ts';
import { Effect, Schema, Stream } from 'effect';
import { CommandError } from '../process/command.ts';
import { Connection, Network, Status } from './network.ts';

const ConnectionInput = Schema.Struct({ connection: Schema.String });
const find = (connections: ReadonlyArray<Connection>, reference: string) =>
  connections.find((candidate) => candidate.name === reference || candidate.uuid === reference) ??
  null;

const StatusSource = Source.make('network.status', {
  title: 'Network',
  description: 'Overall connectivity and the connection holding the default route.',
  value: Status,
  icon: 'network',
  present: ({ connectivity, primary }) => ({
    icon: connectivity === 'full' ? 'network' : 'wifi-off',
    title: primary ?? 'Network',
    value: connectivity === 'full' ? 'Online' : connectivity === 'none' ? 'Offline' : connectivity,
    tone: connectivity === 'full' ? 'positive' : connectivity === 'none' ? 'danger' : 'warning',
  }),
});
const ConnectionsSource = Source.make('network.connections', {
  title: 'Connections',
  description: 'Saved NetworkManager connections and whether they are active.',
  value: Schema.Array(Connection),
  icon: 'list',
});
const ConnectionSource = Source.make('network.connection', {
  title: 'Connection',
  description: 'One saved connection by name or UUID.',
  input: ConnectionInput,
  value: Schema.NullOr(Connection),
  icon: 'ethernet-port',
  present: (connection, input) => ({
    icon:
      connection?.type === '802-11-wireless'
        ? 'wifi'
        : connection?.type === 'vpn'
          ? 'shield'
          : 'ethernet-port',
    title: connection?.name ?? input.connection,
    value: connection === null ? 'Unknown' : connection.active ? 'Connected' : 'Disconnected',
    tone: connection?.active ? 'positive' : 'neutral',
  }),
});

const connectionAction = <const Id extends string>(
  id: Id,
  title: string,
  description: string,
  icon: string,
  danger: Action.Danger,
) =>
  Action.make(`network.${id}`, {
    title,
    description,
    input: ConnectionInput,
    error: CommandError,
    danger,
    icon,
    feedback: (input) => Source.ref(ConnectionSource, input),
  });
const Up = connectionAction(
  'up',
  'Connect',
  'Activates a saved connection (name or UUID).',
  'plug',
  'none',
);
const Down = connectionAction(
  'down',
  'Disconnect',
  'Deactivates a connection (name or UUID).',
  'unplug',
  'confirm',
);
const Toggle = connectionAction(
  'toggle',
  'Toggle connection',
  'Deactivates the connection when active, activates it otherwise.',
  'ethernet-port',
  'confirm',
);
const SetWifi = Action.make('network.set-wifi', {
  title: 'Wi-Fi',
  description: 'Turns the Wi-Fi radio on or off.',
  input: Schema.Struct({ enabled: Schema.Boolean }),
  error: CommandError,
  icon: 'wifi',
  feedback: () => Source.ref(StatusSource, {}),
});

export const plugin = Plugin.make('network', {
  title: 'Network',
  description: 'NetworkManager connectivity, connections and Wi-Fi.',
  icon: 'network',
  actions: [Up, Down, Toggle, SetWifi],
  sources: [StatusSource, ConnectionsSource, ConnectionSource],
});

export const layer = plugin.toLayer(
  Effect.gen(function* () {
    const network = yield* Network;
    return {
      'network.up': ({ connection }) => network.up(connection),
      'network.down': ({ connection }) => network.down(connection),
      'network.toggle': ({ connection }) =>
        Effect.flatMap(network.connections, (connections) =>
          find(connections, connection)?.active ? network.down(connection) : network.up(connection),
        ),
      'network.set-wifi': ({ enabled }) => network.setWifi(enabled),
      'network.status': () => network.status,
      'network.connections': () => network.watchConnections,
      'network.connection': ({ connection }) =>
        network.watchConnections.pipe(Stream.map((connections) => find(connections, connection))),
    };
  }),
);
