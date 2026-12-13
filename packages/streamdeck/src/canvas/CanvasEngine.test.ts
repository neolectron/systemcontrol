import { NodeServices } from '@effect/platform-node';
import { assert, it } from '@effect/vitest';
import { Registry } from '@systemcontrol/core/registry/Registry.ts';
import { Store } from '@systemcontrol/core/store/Store.ts';
import { Context, Effect, Layer, Ref, SubscriptionRef } from 'effect';
import { FetchHttpClient } from 'effect/http';
import type { Input } from '../device/Device.ts';
import * as Mock from '../device/Mock.ts';
import { equal } from '../engine/Painter.ts';
import {
  demo,
  eventually,
  keyWrites,
  note,
  profile,
  settled,
  tap,
} from '../engine/testing/Demo.ts';
import { DeckState } from '../profile/DeckState.ts';
import * as CanvasEngine from './CanvasEngine.ts';

const engineOf = <E>(
  mock: ReturnType<typeof Mock.make>,
  plugins: Layer.Layer<never, E, Registry>,
  store: Layer.Layer<Store> = Store.layerMemory,
) =>
  CanvasEngine.layer({ scan: '10 millis' }).pipe(
    Layer.provideMerge(plugins),
    Layer.provideMerge(Registry.layer),
    Layer.provide([mock.layer, store, NodeServices.layer, FetchHttpClient.layer]),
  );

it.live(
  'the canvas deck drives the device: presses, faces, navigation, replug and restart',
  () =>
    Effect.gen(function* () {
      const mock = Mock.make();
      const { layer: plugins, toggles } = yield* demo;
      const store = yield* Layer.build(Store.layerMemory);
      const run = <A, E>(effect: Effect.Effect<A, E, DeckState>) =>
        Effect.scoped(
          Effect.flatMap(
            Layer.build(engineOf(mock, plugins, Layer.succeedContext(store))),
            (context) => Effect.provide(effect, context),
          ),
        );
      yield* run(
        Effect.gen(function* () {
          const state = yield* DeckState;
          yield* state.save(profile);
          yield* eventually(
            'every key, the whole strip and the backlight are drawn',
            Effect.sync(() =>
              keyWrites(mock, 35) > 0 &&
              mock.writes.some(
                (write) => write.kind === 'lcd' && write.x + write.image.width === 1200,
              ) &&
              mock.writes.some((write) => write.kind === 'brightness' && write.percent === 70)
                ? true
                : undefined,
            ),
          );
          yield* settled(mock);
          const before = mock.writes.length;
          const keyZero = keyWrites(mock, 0);
          yield* tap(mock, 0);
          yield* eventually(
            'the lamp toggled',
            Effect.map(Ref.get(toggles), (n) => (n === 1 ? n : undefined)),
          );
          yield* eventually(
            'key 0 is redrawn',
            Effect.sync(() => (keyWrites(mock, 0) > keyZero ? true : undefined)),
          );
          yield* settled(mock);
          // Only the lamp's face changed: key 0, and dial 3's segment (600 to 800), which shows it too.
          const since = mock.writes.slice(before);
          assert.isTrue(
            since.every((write) =>
              write.kind === 'key'
                ? write.index === 0
                : write.kind === 'lcd' && write.x >= 600 && write.x + write.image.width <= 800,
            ),
            since
              .map((write) =>
                write.kind === 'key'
                  ? `key ${write.index}`
                  : write.kind === 'lcd'
                    ? `lcd ${write.x}+${write.image.width}`
                    : write.kind,
              )
              .join(),
          );

          yield* mock.input({ _tag: 'DialRotate', dial: 0, delta: -3 });
          yield* eventually(
            'the dial dims the backlight',
            Effect.sync(() =>
              mock.writes.some((write) => write.kind === 'brightness' && write.percent === 67)
                ? true
                : undefined,
            ),
          );
          yield* tap(mock, 1);
          yield* eventually(
            'the music page opens',
            Effect.map(state.navigation.get, (navigation) =>
              navigation.stack[0] === 'music' ? true : undefined,
            ),
          );
          yield* settled(mock);
          yield* mock.clear;
          yield* mock.unplug;
          yield* Effect.sleep('30 millis');
          yield* mock.plug;
          yield* eventually(
            'the replug redraws every key and the whole strip',
            Effect.sync(() =>
              new Set(mock.writes.flatMap((write) => (write.kind === 'key' ? [write.index] : [])))
                .size === 36 &&
              mock.writes.some(
                (write) => write.kind === 'lcd' && write.x === 0 && write.image.width === 1200,
              )
                ? true
                : undefined,
            ),
          );
        }),
      );
      yield* run(
        Effect.gen(function* () {
          const state = yield* DeckState;
          assert.deepStrictEqual((yield* state.navigation.get).stack, ['music']);
          yield* mock.clear;
          yield* eventually(
            'the restarted engine paints',
            Effect.sync(() => (keyWrites(mock, 0) > 0 ? true : undefined)),
          );
          yield* tap(mock, 0);
          yield* eventually(
            'back returns home',
            Effect.map(state.navigation.get, (navigation) =>
              navigation.stack.length === 0 ? true : undefined,
            ),
          );
          assert.strictEqual(yield* Ref.get(toggles), 1);
        }),
      );
    }).pipe(Effect.scoped),
  20_000,
);

