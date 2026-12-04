import { NodeServices } from '@effect/platform-node';
import { assert, it } from '@effect/vitest';
import * as Action from '@systemcontrol/core/Action.ts';
import * as Plugin from '@systemcontrol/core/Plugin.ts';
import { Registry } from '@systemcontrol/core/Registry.ts';
import * as Source from '@systemcontrol/core/Source.ts';
import { Store } from '@systemcontrol/core/Store.ts';
import {
  Context,
  Effect,
  Layer,
  Option,
  Ref,
  Schedule,
  Schema,
  Stream,
  SubscriptionRef,
} from 'effect';
import { DeckState } from '../src/deck/DeckState.ts';
import type { Profile } from '../src/deck/Profile.ts';
import type { Input } from '../src/device/Device.ts';
import * as Mock from '../src/device/Mock.ts';
import { DeckBackend } from '../src/deck/DeckBackend.ts';
import { DeckHost } from '../src/render/DeckHost.ts';
import { DeckView } from '../src/deck/DeckView.ts';
import { Renderer } from 'effect/ui';
import * as Engine from '../src/engine/Engine.ts';

const Lamp = Source.make('demo.lamp', {
  title: 'Lamp',
  description: 'A lamp.',
  value: Schema.Boolean,
  present: (on) => ({
    icon: 'lamp',
    title: 'Lamp',
    value: on ? 'On' : 'Off',
    tone: on ? 'active' : 'neutral',
    opens: { operation: 'demo.lamp', input: {} },
  }),
});
const Demo = Plugin.make('demo', {
  title: 'Demo',
  description: 'A lamp to toggle.',
  actions: [
    Action.make('demo.toggle', {
      title: 'Toggle lamp',
      description: 'Turns the lamp on or off.',
      feedback: () => Source.ref(Lamp, {}),
    }),
    Action.make('demo.note', {
      title: 'Note',
      description: 'Records that a gesture happened.',
      input: Schema.Struct({ gesture: Schema.String, delta: Schema.optional(Schema.Int) }),
    }),
  ],
  sources: [Lamp],
});
const demo = Effect.gen(function* () {
  const lamp = yield* SubscriptionRef.make(false);
  const toggles = yield* Ref.make(0);
  const notes = yield* Ref.make<ReadonlyArray<string>>([]);
  const layer = Demo.toLayer(
    Effect.succeed({
      'demo.toggle': () =>
        Effect.andThen(
          Ref.update(toggles, (n) => n + 1),
          SubscriptionRef.update(lamp, (on) => !on),
        ),
      'demo.note': ({ gesture }) => Ref.update(notes, (all) => [...all, gesture]),
      'demo.lamp': () => SubscriptionRef.changes(lamp),
    }),
  );
  return { layer, toggles, notes };
});

const click = {
  button: 0,
  x: 10,
  y: 10,
  shift: false,
  ctrl: false,
  alt: false,
  meta: false,
  pointerId: 1,
  pointerType: 'mouse',
} as const;
const note = (gesture: string) => ({ action: 'demo.note', input: { gesture } });

const profile: Profile = {
  home: 'home',
  pages: [
    {
      id: 'home',
      name: 'Home',
      keys: {
        '0': { tap: { action: 'demo.toggle', input: {} } },
        '1': {
          label: 'Music',
          icon: 'folder',
          tap: { action: 'deck.open-page', input: { page: 'music' } },
        },
      },
      dials: {
        '0': { turn: { action: 'deck.adjust-brightness', input: {} } },
        '1': {
          press: note('knob press'),
          touch: note('screen tap'),
          touchHold: note('screen hold'),
          swipeLeft: note('swipe left'),
          swipeRight: note('swipe right'),
          pushTurn: note('push turn'),
        },
        // Like a mixer slot: the knob press has an action, the face offers a panel.
        '3': { press: note('knob 3'), show: { operation: 'demo.lamp', input: {} } },
      },
    },
    {
      id: 'music',
      name: 'Music',
      keys: { '0': { tap: { action: 'deck.back', input: {} } } },
      dials: {},
    },
  ],
};

const eventually = <A, E>(what: string, check: Effect.Effect<A | undefined, E>) =>
  check.pipe(
    Effect.flatMap((value) =>
      value === undefined ? Effect.fail('pending' as const) : Effect.succeed(value),
    ),
    Effect.retry(Schedule.spaced('10 millis')),
    Effect.timeout('5 seconds'),
    Effect.catch(() => Effect.die(new Error(`Timed out waiting until ${what}`))),
  );
