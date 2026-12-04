import { NodeSocket } from '@effect/platform-node';
import { Context, Deferred, Effect, Layer, Scope, Schema, type Duration } from 'effect';
import { Socket } from 'effect/socket';

import * as Json from '@systemcontrol/core/contract/Json.ts';
import { IntegrationError } from './errors.ts';
export type Message = Readonly<Record<string, unknown>>;
const decode = Schema.decodeUnknownEffect(Schema.Record(Schema.String, Schema.Unknown));
export interface Connection {
  readonly send: (message: Message) => Effect.Effect<void, IntegrationError>;
  readonly failure: Effect.Effect<never, IntegrationError>;
}
/** Small transport seam: protocols own routing/authentication; tests replace this Layer. */
export class JsonSocket extends Context.Service<
  JsonSocket,
  {
    readonly connect: (
      url: string,
      receive: (message: Message) => Effect.Effect<void, IntegrationError>,
    ) => Effect.Effect<Connection, IntegrationError, Scope.Scope>;
  }
>()('@systemcontrol/linux/JsonSocket') {
  static readonly layer = Layer.succeed(JsonSocket, {
    connect: (url, receive) =>
      Effect.gen(function* () {
        const failed = yield* Deferred.make<never, IntegrationError>();
        const socket = yield* Socket.makeWebSocket(url, {
          openTimeout: '3 seconds',
          highWaterMark: 1024 * 1024,
        });
        const reader = yield* socket.reader;
        const writer = yield* socket.writer;
        yield* Effect.forkScoped(
          Effect.forever(
            Effect.gen(function* () {
              for (const frame of yield* reader.pull) {
                const value = yield* Json.parse(
                  typeof frame === 'string' ? frame : new TextDecoder().decode(frame),
                ).pipe(
                  Effect.mapError(
                    () => new IntegrationError({ message: 'Invalid WebSocket JSON.' }),
                  ),
                );
                yield* receive(
                  yield* decode(value).pipe(
                    Effect.mapError(
                      () => new IntegrationError({ message: 'Invalid WebSocket message.' }),
                    ),
                  ),
                );
              }
            }),
          ).pipe(
            Effect.catchCause(() =>
              Deferred.fail(
                failed,
                new IntegrationError({
                  message: 'WebSocket closed or sent invalid data.',
                }),
              ),
            ),
          ),
        );
        return {
          send: (message: Message) =>
            writer
              .write(Json.stringify(message))
              .pipe(
                Effect.mapError(
                  () => new IntegrationError({ message: 'Could not write to the WebSocket.' }),
                ),
              ),
          failure: Deferred.await(failed),
        };
      }).pipe(
        Effect.mapError(
          () =>
            new IntegrationError({
              message: 'Could not connect: is the app and its WebSocket server running?',
            }),
        ),
        Effect.provide(NodeSocket.layerWebSocketConstructor),
      ),
  });
}

/** Bound outstanding requests and always remove them after timeout/cancellation. */
export const requests = Effect.sync(() => {
  const pending = new Map<string, Deferred.Deferred<Message, IntegrationError>>();
  return {
    reply: (id: string, value: Message | IntegrationError) =>
      Effect.suspend(() => {
        const waiter = pending.get(id);
        return !waiter
          ? Effect.void
          : value instanceof IntegrationError
            ? Deferred.fail(waiter, value).pipe(Effect.asVoid)
            : Deferred.succeed(waiter, value).pipe(Effect.asVoid);
      }),
    call: (
      id: string,
      send: Effect.Effect<void, IntegrationError>,
      failure: Effect.Effect<never, IntegrationError>,
      timeout: Duration.Input = '5 seconds',
    ) =>
      Effect.gen(function* () {
        if (pending.size >= 64)
          return yield* Effect.fail(
            new IntegrationError({ message: 'Too many pending requests.' }),
          );
        const waiter = yield* Deferred.make<Message, IntegrationError>();
        pending.set(id, waiter);
        return yield* send.pipe(
          Effect.andThen(Effect.raceFirst(Deferred.await(waiter), failure)),
          Effect.timeout(timeout),
          Effect.mapError((error) =>
            error instanceof IntegrationError
              ? error
              : new IntegrationError({
                  message: 'Request refused, connection lost or timed out.',
                }),
          ),
          Effect.ensuring(
            Effect.sync(() => {
              pending.delete(id);
            }),
          ),
        );
      }),
  };
});
