import { NodeServices } from '@effect/platform-node';
import { it } from '@effect/vitest';
import * as Action from '@systemcontrol/core/contract/Action.ts';
import * as Plugin from '@systemcontrol/core/contract/Plugin.ts';
import * as Source from '@systemcontrol/core/contract/Source.ts';
import { Registry } from '@systemcontrol/core/registry/Registry.ts';
import { Store } from '@systemcontrol/core/store/Store.ts';
import { Context, Effect, Layer, Schema, Stream, SubscriptionRef } from 'effect';
import { FetchHttpClient } from 'effect/http';
import { Deck, type Options } from '../device/Deck.ts';
import { Driver } from '../device/Device.ts';
import * as Mock from '../device/Mock.ts';
import * as Engine from '../engine/Engine.ts';
import { eventually } from '../engine/testing/Demo.ts';
import type { Profile } from '../profile/Profile.ts';
import { DeckState } from '../profile/DeckState.ts';
import * as CanvasEngine from './CanvasEngine.ts';

/**
 * The same deck, measured on both engines with the mock deck: a replug (every
 * key and the whole strip sent again), one key's face changing, and one
 * strip level changing. Times run from the cause (the deck connected, the
 * source changed) to the device's last write. Run with `BENCH=1`.
 */

const icons = ['lamp', 'cpu', 'volume-2', 'play', 'pause', 'hash', 'folder', 'wifi', 'sun'];
const Lamp = Source.make('bench.lamp', {
  title: 'Lamp',
  description: 'A lamp.',
  value: Schema.Boolean,
  present: (on) => ({
    icon: 'lamp',
    title: 'Lamp',
    value: on ? 'On' : 'Off',
    tone: on ? 'active' : 'neutral',
  }),
});
const Stat = Source.make('bench.stat', {
  title: 'Stat',
  description: 'A key with an icon, a value and a load.',
  input: Schema.Struct({ index: Schema.Int }),
  value: Schema.Int,
  present: (index) => ({
    icon: icons[index % icons.length] ?? 'hash',
    title: `Stat ${index}`,
    value: `${(index * 7) % 100} %`,
    ...(index % 3 === 0 ? { fill: ((index * 7) % 100) / 100, tone: 'warning' as const } : {}),
    ...(index % 4 === 1 ? { progress: 0.4 } : {}),
  }),
});
const Level = Source.make('bench.level', {
  title: 'Level',
  description: 'A volume with a gauge.',
  input: Schema.Struct({ dial: Schema.Int }),
  value: Schema.Int,
  present: (level) => ({
    icon: 'volume-2',
    title: 'App',
    value: `${level} %`,
    gauge: { value: level / 200, mark: 0.5 },
  }),
});
const Bench = Plugin.make('bench', {
  title: 'Bench',
  description: 'A full deck.',
  actions: [Action.make('bench.toggle', { title: 'Toggle', description: 'Toggles the lamp.' })],
  sources: [Lamp, Stat, Level],
});
const plugin = Effect.gen(function* () {
  const lamp = yield* SubscriptionRef.make(false);
  const level = yield* SubscriptionRef.make(40);
  const layer = Bench.toLayer(
    Effect.succeed({
      'bench.toggle': () => SubscriptionRef.update(lamp, (on) => !on),
      'bench.lamp': () => SubscriptionRef.changes(lamp),
      'bench.stat': ({ index }) => Stream.succeed(index),
      'bench.level': ({ dial }) =>
        dial === 0 ? SubscriptionRef.changes(level) : Stream.succeed(40 + dial * 10),
    }),
  );
  return { layer, lamp, level };
});
const profile: Profile = {
  home: 'home',
  pages: [
    {
      id: 'home',
      name: 'Home',
      keys: Object.fromEntries(
        Array.from({ length: 36 }, (_, index) => [
          String(index),
          index === 0
            ? {
                tap: { action: 'bench.toggle', input: {} },
                show: { operation: 'bench.lamp', input: {} },
              }
            : { show: { operation: 'bench.stat', input: { index } } },
        ]),
      ),
      dials: Object.fromEntries(
        Array.from({ length: 6 }, (_, dial) => [
          String(dial),
          { show: { operation: 'bench.level', input: { dial } } },
        ]),
      ),
    },
  ],
};

interface Stamp {
  readonly kind: 'key' | 'lcd';
  readonly index: number;
  readonly width: number;
  readonly at: number;
}

/** The mock deck, with the time of every write. */
const timedMock = () => {
  const mock = Mock.make();
  const stamps: Array<Stamp> = [];
  const layer = Layer.effect(
    Driver,
    Effect.gen(function* () {
      const inner = yield* Driver;
      return Driver.of({
        list: inner.list,
        open: (info, observer) =>
          Effect.map(inner.open(info, observer), (connection) => ({
            ...connection,
            key: (index, image) =>
              Effect.tap(connection.key(index, image), () =>
                Effect.sync(
                  () =>
                    void stamps.push({
                      kind: 'key',
                      index,
                      width: image.width,
                      at: performance.now(),
                    }),
                ),
              ),
            lcd: (x, image) =>
              Effect.tap(connection.lcd(x, image), () =>
                Effect.sync(
                  () =>
                    void stamps.push({
                      kind: 'lcd',
                      index: x,
                      width: image.width,
                      at: performance.now(),
                    }),
                ),
              ),
          })),
      });
    }),
  ).pipe(Layer.provide(mock.layer));
  return { mock, stamps, layer };
};

