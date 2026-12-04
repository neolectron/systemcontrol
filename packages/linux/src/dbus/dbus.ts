import { Context, Duration, Effect, Layer, RcMap, Schema, Stream } from 'effect';
import { Command } from '../process/command.ts';

export const Bus = Schema.Literals(['system', 'session']);
export type Bus = typeof Bus.Type;

/** An object's interface on a bus. */
export const ObjectRef = Schema.Struct({
  bus: Bus,
  service: Schema.String,
  path: Schema.String,
  interface: Schema.String,
});
export type ObjectRef = typeof ObjectRef.Type;

export const SignalMatch = Schema.Struct({
  bus: Bus,
  /** Omitted to accept the signal from any sender. */
  service: Schema.optionalKey(Schema.String),
  path: Schema.String,
  interface: Schema.String,
  member: Schema.String,
});
export type SignalMatch = typeof SignalMatch.Type;

export type Properties = Readonly<Record<string, unknown>>;
export type Argument = string | number | boolean;

export interface CallOptions {
  /** Lets polkit ask the session's authentication agent, e.g. for system unit control. */
  readonly interactive?: boolean;
  readonly timeout?: Duration.Input;
}

export class DbusError extends Schema.TaggedError<DbusError>()('DbusError', {
  operation: Schema.String,
  message: Schema.String,
}) {}

const Message = Schema.fromJsonString(Schema.Struct({ type: Schema.String, data: Schema.Unknown }));
const decodeMessage = Schema.decodeUnknownEffect(Message);

const isVariant = (value: unknown): value is { readonly type: string; readonly data: unknown } =>
  typeof value === 'object' && value !== null && 'type' in value && 'data' in value;

/** busctl encodes `a{sv}` values as `{ type, data }` variants; keep only the data. */
export const unwrapDict = (value: unknown): Properties =>
  typeof value === 'object' && value !== null
    ? Object.fromEntries(
        Object.entries(value).map(([key, item]) => [key, isVariant(item) ? item.data : item]),
      )
    : {};

export const decode =
  <S extends Schema.Top & { readonly DecodingServices: never }>(schema: S, operation: string) =>
  (value: unknown): Effect.Effect<S['Type'], DbusError> =>
    Schema.decodeUnknownEffect(schema)(value).pipe(
      Effect.mapError((cause) => new DbusError({ operation, message: cause.message })),
    );

const busFlag = (bus: Bus) => (bus === 'session' ? '--user' : '--system');
const parse = (operation: string) => (output: string) =>
  decodeMessage(output).pipe(
    Effect.map((message) => message.data),
    Effect.mapError((cause) => new DbusError({ operation, message: cause.message })),
  );

/** A message `busctl monitor` saw: its kind, member and arguments. */
export const Monitored = Schema.Struct({
  kind: Schema.String,
  member: Schema.String,
  body: Schema.Array(Schema.Unknown),
});
export type Monitored = typeof Monitored.Type;
const MonitoredMessage = Schema.fromJsonString(
  Schema.Struct({
    type: Schema.String,
    member: Schema.optional(Schema.String),
    payload: Schema.optional(Schema.Struct({ data: Schema.Array(Schema.Unknown) })),
  }),
);

const propertiesInterface = 'org.freedesktop.DBus.Properties';
const PropertiesChanged = Schema.Tuple([
  Schema.String,
  Schema.Record(Schema.String, Schema.Unknown),
  Schema.Array(Schema.String),
]);

/** Shared D-Bus access over `busctl --json`; signal watches are multiplexed per match. */
export class Dbus extends Context.Service<
  Dbus,
  {
    readonly call: (
      target: ObjectRef,
      method: string,
      signature?: string,
      args?: ReadonlyArray<Argument>,
      options?: CallOptions,
    ) => Effect.Effect<ReadonlyArray<unknown>, DbusError>;
    readonly get: (target: ObjectRef, property: string) => Effect.Effect<unknown, DbusError>;
    readonly getAll: (target: ObjectRef) => Effect.Effect<Properties, DbusError>;
    readonly set: (
      target: ObjectRef,
      property: string,
      signature: string,
      value: Argument,
      options?: CallOptions,
    ) => Effect.Effect<void, DbusError>;
    /** Signal payloads, as long as the stream is consumed. */
    readonly signals: (match: SignalMatch) => Stream.Stream<ReadonlyArray<unknown>, DbusError>;
    /**
     * Session bus traffic matching a D-Bus match rule, e.g. method calls that
     * have no signal. The system bus refuses monitoring to normal users.
     */
    readonly monitor: (match: string) => Stream.Stream<Monitored, DbusError>;
    /** Current properties of an interface, then every change, without polling. */
    readonly properties: (target: ObjectRef) => Stream.Stream<Properties, DbusError>;
  }