it.live(
  'the canvas deck ends up showing exactly what a fresh draw shows, however many partial writes got it there',
  () =>
    Effect.gen(function* () {
      const { layer: plugins } = yield* demo;
      const store = yield* Layer.build(Store.layerMemory);
      const live = Mock.make();
      yield* Effect.scoped(
        Effect.gen(function* () {
          const context = yield* Layer.build(engineOf(live, plugins, Layer.succeedContext(store)));
          const registry = Context.get(context, Registry);
          yield* Context.get(context, DeckState).save(profile);
          yield* eventually(
            'the deck is drawn',
            Effect.sync(() => (keyWrites(live, 35) > 0 ? true : undefined)),
          );
          yield* settled(live);
          for (const from of [1, 2, 0]) {
            yield* registry.invoke('deck.show-panel', {
              operation: 'demo.lamp',
              from,
              span: 3,
              seconds: 0,
            });
            yield* settled(live);
            yield* tap(live, 0);
            yield* settled(live);
            yield* registry.invoke('deck.hide-panel', {});
            yield* settled(live);
          }
          yield* tap(live, 0);
          yield* settled(live);
          const partial = live.writes.filter(
            (write) => write.kind === 'lcd' && write.image.width % 200 !== 0,
          );
          assert.isAbove(partial.length, 0, 'some strip writes were narrower than a segment');
        }),
      );
      const fresh = Mock.make();
      yield* Effect.scoped(
        Effect.gen(function* () {
          yield* Layer.build(engineOf(fresh, plugins, Layer.succeedContext(store)));
          yield* eventually(
            'the fresh deck is drawn',
            Effect.sync(() => (keyWrites(fresh, 35) > 0 ? true : undefined)),
          );
          yield* settled(fresh);
        }),
      );
      assert.isTrue(equal(live.strip, fresh.strip), 'the strip shows the same');
      for (let key = 0; key < 36; key++) {
        const shown = live.key(key);
        const expected = fresh.key(key);
        assert.isTrue(
          shown !== undefined && expected !== undefined && equal(shown, expected),
          `key ${key} shows the same`,
        );
      }
    }),
  30_000,
);