const tap = (mock: ReturnType<typeof Mock.make>, key: number) =>
  Effect.andThen(mock.input({ _tag: 'KeyDown', key }), mock.input({ _tag: 'KeyUp', key }));
const keyWrites = (mock: ReturnType<typeof Mock.make>, key: number) =>
  mock.writes.filter((write) => write.kind === 'key' && write.index === key).length;

it.live(
  'drives the device from the deck view: presses, faces, navigation, replug and restart',
  () =>
    Effect.gen(function* () {
      const mock = Mock.make();
      const { layer: plugins, toggles } = yield* demo;
      const store = yield* Layer.build(Store.layerMemory);
      const engine = Engine.layer({ scan: '10 millis' }).pipe(
        Layer.provideMerge(plugins),
        Layer.provideMerge(Registry.layer),
        Layer.provide([mock.layer, Layer.succeedContext(store), NodeServices.layer]),
      );
      const run = <A, E>(effect: Effect.Effect<A, E, DeckState>) =>
        Effect.scoped(
          Effect.flatMap(Layer.build(engine), (context) => Effect.provide(effect, context)),
        );

      yield* run(
        Effect.gen(function* () {
          const state = yield* DeckState;
          yield* state.save(profile);
          // Every key and dial segment is drawn once the deck is connected.
          yield* eventually(
            'every surface and the saved backlight are drawn',
            Effect.sync(() =>
              keyWrites(mock, 35) > 0 &&
              mock.writes.some((write) => write.kind === 'lcd' && write.x === 1000) &&
              mock.writes.some((write) => write.kind === 'brightness' && write.percent === 70)
                ? true
                : undefined,
            ),
          );

          const before = keyWrites(mock, 0);
          yield* tap(mock, 0);
          yield* eventually(
            'the lamp toggled',
            Effect.map(Ref.get(toggles), (n) => (n === 1 ? n : undefined)),
          );
          // The lamp's face changed, so key 0 alone is redrawn.
          yield* eventually(
            'key 0 is redrawn',
            Effect.sync(() => (keyWrites(mock, 0) > before ? true : undefined)),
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

          yield* mock.clear;
          yield* mock.unplug;
          yield* Effect.sleep('30 millis');
          yield* mock.plug;
          yield* eventually(
            'the replug redraws every key',
            Effect.sync(() =>
              mock.writes.filter((write) => write.kind === 'key').length >= 36 ? true : undefined,
            ),
          );
        }),
      );

      // A restart over the same Store lands on the page the deck was showing.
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

it.live('the knobs and the touch screen take every hardware gesture', () =>
  Effect.gen(function* () {
    const mock = Mock.make();
    const { layer: plugins, notes } = yield* demo;
    const context = yield* Layer.build(
      Engine.layer({ scan: '10 millis' }).pipe(
        Layer.provideMerge(plugins),
        Layer.provideMerge(Registry.layer),
        Layer.provide([mock.layer, Store.layerMemory, NodeServices.layer]),
      ),
    );
    const state = Context.get(context, DeckState);
    yield* state.save(profile);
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
    // Turning while the knob is held is a push-turn, and the press doesn't count.
    yield* mock.input({ _tag: 'DialDown', dial: 1 });
    yield* step({ _tag: 'DialRotate', dial: 1, delta: 2 }, 'push turn');
    yield* mock.input({ _tag: 'DialUp', dial: 1 });
    yield* Effect.sleep('300 millis');
    yield* expect(done);
  }).pipe(Effect.scoped),
);

it.live(
  'opens a panel across screen segments, draws it as one image and closes it on a touch',
  () =>
    Effect.gen(function* () {
      const mock = Mock.make();
      const { layer: plugins, notes } = yield* demo;
      const context = yield* Layer.build(
        Engine.layer({ scan: '10 millis' }).pipe(
          Layer.provideMerge(plugins),
          Layer.provideMerge(Registry.layer),
          Layer.provide([mock.layer, Store.layerMemory, NodeServices.layer]),
        ),
      );
      const state = Context.get(context, DeckState);
      const registry = Context.get(context, Registry);
      yield* state.save(profile);
      yield* eventually(
        'the deck is drawn',
        Effect.sync(() => (keyWrites(mock, 35) > 0 ? true : undefined)),
      );
      const show = { operation: 'demo.lamp', from: 1, span: 4, seconds: 0 };
      yield* mock.clear;
      yield* registry.invoke('deck.show-panel', show);
      yield* eventually(
        'the panel is drawn over segments 1 to 4',
        Effect.sync(() =>
          mock.writes.some(
            (write) => write.kind === 'lcd' && write.x === 200 && write.image.width === 800,
          )
            ? true
            : undefined,
        ),
      );
      // A touch under the panel closes it, and the segments come back.
      yield* mock.clear;
      yield* mock.input({ _tag: 'TouchTap', position: { x: 500, y: 50 }, hold: false });
      yield* eventually(
        'the panel closes',
        Effect.map(SubscriptionRef.get(state.panel), (open) => (open === null ? true : undefined)),
      );
      yield* eventually(
        'the segments under it are drawn again',
        Effect.sync(() =>
          [200, 400, 600, 800].every((x) =>
            mock.writes.some(
              (write) => write.kind === 'lcd' && write.x === x && write.image.width === 200,
            ),
          )
            ? true
            : undefined,
        ),
      );
      // A dial whose face opens a panel opens it when its screen is tapped,
      // over four segments from it, shifted left to fit.
      yield* mock.input({ _tag: 'TouchTap', position: { x: 700, y: 50 }, hold: false });
      const opened = yield* eventually(
        'the lamp face opens its panel',
        Effect.map(SubscriptionRef.get(state.panel), (open) => open ?? undefined),
      );
      assert.deepStrictEqual([opened.operation, opened.from, opened.span], ['demo.lamp', 2, 4]);
      yield* registry.invoke('deck.hide-panel', {});
      // The same tap from the browser's deck view opens it too.
      const browser = yield* (
        // fresh: its own host, not the engine's (Layer.build reuses built layers).
        Layer.build(Layer.fresh(DeckHost.layer))
      );
      const host = Context.get(browser, DeckHost);
      yield* Renderer.mount(DeckView, {}, host.root).pipe(
        Effect.provideService(DeckBackend, Context.get(context, DeckBackend)),
        Effect.provide(browser),
      );
      yield* eventually(
        'the browser shows the lamp face on dial 3',
        Effect.map(host.current, (frames) =>
          frames.some((frame) => frame.surface === 'dial:3' && frame.html.includes('Lamp'))
            ? true
            : undefined,
        ),
      );
      host.fire('dial:3', 'pointerdown', click);
      host.fire('dial:3', 'pointerup', click);
      yield* eventually(
        'the browser tap opens the panel',
        Effect.map(SubscriptionRef.get(state.panel), (open) => open ?? undefined),
      );
      yield* registry.invoke('deck.hide-panel', {});
      // The knob keeps its own press.
      yield* mock.input({ _tag: 'DialDown', dial: 3 });
      yield* mock.input({ _tag: 'DialUp', dial: 3 });
      yield* eventually(
        'the knob press runs',
        Effect.map(Ref.get(notes), (all) => (all.includes('knob 3') ? true : undefined)),
      );
      // Showing the same panel twice toggles it; a timed one closes on its own.
      yield* registry.invoke('deck.show-panel', show);
      yield* registry.invoke('deck.show-panel', show);
      assert.isNull(yield* SubscriptionRef.get(state.panel));
      yield* registry.invoke('deck.show-panel', { ...show, seconds: 1 });
      assert.isNotNull(yield* SubscriptionRef.get(state.panel));
      yield* eventually(
        'the timed panel closes',
        Effect.map(SubscriptionRef.get(state.panel), (open) => (open === null ? true : undefined)),
      );
    }).pipe(Effect.scoped),
);

it.live('works with the deck unplugged: the views, presses from the browser and every action', () =>
  Effect.gen(function* () {
    const mock = Mock.make();
    yield* mock.unplug;
    const { layer: plugins, toggles } = yield* demo;
    const context = yield* Layer.build(
      Engine.layer({ scan: '10 millis' }).pipe(
        Layer.provideMerge(plugins),
        Layer.provideMerge(Registry.layer),
        Layer.provide([mock.layer, Store.layerMemory, NodeServices.layer]),
      ),
    );
    const state = Context.get(context, DeckState);
    const registry = Context.get(context, Registry);
    const backend = Context.get(context, DeckBackend);
    yield* state.save(profile);
    // A second deck view over the same backend, as the browser mounts it.
    const browser = yield* (
      // fresh: its own host, not the engine's (Layer.build reuses built layers).
      Layer.build(Layer.fresh(DeckHost.layer))
    );
    const host = Context.get(browser, DeckHost);
    yield* Renderer.mount(DeckView, {}, host.root).pipe(
      Effect.provideService(DeckBackend, backend),
      Effect.provide(browser),
    );
    // The web view gets the page with the deck's layout, marked unplugged.
    const snapshot = yield* eventually(
      'a snapshot of the saved page',
      backend.snapshot.pipe(
        Stream.filter((value) => value.profile.pages.length === 2),
        Stream.runHead,
        Effect.map(Option.getOrUndefined),
      ),
    );
    assert.strictEqual(snapshot.status._tag, 'Disconnected');
    assert.strictEqual(snapshot.layout.columns, 9);
    // A click in the browser presses the key; actions run without the device.
    yield* eventually(
      'key 0 is on screen',
      Effect.sync(() => (host.names().includes('key:0') ? true : undefined)),
    );
    host.fire('key:0', 'pointerdown', {
      button: 0,
      x: 0,
      y: 0,
      shift: false,
      ctrl: false,
      alt: false,
      meta: false,
      pointerId: 1,
      pointerType: 'mouse',
    });
    yield* eventually(
      'the lamp toggles',
      Effect.map(Ref.get(toggles), (count) => (count === 1 ? true : undefined)),
    );
    yield* registry.invoke('deck.set-brightness', { percent: 40 });
    yield* registry.invoke('deck.open-page', { page: 'music' });
    assert.lengthOf(mock.writes, 0);
    // Plugged in, the deck shows the page it is on.
    yield* mock.plug;
    yield* eventually(
      'every key is drawn',
      Effect.sync(() => (keyWrites(mock, 0) > 0 && keyWrites(mock, 35) > 0 ? true : undefined)),
    );
    assert.strictEqual(
      Option.getOrUndefined(yield* backend.snapshot.pipe(Stream.runHead))?.navigation.stack.at(-1),
      'music',
    );
  }).pipe(Effect.scoped),
);

it.live('the browser’s knobs turn and press with the physical ones', () =>
  Effect.gen(function* () {
    const mock = Mock.make();
    const { layer: plugins } = yield* demo;
    const context = yield* Layer.build(
      Engine.layer({ scan: '10 millis' }).pipe(
        Layer.provideMerge(plugins),
        Layer.provideMerge(Registry.layer),
        Layer.provide([mock.layer, Store.layerMemory, NodeServices.layer]),
      ),
    );
    yield* Context.get(context, DeckState).save(profile);
    yield* eventually(
      'the deck is drawn',
      Effect.sync(() => (keyWrites(mock, 35) > 0 ? true : undefined)),
    );
    // The deck view as the browser mounts it, over the engine's backend.
    const browser = yield* (
      // fresh: its own host, not the engine's (Layer.build reuses built layers).
      Layer.build(Layer.fresh(DeckHost.layer))
    );
    const host = Context.get(browser, DeckHost);
    yield* Renderer.mount(DeckView, {}, host.root).pipe(
      Effect.provideService(DeckBackend, Context.get(context, DeckBackend)),
      Effect.provide(browser),
    );
    /** The knob's angle and whether it is drawn held down, read from the browser view. */
    const knob = (index: number) =>
      Effect.map(host.current, (frames) => {
        const html = frames.find((frame) => frame.surface === `knob:${index}`)?.html ?? '';
        const angle = /<g[^>]*transform="rotate\((-?\d+) 32 32\)"/.exec(html)?.[1];
        return {
          angle: angle === undefined ? undefined : Number(angle),
          down: html.includes('scale(0.95)'),
        };
      });
    const until = (
      what: string,
      index: number,
      check: (state: { angle: number | undefined; down: boolean }) => boolean,
    ) =>
      eventually(
        what,
        Effect.map(knob(index), (state) => (check(state) ? true : undefined)),
      );
    yield* until('knob 1 is drawn at rest', 1, ({ angle, down }) => angle === 0 && !down);
    // 15° a step, as on the hardware.
    yield* mock.input({ _tag: 'DialRotate', dial: 1, delta: 3 });
    yield* until('knob 1 turned 45°', 1, ({ angle }) => angle === 45);
    yield* mock.input({ _tag: 'DialRotate', dial: 1, delta: -1 });
    yield* until('knob 1 turned back to 30°', 1, ({ angle }) => angle === 30);
    yield* mock.input({ _tag: 'DialDown', dial: 1 });
    yield* until('knob 1 is held down', 1, ({ down }) => down);
    yield* mock.input({ _tag: 'DialUp', dial: 1 });
    yield* until('knob 1 is released', 1, ({ down, angle }) => !down && angle === 30);
    // Other knobs stay where they were.
    assert.deepStrictEqual(yield* knob(0), { angle: 0, down: false });
  }).pipe(Effect.scoped),
);