>()('@systemcontrol/linux/dbus/Dbus') {
  static readonly layerWithoutCommand = Layer.effect(
    Dbus,
    Effect.gen(function* () {
      const command = yield* Command;
      const run = (
        operation: string,
        bus: Bus,
        args: ReadonlyArray<string>,
        options: CallOptions = {},
      ) =>
        command
          .run(
            'busctl',
            [
              busFlag(bus),
              '--json=short',
              ...(options.interactive ? ['--allow-interactive-authorization=yes'] : []),
              ...args,
            ],
            { timeout: options.timeout ?? (options.interactive ? '2 minutes' : '10 seconds') },
          )
          .pipe(Effect.mapError((cause) => new DbusError({ operation, message: cause.message })));

      const call = (
        target: ObjectRef,
        method: string,
        signature = '',
        args: ReadonlyArray<Argument> = [],
        options?: CallOptions,
      ) => {
        const operation = `${target.interface}.${method}`;
        return run(
          operation,
          target.bus,
          [
            'call',
            target.service,
            target.path,
            target.interface,
            method,
            ...(signature ? [signature, ...args.map(String)] : []),
          ],
          options,
        ).pipe(
          Effect.flatMap((output) =>
            output.trim() === ''
              ? Effect.succeed([])
              : Effect.flatMap(
                  parse(operation)(output),
                  decode(Schema.Array(Schema.Unknown), operation),
                ),
          ),
        );
      };
      const get = (target: ObjectRef, property: string) => {
        const operation = `${target.interface}.${property}`;
        return run(operation, target.bus, [
          'get-property',
          target.service,
          target.path,
          target.interface,
          property,
        ]).pipe(Effect.flatMap(parse(operation)));
      };
      const getAll = (target: ObjectRef) =>
        call({ ...target, interface: propertiesInterface }, 'GetAll', 's', [target.interface]).pipe(
          Effect.map(([properties]) => unwrapDict(properties)),
        );
      const set = (
        target: ObjectRef,
        property: string,
        signature: string,
        value: Argument,
        options?: CallOptions,
      ) =>
        run(
          `${target.interface}.${property}`,
          target.bus,
          [
            'set-property',
            target.service,
            target.path,
            target.interface,
            property,
            signature,
            String(value),
          ],
          options,
        ).pipe(Effect.asVoid);

      const processes = yield* RcMap.make({
        lookup: (argv: string) =>
          Stream.share(
            command
              .lines('busctl', argv.split('\0'))
              .pipe(Stream.filter((line) => line.trim() !== '')),
            { capacity: 'unbounded' },
          ),
      });
      const busctlLines = (operation: string, args: ReadonlyArray<string>) =>
        Stream.unwrap(RcMap.get(processes, args.join('\0'))).pipe(
          Stream.mapError((cause) => new DbusError({ operation, message: cause.message })),
        );
      const signals = (match: SignalMatch) => {
        const operation = `${match.interface}.${match.member}`;
        return busctlLines(operation, [
          busFlag(match.bus),
          '--json=short',
          '--limit-messages=infinity',
          'wait',
          ...(match.service === undefined ? [] : [match.service]),
          match.path,
          match.interface,
          match.member,
        ]).pipe(
          Stream.mapEffect((line) =>
            Effect.flatMap(parse(operation)(line), decode(Schema.Array(Schema.Unknown), operation)),
          ),
        );
      };
      const monitor = (match: string) =>
        busctlLines('monitor', ['--user', '--json=short', 'monitor', `--match=${match}`]).pipe(
          Stream.mapEffect((line) =>
            Schema.decodeUnknownEffect(MonitoredMessage)(line).pipe(
              Effect.map((message): Monitored => ({
                kind: message.type,
                member: message.member ?? '',
                body: message.payload?.data ?? [],
              })),
              Effect.mapError(
                (cause) => new DbusError({ operation: 'monitor', message: cause.message }),
              ),
            ),
          ),
        );

      type Event =
        | { readonly _tag: 'Snapshot'; readonly properties: Properties }
        | { readonly _tag: 'Changed'; readonly changed: Properties; readonly invalidated: boolean };
      const watchProperties = (target: ObjectRef) =>
        Stream.merge(
          Stream.fromEffect(getAll(target)).pipe(
            Stream.map((properties): Event => ({ _tag: 'Snapshot', properties })),
          ),
          signals({ ...target, interface: propertiesInterface, member: 'PropertiesChanged' }).pipe(
            Stream.mapEffect(decode(PropertiesChanged, 'PropertiesChanged')),
            Stream.filter(([name]) => name === target.interface),
            Stream.map(([, changed, invalidated]): Event => ({
              _tag: 'Changed',
              changed: unwrapDict(changed),
              invalidated: invalidated.length > 0,
            })),
          ),
        ).pipe(
          Stream.mapAccumEffect(
            (): Properties | undefined => undefined,
            (state, event) =>
              event._tag === 'Snapshot'
                ? Effect.succeed([event.properties, [event.properties]] as const)
                : state === undefined
                  ? Effect.succeed([state, []] as const)
                  : event.invalidated
                    ? Effect.map(getAll(target), (fresh) => [fresh, [fresh]] as const)
                    : Effect.succeed([
                        { ...state, ...event.changed },
                        [{ ...state, ...event.changed }],
                      ] as const),
          ),
        );

      return Dbus.of({ call, get, getAll, set, signals, monitor, properties: watchProperties });
    }),
  );
  static readonly layer = Dbus.layerWithoutCommand.pipe(Layer.provide(Command.layer));
}
