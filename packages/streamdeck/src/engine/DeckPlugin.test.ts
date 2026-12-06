import { assert, describe, it } from '@effect/vitest';
import { Registry } from '@systemcontrol/core/registry/Registry.ts';
import { Store } from '@systemcontrol/core/store/Store.ts';
import * as Plugin from '@systemcontrol/core/contract/Plugin.ts';
import * as Source from '@systemcontrol/core/contract/Source.ts';
import { Context, Effect, Layer, Schema, Stream, SubscriptionRef } from 'effect';
import type { Profile } from '../profile/Profile.ts';
import { TestClock } from 'effect/testing';
import { opener } from '../surfaces/DeckScreen.ts';
import { DeckState } from '../profile/DeckState.ts';
import { Deck } from '../device/Deck.ts';
import * as Mock from '../device/Mock.ts';
import * as DeckPlugin from './DeckPlugin.ts';
import { AsyncResult } from 'effect/reactivity';

/** A mixer: each slot shows an app, or nothing (`vacant`). */
const Slot = Source.make('mix.slot', {
  title: 'Slot',
  description: 'A mixer slot.',
  input: Schema.Struct({ app: Schema.String }),
  value: Schema.String,
  present: (app) =>
    app === ''
      ? { title: 'No app', vacant: true }
      : { title: app, opens: { operation: 'mix.slot', input: { app } } },
});
const Mix = Plugin.make('mix', { title: 'Mix', description: 'A mixer.', sources: [Slot] });
const mix = Mix.toLayer(Effect.succeed({ 'mix.slot': ({ app }) => Stream.succeed(app) }));
/** Six segments: Discord, Spotify, two empty, Firefox, Master. */
const mixer = (apps: ReadonlyArray<string>): Profile => ({
  home: 'home',
  pages: [
    {
      id: 'home',
      name: 'Home',
      keys: {},
      dials: Object.fromEntries(
        apps.map((app, index) => [
          String(index),
          { show: { operation: 'mix.slot', input: { app } } },
        ]),
      ),
    },
  ],
});

const deck = Effect.gen(function* () {
  const mock = Mock.make();
  const context = yield* Layer.build(
    Layer.mergeAll(DeckPlugin.layer, mix).pipe(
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

  it.effect('a panel opens over the free segments next to the tapped one, never over an app', () =>
    Effect.gen(function* () {
      const { registry, state } = yield* deck;
      const open = (around: number) =>
        Effect.gen(function* () {
          yield* registry.invoke('deck.hide-panel', {});
          yield* registry.invoke('deck.show-panel', { operation: 'mix.slot', around, span: 4 });
          const panel = yield* SubscriptionRef.get(state.panel);
          return [panel?.from, panel?.span];
        });
      // Spotify, then two empty slots, then Firefox and Master on the right.
      yield* state.save(mixer(['Discord', 'Spotify', '', '', 'Firefox', 'Master']));
      assert.deepStrictEqual(yield* open(1), [1, 3]);
      // Spotify last before the empty slots: it opens over them, Master stays.
      yield* state.save(mixer(['Discord', 'Firefox', 'Spotify', '', '', 'Master']));
      assert.deepStrictEqual(yield* open(2), [2, 3]);
      // Free slots on the left too: right first, then left.
      yield* state.save(mixer(['', '', 'Spotify', '', 'Firefox', 'Master']));
      assert.deepStrictEqual(yield* open(2), [0, 4]);
      // Nothing free next to it: only its own segment.
      yield* state.save(mixer(['Discord', 'Spotify', 'Firefox', 'Steam', 'Chrome', 'Master']));
      assert.deepStrictEqual(yield* open(1), [1, 1]);
    }).pipe(Effect.scoped),
  );
});

describe('place', () => {
  it('fills right, then left, up to the span, over free segments only', () => {
    const free = [true, false, false, true, true, true];
    assert.deepStrictEqual(DeckPlugin.place(2, 4, free), { from: 2, span: 4 });
    assert.deepStrictEqual(DeckPlugin.place(2, 2, free), { from: 2, span: 2 });
    assert.deepStrictEqual(DeckPlugin.place(1, 4, free), { from: 0, span: 2 });
    assert.deepStrictEqual(DeckPlugin.place(5, 4, free), { from: 3, span: 3 });
  });
});
