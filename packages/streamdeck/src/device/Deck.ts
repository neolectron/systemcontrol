import {
  Context,
  Deferred,
  Duration,
  Effect,
  Layer,
  PubSub,
  Schema,
  Semaphore,
  Stream,
  SubscriptionRef,
} from 'effect';
import {
  DeviceError,
  Driver,
  Layout,
  plusXl,
  type Connection,
  type Input,
  type Rgba,
} from './Device.ts';

export const Status = Schema.Union([
  Schema.TaggedStruct('Connected', { model: Schema.String, serial: Schema.String }),
  Schema.TaggedStruct('Disconnected', { reason: Schema.String }),
]);
export type Status = typeof Status.Type;

export interface Options {
  /** Pick one device when several are plugged in. */
  readonly path?: string | undefined;
  /** How often to look for the device while it is unplugged. */
  readonly scan?: Duration.Input | undefined;
}

/** A device read interrupted by a signal: transient, the deck is still there. */
export const interrupted = (error: DeviceError) =>
  /interrupted system call|EINTR/i.test(error.message);

/**
 * The Stream Deck, whether or not it is plugged in. It reconnects on its own;
 * while it is away, draws are dropped and `status` says why, so whoever draws
 * redraws everything on the next `Connected`.
 */
export class Deck extends Context.Service<
  Deck,
  {
    readonly layout: SubscriptionRef.SubscriptionRef<Layout>;
    readonly status: SubscriptionRef.SubscriptionRef<Status>;
    readonly input: Stream.Stream<Input>;
    readonly key: (index: number, image: Rgba) => Effect.Effect<void>;
    readonly lcd: (x: number, image: Rgba) => Effect.Effect<void>;
    readonly brightness: (percent: number) => Effect.Effect<void>;
  }
>()('@systemcontrol/streamdeck/Deck') {
  static readonly layer = (options: Options = {}) =>
    Layer.effect(
      Deck,
      Effect.gen(function* () {
        const driver = yield* Driver;
        const layout = yield* SubscriptionRef.make<Layout>(plusXl);
        const status = yield* SubscriptionRef.make<Status>({
          _tag: 'Disconnected',
          reason: 'Looking for a Stream Deck…',
        });
        const input = yield* PubSub.sliding<Input>(256);
        const lock = yield* Semaphore.make(1);
        let current:
          | { readonly connection: Connection; readonly lost: Deferred.Deferred<void, DeviceError> }
          | undefined;

        const write = (draw: (connection: Connection) => Effect.Effect<void, DeviceError>) =>
          Semaphore.withPermit(lock)(
            Effect.suspend(() => {
              const active = current;
              return active
                ? draw(active.connection).pipe(
                    Effect.catch((error) => Deferred.fail(active.lost, error)),
                    Effect.asVoid,
                  )
                : Effect.void;
            }),
          );

        const session = Effect.scoped(
          Effect.gen(function* () {
            const devices = yield* driver.list;
            const info = options.path
              ? devices.find((device) => device.path === options.path)
              : devices[0];
            if (!info) return;
            const lost = yield* Deferred.make<void, DeviceError>();
            const connection = yield* driver.open(info, {
              input: (event) => PubSub.publishUnsafe(input, event),
              failed: (error) => Deferred.doneUnsafe(lost, Effect.fail(error)),
            });
            const serial = yield* connection.serial;
            yield* Effect.acquireRelease(
              Effect.sync(() => {
                current = { connection, lost };
              }),
              () =>
                Semaphore.withPermit(lock)(
                  Effect.sync(() => {
                    current = undefined;
                  }),
                ),
            );
            yield* SubscriptionRef.set(layout, connection.info.layout);
            yield* SubscriptionRef.set(status, {
              _tag: 'Connected',
              model: connection.info.layout.model,
              serial,
            });
            yield* Deferred.await(lost);
          }),
        ).pipe(
          // A read a signal interrupted (EINTR, such as a child process exiting) isn't an
          // unplug: open the deck again at once, still connected as far as anyone sees.
          Effect.flatMap(() => Effect.succeed(false)),
          Effect.catch((error: DeviceError) =>
            interrupted(error)
              ? Effect.succeed(true)
              : SubscriptionRef.set(status, { _tag: 'Disconnected', reason: error.message }).pipe(
                  Effect.as(false),
                ),
          ),
        );
        yield* session.pipe(
          Effect.flatMap((again) =>
            again ? Effect.void : Effect.sleep(options.scan ?? '1 second'),
          ),
          Effect.forever,
          Effect.forkScoped,
        );
        return {
          layout,
          status,
          input: Stream.fromPubSub(input),
          key: (index, image) => write((connection) => connection.key(index, image)),
          lcd: (x, image) => write((connection) => connection.lcd(x, image)),
          brightness: (percent) => write((connection) => connection.brightness(percent)),
        };
      }),
    );
}
