import * as Telemetry from '@systemcontrol/core/telemetry/Telemetry.ts';
import { Clock, Context, Effect, Layer, Metric, Queue, Stream, SubscriptionRef } from 'effect';
import { Renderer } from 'effect/ui';
import { Deck } from '../device/Deck.ts';
import { keyCount, type Input, type Layout } from '../device/Device.ts';
import type { SurfaceChange } from '../surfaces/Surface.ts';
import { DeckView } from '../surfaces/DeckView.ts';
import { DeckHost, type Frame } from './DeckHost.ts';
import { Raster, type RasterError } from './Raster.ts';
import { DeckStyle } from './DeckStyle.ts';

const pointer = (x = 0) =>
  ({
    button: 0,
    x,
    y: 0,
    shift: false,
    ctrl: false,
    alt: false,
    meta: false,
    pointerId: 1,
    pointerType: 'touch',
  }) as const;
const arrow = (key: 'ArrowUp' | 'ArrowDown') => ({
  key,
  code: key,
  shift: false,
  ctrl: false,
  alt: false,
  meta: false,
  repeat: false,
  composing: false,
});

const segmentWidth = (layout: Layout) =>
  layout.lcd && layout.dials > 0 ? Math.floor(layout.lcd.width / layout.dials) : 0;

/**
 * Hardware input, delivered to the deck view as the browser delivers it: a
 * key or a knob is pressed and released, a turn is an arrow key on the knob,
 * a screen tap is a press and release where the finger was, a long press is
 * a right-click and a swipe is a press that moved. The view's state machines
 * then recognise holds, double presses and push-turns the same way for both.
 */
export const route = (host: DeckHost['Service'], layout: Layout, input: Input) => {
  // The screen segment under a touch, or the panel covering it.
  const segment = (x: number) => {
    const width = segmentWidth(layout);
    if (width <= 0) return undefined;
    const at = Math.min(layout.dials - 1, Math.floor(x / width));
    const names = host.names();
    return names.includes(`dial:${at}`)
      ? `dial:${at}`
      : names.find((name) => {
          const [kind, from, span] = name.split(':');
          return kind === 'panel' && at >= Number(from) && at < Number(from) + Number(span);
        });
  };
  switch (input._tag) {
    case 'KeyDown':
      return void host.fire(`key:${input.key}`, 'pointerdown', pointer());
    case 'KeyUp':
      return void host.fire(`key:${input.key}`, 'pointerup', pointer());
    case 'DialDown':
      return void host.fire(`knob:${input.dial}`, 'pointerdown', pointer());
    case 'DialUp':
      return void host.fire(`knob:${input.dial}`, 'pointerup', pointer());
    case 'DialRotate':
      for (let step = 0; step < Math.abs(input.delta); step++)
        host.fire(
          `knob:${input.dial}`,
          'keydown',
          arrow(input.delta > 0 ? 'ArrowUp' : 'ArrowDown'),
        );
      return;
    case 'TouchTap': {
      const at = segment(input.position.x);
      if (at === undefined) return;
      if (input.hold) return void host.fire(at, 'contextmenu', pointer(input.position.x));
      host.fire(at, 'pointerdown', pointer(input.position.x));
      return void host.fire(at, 'pointerup', pointer(input.position.x));
    }
    case 'TouchSwipe': {
      const at = segment(input.from.x);
      if (at === undefined) return;
      host.fire(at, 'pointerdown', pointer(input.from.x));
      return void host.fire(at, 'pointerup', pointer(input.to.x));
    }
  }
};

/** The deck's render loop: frames drawn, and the time to rasterise and to write each. */
export const framesDrawn = Metric.counter('deck.frames', {
  description: 'Surfaces drawn on the device, by kind (key, dial, panel).',
  incremental: true,
});
export const rasterDuration = Metric.timer('deck.raster.duration', {
  description: 'Time to rasterise a surface, by kind.',
});
export const writeDuration = Metric.timer('deck.write.duration', {
  description: 'Time to write a surface to the device, by kind.',
});
export const inputs = Metric.counter('deck.inputs', {
  description: 'Input from the device and the Studio, by kind (KeyDown, DialRotate…).',
  incremental: true,
});

