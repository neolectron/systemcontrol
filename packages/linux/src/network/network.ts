import { Context, Effect, Layer, Schema, Stream } from 'effect';
import { Dbus, DbusError, decode, type ObjectRef } from '../dbus/dbus.ts';
import { Command, CommandError } from '../process/command.ts';

export const Connectivity = Schema.Literals(['unknown', 'none', 'portal', 'limited', 'full']);
export const NetworkState = Schema.Literals([
  'unknown',
  'asleep',
  'disconnected',
  'disconnecting',
  'connecting',
  'local',
  'site',
  'global',
]);

export const Status = Schema.Struct({
  state: NetworkState,
  connectivity: Connectivity,
  /** Name of the connection holding the default route. */
  primary: Schema.NullOr(Schema.String),
  networking: Schema.Boolean,
  wifi: Schema.Boolean,
});
export type Status = typeof Status.Type;

export const Connection = Schema.Struct({
  name: Schema.String,
  uuid: Schema.String,
  type: Schema.String,
  active: Schema.Boolean,
  device: Schema.NullOr(Schema.String),
});
export type Connection = typeof Connection.Type;

const manager: ObjectRef = {
  bus: 'system',
  service: 'org.freedesktop.NetworkManager',
  path: '/org/freedesktop/NetworkManager',
  interface: 'org.freedesktop.NetworkManager',
};
const states: Readonly<Record<number, typeof NetworkState.Type>> = {
  10: 'asleep',
  20: 'disconnected',
  30: 'disconnecting',
  40: 'connecting',
  50: 'local',
  60: 'site',
  70: 'global',
};
const connectivities = ['unknown', 'none', 'portal', 'limited', 'full'] as const;
const ManagerProperties = Schema.Struct({
  State: Schema.Number,
  Connectivity: Schema.Number,
  PrimaryConnection: Schema.String,
  NetworkingEnabled: Schema.Boolean,
  WirelessEnabled: Schema.Boolean,
});

/** `nmcli --terse` fields are `:`-separated with `\:` and `\\` escapes. */
export const terseFields = (line: string): ReadonlyArray<string> => {
  const fields: Array<string> = [];
  let field = '';
  for (let index = 0; index < line.length; index++) {
    const char = line.charAt(index);
    if (char === '\\') field += line.charAt(++index);
    else if (char === ':') {
      fields.push(field);
      field = '';
    } else field += char;
  }
  return [...fields, field];
};

const toConnections = (output: string): ReadonlyArray<Connection> =>
  output
    .split('\n')
    .filter((line) => line !== '')
    .map((line) => {
      const [name = '', uuid = '', type = '', active = '', device = ''] = terseFields(line);
      return { name, uuid, type, active: active === 'yes', device: device === '' ? null : device };
    });

/** NetworkManager: state through D-Bus change signals, connection profiles through nmcli. */
export class Network extends Context.Service<
  Network,
  {
    readonly status: Stream.Stream<Status, DbusError>;
    readonly connections: Effect.Effect<ReadonlyArray<Connection>, CommandError>;
    /** Saved connections, re-read whenever NetworkManager's state changes. */
    readonly watchConnections: Stream.Stream<ReadonlyArray<Connection>, DbusError | CommandError>;
    readonly up: (connection: string) => Effect.Effect<void, CommandError>;
    readonly down: (connection: string) => Effect.Effect<void, CommandError>;
    readonly setWifi: (enabled: boolean) => Effect.Effect<void, CommandError>;
  }
>()('@systemcontrol/linux/network/Network') {
  static readonly layerWithoutDependencies = Layer.effect(
    Network,
    Effect.gen(function* () {
      const dbus = yield* Dbus;
      const command = yield* Command;
      const nmcli = (...args: ReadonlyArray<string>) =>
        command.run('nmcli', args, { timeout: '30 seconds' });

      const connectionName = (path: string) =>
        path === '/'
          ? Effect.succeed(null)
          : dbus
              .get({ ...manager, path, interface: `${manager.interface}.Connection.Active` }, 'Id')
              .pipe(Effect.flatMap(decode(Schema.String, 'ActiveConnection.Id')));
      const managerProperties = dbus.properties(manager);
      const status = managerProperties.pipe(
        Stream.mapEffect(decode(ManagerProperties, 'NetworkManager')),
        Stream.mapEffect((properties) =>
          Effect.map(connectionName(properties.PrimaryConnection), (primary): Status => ({
            state: states[properties.State] ?? 'unknown',
            connectivity: connectivities[properties.Connectivity] ?? 'unknown',
            primary,
            networking: properties.NetworkingEnabled,
            wifi: properties.WirelessEnabled,
          })),
        ),
      );
      const connections = nmcli(
        '--terse',
        '--fields',
        'NAME,UUID,TYPE,ACTIVE,DEVICE',
        'connection',
        'show',
      ).pipe(Effect.map(toConnections));
      return Network.of({
        status,
        connections,
        watchConnections: managerProperties.pipe(Stream.mapEffect(() => connections)),
        up: (connection) => nmcli('connection', 'up', connection).pipe(Effect.asVoid),
        down: (connection) => nmcli('connection', 'down', connection).pipe(Effect.asVoid),
        setWifi: (enabled) => nmcli('radio', 'wifi', enabled ? 'on' : 'off').pipe(Effect.asVoid),
      });
    }),
  );
  static readonly layer = Network.layerWithoutDependencies.pipe(
    Layer.provide(Dbus.layerWithoutCommand),
    Layer.provideMerge(Command.layer),
  );
}