const median = (values: ReadonlyArray<number>) => {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)] ?? Number.NaN;
};

/** Waits until no write came for `quiet` ms; the time of the last one. */
const quiet = (stamps: ReadonlyArray<Stamp>, quietMs = 150) =>
  Effect.gen(function* () {
    let seen = -1;
    while (seen !== stamps.length) {
      seen = stamps.length;
      yield* Effect.sleep(`${quietMs} millis`);
    }
  });

/** Whether the writes cover the whole strip, 1200 columns. */
const wholeStrip = (stamps: ReadonlyArray<Stamp>) => {
  const covered = new Uint8Array(1200);
  for (const stamp of stamps)
    if (stamp.kind === 'lcd') covered.fill(1, stamp.index, stamp.index + stamp.width);
  return covered.every((column) => column === 1);
};

const run = <E, R>(
  name: string,
  engine: (options: Options) => Layer.Layer<Deck | DeckState, E, R>,
  rounds: number,
) =>
  Effect.gen(function* () {
    const { mock, stamps, layer: driver } = timedMock();
    const bench = yield* plugin;
    const context = yield* Layer.build(
      engine({ scan: '5 millis' }).pipe(
        Layer.provideMerge(bench.layer),
        Layer.provideMerge(Registry.layer),
        Layer.provide([driver, Store.layerMemory, NodeServices.layer, FetchHttpClient.layer]),
      ),
    );
    const deck = Context.get(context, Deck);
    const registry = Context.get(context, Registry);
    let connected = 0;
    yield* SubscriptionRef.changes(deck.status).pipe(
      Stream.runForEach((status) =>
        Effect.sync(() => {
          if (status._tag === 'Connected') connected = performance.now();
        }),
      ),
      Effect.forkScoped,
    );
    const saved = performance.now();
    yield* Context.get(context, DeckState).save(profile);
    yield* eventually(
      'the deck is drawn',
      Effect.sync(() =>
        new Set(stamps.filter((s) => s.kind === 'key').map((s) => s.index)).size === 36
          ? true
          : undefined,
      ),
    );
    yield* quiet(stamps, 400);
    const cold = (stamps.at(-1)?.at ?? saved) - saved;

    const replug: Array<number> = [];
    for (let round = 0; round < rounds; round++) {
      yield* mock.unplug;
      yield* Effect.sleep('20 millis');
      const from = stamps.length;
      yield* mock.plug;
      yield* eventually(
        'every key is sent again',
        Effect.sync(() =>
          new Set(
            stamps
              .slice(from)
              .filter((s) => s.kind === 'key')
              .map((s) => s.index),
          ).size === 36 && wholeStrip(stamps.slice(from))
            ? true
            : undefined,
        ),
      );
      yield* quiet(stamps);
      replug.push((stamps.at(-1)?.at ?? 0) - connected);
    }

    const key: Array<number> = [];
    const keyWrites: Array<number> = [];
    for (let round = 0; round < rounds; round++) {
      const from = stamps.length;
      const started = performance.now();
      yield* registry.invoke('bench.toggle', {});
      yield* eventually(
        'key 0 is sent',
        Effect.sync(() =>
          stamps.slice(from).some((s) => s.kind === 'key' && s.index === 0) ? true : undefined,
        ),
      );
      yield* quiet(stamps);
      key.push((stamps.at(-1)?.at ?? 0) - started);
      keyWrites.push(stamps.length - from);
    }

    const strip: Array<number> = [];
    const columns: Array<number> = [];
    for (let round = 0; round < rounds; round++) {
      const from = stamps.length;
      const started = performance.now();
      yield* SubscriptionRef.update(bench.level, (level) => (level >= 190 ? 40 : level + 7));
      yield* eventually(
        'the strip is sent',
        Effect.sync(() => (stamps.slice(from).some((s) => s.kind === 'lcd') ? true : undefined)),
      );
      yield* quiet(stamps);
      strip.push((stamps.at(-1)?.at ?? 0) - started);
      columns.push(
        stamps.slice(from).reduce((sum, s) => sum + (s.kind === 'lcd' ? s.width : 0), 0),
      );
    }
    const ms = (value: number) => `${value.toFixed(1)} ms`;
    return `| ${name} | ${ms(cold)} | ${ms(median(replug))} (${ms(Math.min(...replug))}–${ms(Math.max(...replug))}) | ${ms(median(key))}, ${median(keyWrites)} write(s) | ${ms(median(strip))}, ${median(columns)} columns × 100 px |`;
  }).pipe(Effect.scoped);

it.live.skipIf(process.env['BENCH'] === undefined)(
  'bench: Takumi vs effect-ui-canvas on the mock deck',
  () =>
    Effect.gen(function* () {
      const rounds = Number(process.env['BENCH_ROUNDS'] ?? 15);
      // Warm both up once (JIT, fonts, caches), then measure.
      yield* run('warm-up takumi', Engine.layer, 2);
      yield* run('warm-up canvas', CanvasEngine.layer, 2);
      const rows = [
        yield* run('Takumi (HTML + deck.css)', Engine.layer, rounds),
        yield* run('effect-ui-canvas (yumcss)', CanvasEngine.layer, rounds),
      ];
      yield* Effect.log(
        [
          `\n${rounds} rounds, medians (min–max for the replug)`,
          '| engine | first draw (save → last write) | replug: connected → last write | one key face changes | one strip level changes |',
          '| --- | ---: | ---: | ---: | ---: |',
          ...rows,
        ].join('\n'),
      );
    }),
  600_000,
);
