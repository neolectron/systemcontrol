import { NodeServices } from '@effect/platform-node';
import { assert, it } from '@effect/vitest';
import * as Action from '@systemcontrol/core/contract/Action.ts';
import * as Plugin from '@systemcontrol/core/contract/Plugin.ts';
import * as Preset from '@systemcontrol/core/contract/Preset.ts';
import { Registry } from '@systemcontrol/core/registry/Registry.ts';
import * as Source from '@systemcontrol/core/contract/Source.ts';
import { Screen } from '@systemcontrol/core/contract/Strip.ts';
import { Store } from '@systemcontrol/core/store/Store.ts';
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
import { DeckState } from '../profile/DeckState.ts';
import type { Profile } from '../profile/Profile.ts';
import type { Input } from '../device/Device.ts';
import * as Mock from '../device/Mock.ts';
import { DeckBackend } from '../surfaces/DeckBackend.ts';
import type { SurfaceNode } from '../surfaces/Surface.ts';
import { FetchHttpClient } from 'effect/http';
import { equal, Painter } from './Painter.ts';
import * as Engine from './Engine.ts';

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
    ...(on ? { look: 'lit' } : {}),
  }),
});
/** A level with a gauge, like a volume. */
const Level = Source.make('demo.level', {
  title: 'Level',
  description: 'A level.',
  value: Schema.Int,
  present: (level) => ({
    icon: 'volume-2',
    title: 'Level',
    value: `${level} %`,
    gauge: { value: level / 200, mark: 0.5 },
  }),
});
/** An empty mixer slot: nothing to show, a panel may cover it. */
const Empty = Source.make('demo.empty', {
  title: 'Empty',
  description: 'Nothing.',
  value: Schema.Null,
  present: () => ({ title: 'No app', vacant: true }),
});
/** A strip app's screen, as the test lays it out. */
const AppScreen = Source.make('demo.screen', {
  title: 'Screen',
  description: 'The demo app’s screen.',
  value: Screen,
});
const Demo = Plugin.make('demo', {
  title: 'Demo',
  description: 'A lamp to toggle.',
  // A plugin's own look: a lit lamp's key turns green, and only its key.
  styles: `.deck-face { background-color: #0000ff; }
.deck-face[data-look='lit'] { background-color: #00ff00; }`,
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
  sources: [Lamp, Level, Empty, AppScreen],
  presets: [
    Preset.make('demo.lamp-key', {
      title: 'Lamp switch',
      description: 'Toggles the lamp and shows it.',
      icon: 'lamp',
      surface: 'key',
      tile: () => ({
        tap: { action: 'demo.toggle', input: {} },
        show: { operation: 'demo.lamp', input: {} },
      }),
    }),
    Preset.make('demo.strip', {
      title: 'Notes strip',
      description: 'Every dial notes its own word when pressed.',
      surface: 'strip',
      config: Schema.Struct({ word: Schema.String }),
      tile: ({ word }, { dials }) =>
        Array.from({ length: dials }, (_, index) => ({
          label: `${word} ${index}`,
          press: { action: 'demo.note', input: { gesture: `${word} ${index}` } },
        })),
    }),
    // Like the mixer: empty slots, then a master on the last dial.
    Preset.make('demo.mixer', {
      title: 'Mixer',
      description: 'Empty slots, then a level.',
      surface: 'strip',
      tile: (_, { dials }) => [
        ...Array.from({ length: dials - 1 }, () => ({
          show: { operation: 'demo.empty', input: {} },
        })),
        { show: { operation: 'demo.level', input: {} } },
      ],
    }),
    // An app that lays the screen out itself; its knobs note their turns.
    Preset.make('demo.app', {
      title: 'App',
      description: 'Lays the screen out its own way.',
      surface: 'strip',
      tile: (_, { dials }) =>
        Array.from({ length: dials }, (__, index) => ({
          turn: note(`turn ${index}`),
          show: { operation: 'demo.level', input: {} },
        })),
      screen: () => ({ operation: 'demo.screen', input: {} }),
    }),
    Preset.make('demo.noted', {
      title: 'Note',
      description: 'Notes a word on tap.',
      icon: 'pen',
      surface: 'key',
      config: Schema.Struct({ word: Schema.String }),
      tile: ({ word }) => ({ tap: { action: 'demo.note', input: { gesture: word } } }),
    }),
  ],
});
const demo = Effect.gen(function* () {
  const lamp = yield* SubscriptionRef.make(false);
  const toggles = yield* Ref.make(0);
  const notes = yield* Ref.make<ReadonlyArray<string>>([]);
  const screen = yield* SubscriptionRef.make<Screen>([]);
  const layer = Demo.toLayer(
    Effect.succeed({
      'demo.toggle': () =>
        Effect.andThen(
          Ref.update(toggles, (n) => n + 1),
          SubscriptionRef.update(lamp, (on) => !on),
        ),
      'demo.note': ({ gesture }) => Ref.update(notes, (all) => [...all, gesture]),
      'demo.lamp': () => SubscriptionRef.changes(lamp),
      'demo.level': () => Stream.succeed(40),
      'demo.empty': () => Stream.succeed(null),
      'demo.screen': () => SubscriptionRef.changes(screen),
    }),
  );
  return { layer, toggles, notes, screen };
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
        Layer.provide([
          mock.layer,
          Layer.succeedContext(store),
          NodeServices.layer,
          FetchHttpClient.layer,
        ]),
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

/** Waits until the mock deck has had no write for a while: the painter is idle. */
const settled = (mock: ReturnType<typeof Mock.make>) =>
  Effect.gen(function* () {
    let seen = -1;
    while (seen !== mock.writes.length) {
      seen = mock.writes.length;
      yield* Effect.sleep('300 millis');
    }
  });

it.live(
  'the deck ends up showing exactly what a fresh draw shows, however many partial writes got it there',
  () =>
    Effect.gen(function* () {
      const { layer: plugins } = yield* demo;
      const store = yield* Layer.build(Store.layerMemory);
      const engine = (mock: ReturnType<typeof Mock.make>) =>
        Engine.layer({ scan: '10 millis' }).pipe(
          Layer.provideMerge(plugins),
          Layer.provideMerge(Registry.layer),
          Layer.provide([
            mock.layer,
            Layer.succeedContext(store),
            NodeServices.layer,
            FetchHttpClient.layer,
          ]),
        );
      const live = Mock.make();
      yield* Effect.scoped(
        Effect.gen(function* () {
          const context = yield* Layer.build(engine(live));
          const registry = Context.get(context, Registry);
          yield* Context.get(context, DeckState).save(profile);
          yield* eventually(
            'the deck is drawn',
            Effect.sync(() => (keyWrites(live, 35) > 0 ? true : undefined)),
          );
          yield* settled(live);
          // Panels open and close over the strip, keys change: each writes only what differs.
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
      // A fresh engine on the same state draws every surface whole.
      const fresh = Mock.make();
      yield* Effect.scoped(
        Effect.gen(function* () {
          yield* Layer.build(engine(fresh));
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

it.live('the knobs and the touch screen take every hardware gesture', () =>
  Effect.gen(function* () {
    const mock = Mock.make();
    const { layer: plugins, notes } = yield* demo;
    const context = yield* Layer.build(
      Engine.layer({ scan: '10 millis' }).pipe(
        Layer.provideMerge(plugins),
        Layer.provideMerge(Registry.layer),
        Layer.provide([mock.layer, Store.layerMemory, NodeServices.layer, FetchHttpClient.layer]),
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
          Layer.provide([mock.layer, Store.layerMemory, NodeServices.layer, FetchHttpClient.layer]),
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
      // Drawn as one image over segments 1 to 4; only the columns it changes are written.
      const strip = (write: Mock.Write) =>
        write.kind === 'lcd' ? { from: write.x, to: write.x + write.image.width } : undefined;
      yield* eventually(
        'the panel is drawn over segments 1 to 4',
        Effect.sync(() => (mock.writes.some((write) => strip(write)) ? true : undefined)),
      );
      for (const write of mock.writes) {
        const span = strip(write);
        if (span) assert.isTrue(span.from >= 200 && span.to <= 1000, `${span.from}..${span.to}`);
      }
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
            mock.writes.some((write) => {
              const span = strip(write);
              return span !== undefined && span.from < x + 200 && span.to > x;
            }),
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

/**
 * What the Studio sees: the painter's surfaces, kept up to date as they
 * change, exactly as the Studio's mirror receives them over RPC.
 */
const mirrorOf = (painter: Painter['Service']) =>
  Effect.gen(function* () {
    const surfaces = yield* Ref.make<Readonly<Record<string, SurfaceNode>>>({});
    yield* painter.surfaces.pipe(
      Stream.runForEach((change) =>
        Ref.update(surfaces, (all) => {
          if (change._tag === 'Drawn') return { ...all, [change.surface]: change.node };
          const { [change.surface]: _, ...rest } = all;
          return rest;
        }),
      ),
      Effect.forkScoped,
    );
    /** Every element of a surface, depth first. */
    const elements = (node: SurfaceNode | undefined): ReadonlyArray<Exclude<SurfaceNode, string>> =>
      node === undefined || typeof node === 'string'
        ? []
        : [node, ...node.children.flatMap(elements)];
    const text = (node: SurfaceNode | undefined): string =>
      node === undefined ? '' : typeof node === 'string' ? node : node.children.map(text).join('');
    return {
      surface: (name: string) => Effect.map(Ref.get(surfaces), (all) => all[name]),
      names: Effect.map(Ref.get(surfaces), Object.keys),
      elements,
      text,
    };
  });

it.live('works with the deck unplugged: the Studio mirrors it, presses from it run', () =>
  Effect.gen(function* () {
    const mock = Mock.make();
    yield* mock.unplug;
    const { layer: plugins, toggles } = yield* demo;
    const context = yield* Layer.build(
      Engine.layer({ scan: '10 millis' }).pipe(
        Layer.provideMerge(plugins),
        Layer.provideMerge(Registry.layer),
        Layer.provide([mock.layer, Store.layerMemory, NodeServices.layer, FetchHttpClient.layer]),
      ),
    );
    const state = Context.get(context, DeckState);
    const registry = Context.get(context, Registry);
    const backend = Context.get(context, DeckBackend);
    const painter = Context.get(context, Painter);
    yield* state.save(profile);
    const mirror = yield* mirrorOf(painter);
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
    yield* eventually(
      'the Studio sees the lamp off on key 0',
      Effect.map(mirror.surface('key:0'), (node) =>
        mirror.text(node).includes('Off') ? true : undefined,
      ),
    );
    // A click in the Studio is a press as the device reports it.
    yield* painter.input({ _tag: 'KeyDown', key: 0 });
    yield* painter.input({ _tag: 'KeyUp', key: 0 });
    yield* eventually(
      'the lamp toggles',
      Effect.map(Ref.get(toggles), (count) => (count === 1 ? true : undefined)),
    );
    yield* eventually(
      'the Studio sees the lamp on',
      Effect.map(mirror.surface('key:0'), (node) =>
        mirror.text(node).includes('On') ? true : undefined,
      ),
    );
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

it.live('the Studio sees every press, turn and hold the device makes, as it happens', () =>
  Effect.gen(function* () {
    const mock = Mock.make();
    const { layer: plugins } = yield* demo;
    const context = yield* Layer.build(
      Engine.layer({ scan: '10 millis' }).pipe(
        Layer.provideMerge(plugins),
        Layer.provideMerge(Registry.layer),
        Layer.provide([mock.layer, Store.layerMemory, NodeServices.layer, FetchHttpClient.layer]),
      ),
    );
    yield* Context.get(context, DeckState).save(profile);
    const mirror = yield* mirrorOf(Context.get(context, Painter));
    const activity = (name: string) =>
      Effect.map(
        mirror.surface(name),
        (node) =>
          mirror.elements(node).find((element) => element.attrs['data-activity'] !== undefined)
            ?.attrs['data-activity'],
      );
    /** The knob's angle and whether it is drawn held down. */
    const knob = (index: number) =>
      Effect.map(mirror.surface(`knob:${index}`), (node) => {
        const all = mirror.elements(node);
        const rotor = all.find((element) => element.tag === 'g')?.attrs['transform'] ?? '';
        const angle = /^rotate\((-?\d+) 32 32\)$/.exec(rotor)?.[1];
        return {
          angle: angle === undefined ? undefined : Number(angle),
          down: all.find((element) => element.tag === 'svg')?.attrs['data-down'] !== undefined,
        };
      });
    const until = <A>(what: string, read: Effect.Effect<A>, check: (value: A) => boolean) =>
      eventually(
        what,
        Effect.map(read, (value) => (check(value) ? true : undefined)),
      );

    // A key held on the device is drawn held in the Studio until released.
    yield* until('key 0 is drawn', activity('key:0'), (value) => value === 'idle');
    yield* mock.input({ _tag: 'KeyDown', key: 0 });
    yield* until('key 0 is drawn pressed', activity('key:0'), (value) => value === 'pressed');
    yield* mock.input({ _tag: 'KeyUp', key: 0 });
    yield* until('key 0 is drawn released', activity('key:0'), (value) => value === 'idle');

    // Knobs: 15° a step, as on the hardware, and held while held.
    yield* until('knob 1 rests', knob(1), ({ angle, down }) => angle === 0 && !down);
    yield* mock.input({ _tag: 'DialRotate', dial: 1, delta: 3 });
    yield* until('knob 1 turned 45°', knob(1), ({ angle }) => angle === 45);
    yield* mock.input({ _tag: 'DialRotate', dial: 1, delta: -1 });
    yield* until('knob 1 turned back to 30°', knob(1), ({ angle }) => angle === 30);
    yield* mock.input({ _tag: 'DialDown', dial: 1 });
    yield* until('knob 1 is held down', knob(1), ({ down }) => down);
    yield* mock.input({ _tag: 'DialUp', dial: 1 });
    yield* until('knob 1 is released', knob(1), ({ down, angle }) => !down && angle === 30);
    assert.deepStrictEqual(yield* knob(0), { angle: 0, down: false });
  }).pipe(Effect.scoped),
);

it.live('the Studio outlines every input as it comes: empty keys, taps and turns too', () =>
  Effect.gen(function* () {
    const mock = Mock.make();
    const { layer: plugins } = yield* demo;
    const context = yield* Layer.build(
      Engine.layer({ scan: '10 millis' }).pipe(
        Layer.provideMerge(plugins),
        Layer.provideMerge(Registry.layer),
        Layer.provide([mock.layer, Store.layerMemory, NodeServices.layer, FetchHttpClient.layer]),
      ),
    );
    yield* Context.get(context, DeckState).save(profile);
    const mirror = yield* mirrorOf(Context.get(context, Painter));
    /** Whether the surface is drawn and marked as receiving input; undefined until drawn. */
    const marked = (name: string) =>
      Effect.map(mirror.surface(name), (node) =>
        typeof node === 'object' ? node.attrs['data-input'] !== undefined : undefined,
      );
    const until = (what: string, name: string, on: boolean) =>
      eventually(
        what,
        Effect.map(marked(name), (value) => (value === on ? true : undefined)),
      );

    // An empty key, held on the device: outlined until released.
    yield* until('empty key 5 is drawn', 'key:5', false);
    yield* mock.input({ _tag: 'KeyDown', key: 5 });
    yield* until('empty key 5 is outlined', 'key:5', true);
    assert.isFalse(yield* marked('key:4'));
    yield* mock.input({ _tag: 'KeyUp', key: 5 });
    yield* until('empty key 5 is plain again', 'key:5', false);

    // A tap on an empty screen segment is over at once: it flashes, then goes.
    yield* until('screen 2 is drawn', 'screen:2:1', false);
    yield* mock.input({ _tag: 'TouchTap', position: { x: 2 * 200 + 100, y: 50 }, hold: false });
    yield* until('screen 2 flashes', 'screen:2:1', true);
    yield* until('screen 2 is plain again', 'screen:2:1', false);

    // A turn of a knob with nothing bound flashes the knob; a press holds it.
    yield* until('knob 2 is drawn', 'knob:2', false);
    yield* mock.input({ _tag: 'DialRotate', dial: 2, delta: 1 });
    yield* until('knob 2 flashes', 'knob:2', true);
    yield* until('knob 2 is plain again', 'knob:2', false);
    yield* mock.input({ _tag: 'DialDown', dial: 2 });
    yield* until('knob 2 is outlined while held', 'knob:2', true);
    yield* Effect.sleep('400 millis');
    assert.isTrue(yield* marked('knob:2'));
    yield* mock.input({ _tag: 'DialUp', dial: 2 });
    yield* until('knob 2 is plain once released', 'knob:2', false);
  }).pipe(Effect.scoped),
);

it.live('a plugin’s styles draw its own keys on the device, and nothing else', () =>
  Effect.gen(function* () {
    const mock = Mock.make();
    const { layer: plugins } = yield* demo;
    const context = yield* Layer.build(
      Engine.layer({ scan: '10 millis' }).pipe(
        Layer.provideMerge(plugins),
        Layer.provideMerge(Registry.layer),
        Layer.provide([mock.layer, Store.layerMemory, NodeServices.layer, FetchHttpClient.layer]),
      ),
    );
    yield* Context.get(context, DeckState).save(profile);
    /** The colour the device last got at a pixel of a key, near its left edge. */
    const edge = (key: number) =>
      Effect.sync(() => {
        const write = mock.writes.findLast((each) => each.kind === 'key' && each.index === key);
        if (write?.kind !== 'key') return undefined;
        const at = (56 * write.image.width + 6) * 4;
        return Array.from(write.image.data.subarray(at, at + 3));
      });
    const only = (channel: number) => (rgb: ReadonlyArray<number> | undefined) =>
      rgb !== undefined &&
      rgb.every((value, index) => (index === channel ? value > 200 : value < 60));
    const green = only(1);
    const blue = only(2);
    yield* eventually(
      'key 0 is drawn off, in the plugin’s blue',
      Effect.map(edge(0), (rgb) => (blue(rgb) ? true : undefined)),
    );
    yield* mock.input({ _tag: 'KeyDown', key: 0 });
    yield* mock.input({ _tag: 'KeyUp', key: 0 });
    yield* eventually(
      'the lit lamp’s key is green on the device',
      Effect.map(edge(0), (rgb) => (green(rgb) ? true : undefined)),
    );
    // Key 1 opens a page (the deck plugin): the demo plugin's styles don't reach it.
    assert.isDefined(yield* edge(1));
    assert.isFalse(blue(yield* edge(1)));
  }).pipe(Effect.scoped),
);

it.live('a preset key runs once configured; until then it shows “Set up” and runs nothing', () =>
  Effect.gen(function* () {
    const mock = Mock.make();
    const { layer: plugins, toggles, notes } = yield* demo;
    const context = yield* Layer.build(
      Engine.layer({ scan: '10 millis' }).pipe(
        Layer.provideMerge(plugins),
        Layer.provideMerge(Registry.layer),
        Layer.provide([mock.layer, Store.layerMemory, NodeServices.layer, FetchHttpClient.layer]),
      ),
    );
    const state = Context.get(context, DeckState);
    const mirror = yield* mirrorOf(Context.get(context, Painter));
    const page = (keys: Profile['pages'][number]['keys']): Profile => ({
      home: 'home',
      pages: [{ id: 'home', name: 'Home', keys, dials: {} }],
    });
    yield* state.save(
      page({
        '0': { preset: { id: 'demo.lamp-key', config: {} } },
        '1': { preset: { id: 'demo.noted', config: {} }, label: 'Hello' },
      }),
    );
    const text = (name: string) => Effect.map(mirror.surface(name), mirror.text);
    yield* eventually(
      'the lamp preset shows the lamp',
      Effect.map(text('key:0'), (t) => (t.includes('Off') ? true : undefined)),
    );
    yield* eventually(
      'the unconfigured key asks to be set up',
      Effect.map(text('key:1'), (t) =>
        t.includes('Set up') && t.includes('Hello') ? true : undefined,
      ),
    );
    yield* tap(mock, 0);
    yield* eventually(
      'the lamp preset toggles it',
      Effect.map(Ref.get(toggles), (n) => (n === 1 ? true : undefined)),
    );
    yield* tap(mock, 1);
    yield* Effect.sleep('100 millis');
    assert.deepStrictEqual(yield* Ref.get(notes), []);
    // Set up from the Studio: its config saved, the key runs.
    yield* state.save(
      page({
        '0': { preset: { id: 'demo.lamp-key', config: {} } },
        '1': { preset: { id: 'demo.noted', config: { word: 'hi' } }, label: 'Hello' },
      }),
    );
    yield* eventually(
      'the configured key no longer asks',
      Effect.map(text('key:1'), (t) => (t.includes('Set up') ? undefined : true)),
    );
    yield* tap(mock, 1);
    yield* eventually(
      'it runs with its config',
      Effect.map(Ref.get(notes), (all) => (all.includes('hi') ? true : undefined)),
    );
  }).pipe(Effect.scoped),
);

it.live('a strip preset fills every dial of its page; a dial set on the page overrides it', () =>
  Effect.gen(function* () {
    const mock = Mock.make();
    const { layer: plugins, notes } = yield* demo;
    const context = yield* Layer.build(
      Engine.layer({ scan: '10 millis' }).pipe(
        Layer.provideMerge(plugins),
        Layer.provideMerge(Registry.layer),
        Layer.provide([mock.layer, Store.layerMemory, NodeServices.layer, FetchHttpClient.layer]),
      ),
    );
    const state = Context.get(context, DeckState);
    const mirror = yield* mirrorOf(Context.get(context, Painter));
    const text = (name: string) => Effect.map(mirror.surface(name), mirror.text);
    const strip = (config: Schema.Json): Profile => ({
      home: 'home',
      pages: [
        {
          id: 'home',
          name: 'Home',
          keys: {},
          dials: { '1': { press: note('own dial') } },
          strip: { id: 'demo.strip', config },
        },
      ],
    });
    const press = (dial: number) =>
      Effect.andThen(mock.input({ _tag: 'DialDown', dial }), mock.input({ _tag: 'DialUp', dial }));
    yield* state.save(strip({}));
    yield* eventually(
      'the unconfigured strip asks to be set up',
      Effect.map(text('screen:0:1'), (t) => (t.includes('Set up') ? true : undefined)),
    );
    yield* press(2);
    yield* Effect.sleep('100 millis');
    assert.deepStrictEqual(yield* Ref.get(notes), []);
    yield* state.save(strip({ word: 'hi' }));
    yield* eventually(
      'every dial is the strip’s',
      Effect.map(text('screen:5:1'), (t) => (t.includes('hi 5') ? true : undefined)),
    );
    yield* press(2);
    yield* press(1);
    yield* eventually(
      'the strip’s dial and the page’s own one both run',
      Effect.map(Ref.get(notes), (all) =>
        all.includes('hi 2') && all.includes('own dial') ? true : undefined,
      ),
    );
    assert.notInclude(yield* Ref.get(notes), 'hi 1');
  }).pipe(Effect.scoped),
);

it.live('a strip app lays the screen out itself, live, and its regions take the touches', () =>
  Effect.gen(function* () {
    const mock = Mock.make();
    const { layer: plugins, notes, screen } = yield* demo;
    const context = yield* Layer.build(
      Engine.layer({ scan: '10 millis' }).pipe(
        Layer.provideMerge(plugins),
        Layer.provideMerge(Registry.layer),
        Layer.provide([mock.layer, Store.layerMemory, NodeServices.layer, FetchHttpClient.layer]),
      ),
    );
    const mirror = yield* mirrorOf(Context.get(context, Painter));
    const drawn = Effect.map(mirror.names, (names) =>
      names.filter((name) => name.startsWith('screen:')).toSorted(),
    );
    const level = { operation: 'demo.level', input: {} };
    yield* SubscriptionRef.set(screen, [
      { span: 1, show: level, touch: note('first') },
      { span: 4, panel: { operation: 'demo.lamp', input: {} }, touch: note('panel') },
      { span: 1, show: level },
    ]);
    yield* Context.get(context, DeckState).save({
      home: 'home',
      pages: [
        { id: 'home', name: 'Home', keys: {}, dials: {}, strip: { id: 'demo.app', config: {} } },
      ],
    });
    yield* eventually(
      'the app’s regions are drawn, nothing else',
      Effect.map(drawn, (names) =>
        names.join() === 'screen:0:1,screen:1:4,screen:5:1' ? true : undefined,
      ),
    );
    // A touch anywhere over the panel reaches it; one on the first segment reaches that.
    yield* mock.input({ _tag: 'TouchTap', position: { x: 3 * 200 + 50, y: 50 }, hold: false });
    yield* mock.input({ _tag: 'TouchTap', position: { x: 20, y: 50 }, hold: false });
    yield* eventually(
      'both ran their own binding',
      Effect.map(Ref.get(notes), (all) =>
        all.includes('panel') && all.includes('first') ? true : undefined,
      ),
    );
    // A knob under the panel shows its value there; its turn runs the knob's own binding.
    const panelText = Effect.map(mirror.surface('screen:1:4'), mirror.text);
    yield* mock.input({ _tag: 'DialRotate', dial: 3, delta: 1 });
    yield* eventually(
      'the panel shows the turning knob',
      Effect.map(panelText, (t) => (t.includes('40 %') ? true : undefined)),
    );
    yield* eventually(
      'the knob’s turn ran',
      Effect.map(Ref.get(notes), (all) => (all.includes('turn 3') ? true : undefined)),
    );
    // The app changes its mind: the regions follow, and the screen is always covered.
    yield* SubscriptionRef.set(screen, [{ span: 2, show: level }]);
    yield* eventually(
      'the new layout replaces the old one, empty past its end',
      Effect.map(drawn, (names) =>
        names.join() === 'screen:0:2,screen:2:1,screen:3:1,screen:4:1,screen:5:1'
          ? true
          : undefined,
      ),
    );
  }).pipe(Effect.scoped),
);

it.live(
  'a knob turned under a panel shows its value on the panel, as on its own segment',
  () =>
    Effect.gen(function* () {
      const mock = Mock.make();
      const { layer: plugins } = yield* demo;
      const context = yield* Layer.build(
        Engine.layer({ scan: '10 millis' }).pipe(
          Layer.provideMerge(plugins),
          Layer.provideMerge(Registry.layer),
          Layer.provide([mock.layer, Store.layerMemory, NodeServices.layer, FetchHttpClient.layer]),
        ),
      );
      const state = Context.get(context, DeckState);
      const registry = Context.get(context, Registry);
      const mirror = yield* mirrorOf(Context.get(context, Painter));
      yield* state.save({
        home: 'home',
        pages: [
          {
            id: 'home',
            name: 'Home',
            keys: {},
            dials: {
              '2': { turn: note('turned'), show: { operation: 'demo.level', input: {} } },
              '5': { turn: note('outside'), show: { operation: 'demo.level', input: {} } },
            },
          },
        ],
      });
      yield* registry.invoke('deck.show-panel', {
        operation: 'demo.lamp',
        from: 1,
        span: 4,
        seconds: 0,
      });
      const panelText = Effect.map(mirror.surface('screen:1:4'), mirror.text);
      yield* eventually(
        'the panel is open',
        Effect.map(panelText, (t) => (t.includes('Lamp') ? true : undefined)),
      );
      // A knob outside the panel shows on its own segment, not on the panel.
      yield* mock.input({ _tag: 'DialRotate', dial: 5, delta: 1 });
      yield* Effect.sleep('150 millis');
      assert.notInclude(yield* panelText, '40 %');
      yield* mock.input({ _tag: 'DialRotate', dial: 2, delta: 1 });
      yield* eventually(
        'the panel shows the turning knob’s value',
        Effect.map(panelText, (t) => (t.includes('40 %') ? true : undefined)),
      );
      yield* eventually(
        'and lets it go once the knob rests',
        Effect.map(panelText, (t) => (t.includes('40 %') ? undefined : true)),
      );
    }).pipe(Effect.scoped),
  20_000,
);

it.live('a profile exported through the Registry imports back, with what won’t work said', () =>
  Effect.gen(function* () {
    const mock = Mock.make();
    const { layer: plugins } = yield* demo;
    const context = yield* Layer.build(
      Engine.layer({ scan: '10 millis' }).pipe(
        Layer.provideMerge(plugins),
        Layer.provideMerge(Registry.layer),
        Layer.provide([mock.layer, Store.layerMemory, NodeServices.layer, FetchHttpClient.layer]),
      ),
    );
    const state = Context.get(context, DeckState);
    const registry = Context.get(context, Registry);
    yield* state.save(profile);
    const exported = (yield* registry.invoke('deck.export-profile', {})) as {
      readonly kind: string;
      readonly plugins: ReadonlyArray<string>;
      readonly profile: Profile;
    };
    assert.strictEqual(exported.kind, 'systemcontrol.profile');
    assert.deepStrictEqual(exported.plugins, ['deck', 'demo']);
    // Elsewhere, someone added an OBS key and sent the file back.
    const home = exported.profile.pages[0];
    const edited = {
      ...exported,
      profile: {
        ...exported.profile,
        pages: [
          { ...home, keys: { ...home?.keys, '9': { tap: { action: 'obs.record', input: {} } } } },
          ...exported.profile.pages.slice(1),
        ],
      },
    };
    const { warnings } = (yield* registry.invoke('deck.import-profile', { file: edited })) as {
      readonly warnings: ReadonlyArray<string>;
    };
    assert.lengthOf(warnings, 1);
    assert.include(warnings[0], 'obs');
    const saved = yield* state.profile.get;
    assert.deepStrictEqual(saved.pages[0]?.keys['9'], { tap: { action: 'obs.record', input: {} } });
    // A file that isn't a profile is refused before anything is saved.
    const refused = yield* Effect.flip(
      registry.invoke('deck.import-profile', { file: { kind: 'nope' } }),
    );
    assert.strictEqual(refused.reason, 'InvalidInput');
    assert.deepStrictEqual(yield* state.profile.get, saved);
  }).pipe(Effect.scoped),
);

it.live('a panel opened over a strip app covers only its empty slots, never its master', () =>
  Effect.gen(function* () {
    const mock = Mock.make();
    const { layer: plugins } = yield* demo;
    const context = yield* Layer.build(
      Engine.layer({ scan: '10 millis' }).pipe(
        Layer.provideMerge(plugins),
        Layer.provideMerge(Registry.layer),
        Layer.provide([mock.layer, Store.layerMemory, NodeServices.layer, FetchHttpClient.layer]),
      ),
    );
    const state = Context.get(context, DeckState);
    const registry = Context.get(context, Registry);
    yield* state.save({
      home: 'home',
      pages: [
        { id: 'home', name: 'Home', keys: {}, dials: {}, strip: { id: 'demo.mixer', config: {} } },
      ],
    });
    // Opened from slot 2, four wide: right over 3 and 4, then left over 1; dial 5 is the master.
    yield* registry.invoke('deck.show-panel', {
      operation: 'demo.lamp',
      around: 2,
      span: 4,
      seconds: 0,
    });
    const open = yield* SubscriptionRef.get(state.panel);
    assert.deepInclude(open, { from: 1, span: 4 });
  }).pipe(Effect.scoped),
);
