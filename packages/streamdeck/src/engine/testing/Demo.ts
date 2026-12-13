import * as Action from '@systemcontrol/core/contract/Action.ts';
import * as Plugin from '@systemcontrol/core/contract/Plugin.ts';
import * as Preset from '@systemcontrol/core/contract/Preset.ts';
import * as Source from '@systemcontrol/core/contract/Source.ts';
import { Screen } from '@systemcontrol/core/contract/Strip.ts';
import { Effect, Ref, Schedule, Schema, Stream, SubscriptionRef } from 'effect';
import type { Profile } from '../../profile/Profile.ts';
import type * as Mock from '../../device/Mock.ts';

/** A demo plugin, a profile and helpers shared by the engines' end-to-end tests. */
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
export const Demo = Plugin.make('demo', {
  title: 'Demo',
  description: 'A lamp to toggle.',
  // A plugin's own look: a lit lamp's key turns green, and only its key.
  styles: `.deck-face { background-color: #0000ff; }
.deck-face[data-look='lit'] { background-color: #00ff00; }`,
  // The same, for a deck drawn on a canvas.
  looks: [
    { face: { backgroundColor: '#0000ff' } },
    { when: { look: 'lit' }, face: { backgroundColor: '#00ff00' } },
  ],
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
export const demo = Effect.gen(function* () {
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

export const click = {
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
export const note = (gesture: string) => ({ action: 'demo.note', input: { gesture } });

export const profile: Profile = {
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

export const eventually = <A, E>(what: string, check: Effect.Effect<A | undefined, E>) =>
  check.pipe(
    Effect.flatMap((value) =>
      value === undefined ? Effect.fail('pending' as const) : Effect.succeed(value),
    ),
    Effect.retry(Schedule.spaced('10 millis')),
    Effect.timeout('5 seconds'),
    Effect.catch(() => Effect.die(new Error(`Timed out waiting until ${what}`))),
  );
export const tap = (mock: ReturnType<typeof Mock.make>, key: number) =>
  Effect.andThen(mock.input({ _tag: 'KeyDown', key }), mock.input({ _tag: 'KeyUp', key }));
export const keyWrites = (mock: ReturnType<typeof Mock.make>, key: number) =>
  mock.writes.filter((write) => write.kind === 'key' && write.index === key).length;

/** Waits until the mock deck has had no write for a while: the painter is idle. */
export const settled = (mock: ReturnType<typeof Mock.make>) =>
  Effect.gen(function* () {
    let seen = -1;
    while (seen !== mock.writes.length) {
      seen = mock.writes.length;
      yield* Effect.sleep('300 millis');
    }
  });
