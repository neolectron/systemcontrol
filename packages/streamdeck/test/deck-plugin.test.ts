import { assert, describe, it } from '@effect/vitest';
import { Registry } from '@systemcontrol/core/Registry.ts';
import { Store } from '@systemcontrol/core/Store.ts';
import { Context, Effect, Layer, SubscriptionRef } from 'effect';
import { TestClock } from 'effect/testing';
import { opener } from '../src/deck/DeckDial.ts';
import { DeckState } from '../src/deck/DeckState.ts';
import { Deck } from '../src/device/Deck.ts';
import * as Mock from '../src/device/Mock.ts';
import * as DeckPlugin from '../src/engine/DeckPlugin.ts';
import { AsyncResult } from 'effect/reactivity';

const deck = Effect.gen(function* () {
  const mock = Mock.make();
  const context = yield* Layer.build(
    DeckPlugin.layer.pipe(
      Layer.provideMerge(Layer.mergeAll(Deck.layer(), DeckState.layer)),
      Layer.provideMerge(Registry.layer),
      Layer.provide([mock.layer, Store.layerMemory]),
    ),
  );
  return { registry: Context.get(context, Registry), state: Context.get(context, DeckState) };
});

describe('deck panels', () => {
  it.effect('a panel a face opens stays open until it is closed', () =>
    Effect.gen(function* () {
      const { registry, state } = yield* deck;
      // The binding a tap on a Spotify mixer slot runs.
      const face = AsyncResult.success({
        _tag: 'Ready' as const,
        value: { opens: { operation: 'media.now-playing', input: { player: 'spotify' } } },
      });
      const binding = opener(face, 1, 6);
      assert.isDefined(binding);
      yield* registry.invoke(binding?.action ?? '', binding?.input ?? {});
      yield* TestClock.adjust('1 hour');
      assert.deepStrictEqual(
        (yield* SubscriptionRef.get(state.panel))?.operation,
        'media.now-playing',
      );
      yield* registry.invoke('deck.hide-panel', {});
      assert.isNull(yield* SubscriptionRef.get(state.panel));
    }).pipe(Effect.scoped),
  );

  it.effect('a panel given seconds closes after them', () =>
    Effect.gen(function* () {
      const { registry, state } = yield* deck;
      yield* registry.invoke('deck.show-panel', { operation: 'deck.page', seconds: 5 });
      yield* TestClock.adjust('4 seconds');
      assert.isNotNull(yield* SubscriptionRef.get(state.panel));
      yield* TestClock.adjust('1 second');
      assert.isNull(yield* SubscriptionRef.get(state.panel));
    }).pipe(Effect.scoped),
  );
});
