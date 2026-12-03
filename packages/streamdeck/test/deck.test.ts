import { assert, it } from '@effect/vitest';
import { Effect, Fiber, Layer, Stream, SubscriptionRef } from 'effect';
import { Deck } from '../src/device/Deck.ts';
import * as Mock from '../src/device/Mock.ts';

const pixel = { width: 1, height: 1, data: new Uint8Array(3) };
const until = (deck: Deck['Service'], tag: 'Connected' | 'Disconnected') =>
  SubscriptionRef.changes(deck.status).pipe(
    Stream.filter((status) => status._tag === tag),
    Stream.runHead,
    Effect.flatMap(Effect.fromOption),
  );

it.live('reconnects after an unplug, dropping draws while the deck is away', () =>
  Effect.gen(function* () {
    const mock = Mock.make();
    yield* Effect.gen(function* () {
      const deck = yield* Deck;
      const status = yield* until(deck, 'Connected');
      assert.deepStrictEqual(status._tag === 'Connected' && status.serial, 'MOCK0001');
      const pressed = yield* deck.input.pipe(Stream.take(1), Stream.runCollect, Effect.forkChild);
      yield* Effect.sleep('10 millis');
      yield* mock.input({ _tag: 'KeyDown', key: 3 });
      assert.deepStrictEqual(yield* Fiber.join(pressed), [{ _tag: 'KeyDown', key: 3 }]);

      yield* deck.key(0, pixel);
      yield* mock.unplug;
      yield* until(deck, 'Disconnected');
      yield* deck.key(1, pixel);
      yield* mock.plug;
      yield* until(deck, 'Connected');
      yield* deck.key(2, pixel);
      assert.deepStrictEqual(
        mock.writes.map((write) => write.kind === 'key' && write.index),
        [0, 2],
      );
      assert.strictEqual(mock.opens, 2);
    }).pipe(Effect.provide(Deck.layer({ scan: '10 millis' }).pipe(Layer.provide(mock.layer))));
  }),
);