/** Rasterises a surface, then writes it, timing both for the render metrics. */
const draw = <I>(
  kind: string,
  rasterise: Effect.Effect<I, RasterError>,
  write: (image: I) => Effect.Effect<void, unknown>,
) =>
  Effect.gen(function* () {
    const started = yield* Clock.currentTimeMillis;
    const image = yield* rasterise;
    const rasterised = yield* Clock.currentTimeMillis;
    yield* write(image);
    const written = yield* Clock.currentTimeMillis;
    yield* Metric.update(Metric.withAttributes(framesDrawn, { kind }), 1);
    yield* Telemetry.time(rasterDuration, started, rasterised, { kind });
    yield* Telemetry.time(writeDuration, rasterised, written, { kind });
  });

/**
 * The deck's single interaction state: one deck view, mounted on DeckHost.
 * It drives the device (each changed surface rasterised, everything repainted
 * after a replug) and the Studio, which mirrors its surfaces and sends input
 * shaped like the hardware's. So a press anywhere shows everywhere.
 */
export class Painter extends Context.Service<
  Painter,
  {
    /** Every surface now, then each one drawn or removed. */
    readonly surfaces: Stream.Stream<SurfaceChange>;
    /** The stylesheet the surfaces are drawn with, now and as it changes. */
    readonly css: Stream.Stream<string>;
    /** Input from anywhere but the device, delivered exactly as the device's. */
    readonly input: (input: Input) => Effect.Effect<void>;
  }
>()('@systemcontrol/streamdeck/Painter') {
  static readonly layer = Layer.effect(
    Painter,
    Effect.gen(function* () {
      const host = yield* DeckHost;
      const deck = yield* Deck;
      const raster = yield* Raster;
      const style = yield* DeckStyle;
      yield* Renderer.mount(DeckView, {}, host.root);

      const paint = (frame: Frame) =>
        Effect.gen(function* () {
          const layout = yield* SubscriptionRef.get(deck.layout);
          const css = yield* SubscriptionRef.get(style.css);
          const [kind, index] = frame.surface.split(':');
          const at = Number(index);
          if (kind === 'key')
            return yield* draw('key', raster.rgb(frame.html, layout.key, css), (image) =>
              deck.key(at, image),
            );
          if ((kind === 'dial' || kind === 'panel') && layout.lcd) {
            const width = segmentWidth(layout);
            const span = kind === 'panel' ? Number(frame.surface.split(':')[2]) : 1;
            return yield* draw(
              kind,
              raster.rgb(frame.html, { width: span * width, height: layout.lcd.height }, css),
              (image) => deck.lcd(at * width, image),
            );
          }
          // Knobs have no screen: only the Studio draws them.
        }).pipe(
          Effect.catchCause((cause) =>
            Effect.logWarning('Could not draw a deck surface', frame.surface, cause),
          ),
        );

      yield* host.frames.pipe(Stream.runForEach(paint), Effect.forkScoped);
      const repaint = Effect.flatMap(host.current, (frames) =>
        Effect.forEach(frames, paint, { discard: true }),
      );
      // A new stylesheet (deck.css edited, a plugin added) redraws every surface.
      yield* SubscriptionRef.changes(style.css).pipe(
        Stream.drop(1),
        Stream.runForEach(() => repaint),
        Effect.forkScoped,
      );
      yield* SubscriptionRef.changes(deck.status).pipe(
        Stream.runForEach((status) =>
          status._tag === 'Connected'
            ? repaint
            : Effect.flatMap(SubscriptionRef.get(deck.layout), (layout) =>
                // An unplugged deck holds nothing down.
                Effect.sync(() => {
                  for (let key = 0; key < keyCount(layout); key++)
                    host.fire(`key:${key}`, 'pointercancel', pointer());
                  for (let dial = 0; dial < layout.dials; dial++) {
                    host.fire(`knob:${dial}`, 'pointercancel', pointer());
                    host.fire(`dial:${dial}`, 'pointercancel', pointer());
                  }
                }),
              ),
        ),
        Effect.forkScoped,
      );
      const elsewhere = yield* Queue.unbounded<Input>();
      yield* Stream.merge(deck.input, Stream.fromQueue(elsewhere)).pipe(
        Stream.runForEach((input) =>
          Effect.flatMap(SubscriptionRef.get(deck.layout), (layout) =>
            Effect.andThen(
              Metric.update(Metric.withAttributes(inputs, { kind: input._tag }), 1),
              Effect.sync(() => route(host, layout, input)),
            ),
          ),
        ),
        Effect.forkScoped,
      );
      return {
        surfaces: host.watch,
        css: SubscriptionRef.changes(style.css),
        input: (input) => Queue.offer(elsewhere, input).pipe(Effect.asVoid),
      };
    }),
  );
}
