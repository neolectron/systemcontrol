import { Context, Effect, Layer, Schedule, Schema, Stream } from 'effect';
import { Command, CommandError } from '../process/command.ts';

export const Peer = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  dnsName: Schema.String,
  ips: Schema.Array(Schema.String),
  os: Schema.String,
  online: Schema.Boolean,
  exitNode: Schema.Boolean,
  exitNodeOption: Schema.Boolean,
  lastSeen: Schema.NullOr(Schema.String),
});
export type Peer = typeof Peer.Type;

export const Status = Schema.Struct({
  /** `Running`, `Stopped`, `NeedsLogin`, `Starting`… */
  backend: Schema.String,
  self: Peer,
  peers: Schema.Array(Peer),
  /** Name of the peer currently used as exit node. */
  exitNode: Schema.NullOr(Schema.String),
});
export type Status = typeof Status.Type;

const RawPeer = Schema.Struct({
  ID: Schema.String,
  HostName: Schema.String,
  DNSName: Schema.String,
  TailscaleIPs: Schema.optional(Schema.NullOr(Schema.Array(Schema.String))),
  OS: Schema.String,
  Online: Schema.Boolean,
  ExitNode: Schema.Boolean,
  ExitNodeOption: Schema.Boolean,
  LastSeen: Schema.optional(Schema.String),
});
const RawStatus = Schema.fromJsonString(
  Schema.Struct({
    BackendState: Schema.String,
    Self: RawPeer,
    Peer: Schema.optional(Schema.NullOr(Schema.Record(Schema.String, RawPeer))),
  }),
);
const toPeer = (peer: typeof RawPeer.Type): Peer => ({
  id: peer.ID,
  name: peer.HostName,
  dnsName: peer.DNSName.replace(/\.$/, ''),
  ips: peer.TailscaleIPs ?? [],
  os: peer.OS,
  online: peer.Online,
  exitNode: peer.ExitNode,
  exitNodeOption: peer.ExitNodeOption,
  lastSeen: peer.LastSeen === undefined || peer.LastSeen.startsWith('0001-') ? null : peer.LastSeen,
});

/**
 * Tailscale through its CLI. The CLI has no change feed, so status is one
 * poll shared by every subscriber. Changing settings needs the user to be the
 * tailscaled operator (`tailscale set --operator=$USER`).
 */
export class Tailscale extends Context.Service<
  Tailscale,
  {
    readonly status: Effect.Effect<Status, CommandError>;
    readonly watch: Stream.Stream<Status, CommandError>;
    readonly up: Effect.Effect<void, CommandError>;
    readonly down: Effect.Effect<void, CommandError>;
    /** Routes traffic through a peer (name or IP), or stops using an exit node with null. */
    readonly setExitNode: (peer: string | null) => Effect.Effect<void, CommandError>;
  }
>()('@systemcontrol/linux/tailscale/Tailscale') {
  static readonly layerWithoutDependencies = Layer.effect(
    Tailscale,
    Effect.gen(function* () {
      const command = yield* Command;
      const tailscale = (...args: ReadonlyArray<string>) =>
        command.run('tailscale', args, { timeout: '20 seconds' });
      const status = tailscale('status', '--json').pipe(
        Effect.flatMap((output) =>
          Schema.decodeUnknownEffect(RawStatus)(output).pipe(
            Effect.mapError(
              (cause) => new CommandError({ command: 'tailscale', message: cause.message }),
            ),
          ),
        ),
        Effect.map((raw): Status => {
          const peers = Object.values(raw.Peer ?? {}).map(toPeer);
          return {
            backend: raw.BackendState,
            self: toPeer(raw.Self),
            peers,
            exitNode: peers.find((peer) => peer.exitNode)?.name ?? null,
          };
        }),
      );
      const watch = yield* Stream.fromEffectSchedule(status, Schedule.spaced('5 seconds')).pipe(
        Stream.share({ capacity: 1, strategy: 'sliding', replay: 1 }),
      );
      return Tailscale.of({
        status,
        watch,
        up: tailscale('up').pipe(Effect.asVoid),
        down: tailscale('down').pipe(Effect.asVoid),
        setExitNode: (peer) => tailscale('set', `--exit-node=${peer ?? ''}`).pipe(Effect.asVoid),
      });
    }),
  );
  static readonly layer = Tailscale.layerWithoutDependencies.pipe(Layer.provide(Command.layer));
}