it.live('the canvas deck takes every hardware gesture of the knobs and the touch screen', () =>
  Effect.gen(function* () {
    const mock = Mock.make();
    const { layer: plugins, notes } = yield* demo;
    const context = yield* Layer.build(engineOf(mock, plugins));
    yield* Context.get(context, DeckState).save(profile);
    yield* eventually(
      'the deck is drawn',
      Effect.sync(() => (keyWrites(mock, 35) > 0 ? true : undefined)),
    );
    const expect = (gestures: ReadonlyArray<string>) =>
      eventually(
        `${gestures.join(', ')} ran`,
        Effect.map(Ref.get(notes), (all) => (all.join() === gestures.join() ? true : undefined)),
      );
    const done: Array<string> = [];
    const step = (input: Input, gesture: string) =>
      Effect.andThen(
        mock.input(input),
        Effect.suspend(() => expect([...done, gesture])),
      ).pipe(Effect.tap(() => Effect.sync(() => void done.push(gesture))));
    yield* mock.input({ _tag: 'DialDown', dial: 1 });
    yield* step({ _tag: 'DialUp', dial: 1 }, 'knob press');
    yield* step({ _tag: 'TouchTap', position: { x: 300, y: 50 }, hold: false }, 'screen tap');
    yield* step({ _tag: 'TouchTap', position: { x: 300, y: 50 }, hold: true }, 'screen hold');
    yield* step(
      { _tag: 'TouchSwipe', from: { x: 380, y: 50 }, to: { x: 220, y: 50 } },
      'swipe left',
    );
    yield* step(
      { _tag: 'TouchSwipe', from: { x: 220, y: 50 }, to: { x: 390, y: 50 } },
      'swipe right',
    );
    yield* mock.input({ _tag: 'DialDown', dial: 1 });
    yield* step({ _tag: 'DialRotate', dial: 1, delta: 2 }, 'push turn');
    yield* mock.input({ _tag: 'DialUp', dial: 1 });
    yield* Effect.sleep('300 millis');
    yield* expect(done);
    // A tap on a face that offers a panel opens it; a tap on the panel closes it.
    const state = Context.get(context, DeckState);
    yield* mock.input({ _tag: 'TouchTap', position: { x: 700, y: 50 }, hold: false });
    const opened = yield* eventually(
      'the lamp face opens its panel',
      Effect.map(SubscriptionRef.get(state.panel), (open) => open ?? undefined),
    );
    assert.deepStrictEqual([opened.operation, opened.from, opened.span], ['demo.lamp', 2, 4]);
    yield* settled(mock);
    yield* mock.input({ _tag: 'TouchTap', position: { x: 500, y: 50 }, hold: false });
    yield* eventually(
      'the panel closes',
      Effect.map(SubscriptionRef.get(state.panel), (open) => (open === null ? true : undefined)),
    );
    yield* mock.input({ _tag: 'DialDown', dial: 3 });
    yield* mock.input({ _tag: 'DialUp', dial: 3 });
    yield* eventually(
      'the knob press runs',
      Effect.map(Ref.get(notes), (all) => (all.includes('knob 3') ? true : undefined)),
    );
    assert.include(note('x').action, 'demo.note');
  }).pipe(Effect.scoped),
);

it.live('a plugin’s looks draw its own keys on the canvas deck, and nothing else', () =>
  Effect.gen(function* () {
    const mock = Mock.make();
    const { layer: plugins } = yield* demo;
    const context = yield* Layer.build(engineOf(mock, plugins));
    yield* Context.get(context, DeckState).save(profile);
    const edge = (key: number) =>
      Effect.sync(() => {
        const image = mock.key(key);
        if (image === undefined) return undefined;
        const at = (56 * 112 + 6) * 4;
        return Array.from(image.subarray(at, at + 3));
      });
    const only = (channel: number) => (rgb: ReadonlyArray<number> | undefined) =>
      rgb !== undefined &&
      rgb.every((value, index) => (index === channel ? value > 200 : value < 60));
    yield* eventually(
      'key 0 is drawn off, in the plugin’s blue',
      Effect.map(edge(0), (rgb) => (only(2)(rgb) ? true : undefined)),
    );
    yield* tap(mock, 0);
    yield* eventually(
      'the lit lamp’s key is green',
      Effect.map(edge(0), (rgb) => (only(1)(rgb) ? true : undefined)),
    );
    assert.isDefined(yield* edge(1));
    assert.isFalse(only(2)(yield* edge(1)));
  }).pipe(Effect.scoped),
);
