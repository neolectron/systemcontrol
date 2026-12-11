import * as Telemetry from '@systemcontrol/core/telemetry/Telemetry.ts';
import { Clock, Context, Effect, Layer, Metric, Queue, Stream, SubscriptionRef } from 'effect';
import { Renderer } from 'effect/ui';
import { Deck } from '../device/Deck.ts';
import { keyCount, type Input, type Layout, type Rgba } from '../device/Device.ts';
import { html, type SurfaceChange } from '../surfaces/Surface.ts';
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
  // The screen region under a touch: the surface `screen:<from>:<span>` covering that segment.
  const segment = (x: number) => {
    const width = segmentWidth(layout);
    if (width <= 0) return undefined;
    const at = Math.min(layout.dials - 1, Math.floor(x / width));
    return host.names().find((name) => {
      const [kind, from, span] = name.split(':');
      return kind === 'screen' && at >= Number(from) && at < Number(from) + Number(span);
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
  description: 'Surfaces drawn on the device, by kind (key, screen).',
  incremental: true,
});
export const framesSkipped = Metric.counter('deck.frames.skipped', {
  description:
    'Surfaces rasterised to the pixels the device already shows, so not written, by kind.',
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

/** The columns `from` to `to` (exclusive) of an image. */
export const columns = (image: Rgba, from: number, to: number): Rgba => {
  if (from === 0 && to === image.width) return image;
  const width = to - from;
  const data = new Uint8Array(width * image.height * 4);
  for (let row = 0; row < image.height; row++)
    data.set(
      image.data.subarray((row * image.width + from) * 4, (row * image.width + to) * 4),
      row * width * 4,
    );
  return { width, height: image.height, data };
};

/** Whether two pixel buffers hold the same bytes. */
export const equal = (a: Uint8Array, b: Uint8Array) => {
  if (a.length !== b.length) return false;
  for (let at = 0; at < a.length; at++) if (a[at] !== b[at]) return false;
  return true;
};

const samePixel = (a: Uint8Array, b: Uint8Array, at: number) =>
  a[at] === b[at] && a[at + 1] === b[at + 1] && a[at + 2] === b[at + 2] && a[at + 3] === b[at + 3];

/**
 * What the touch strip shows, kept to compare each new region with: the strip
 * takes any rectangle, so only the columns that differ are written.
 */
export const makeStrip = (width: number, height: number) => {
  const stride = width * 4;
  const shown = new Uint8Array(stride * height);
  /** Columns whose pixels on the device are known: none after a replug. */
  const known = new Uint8Array(width);
  return {
    width,
    height,
    /** The device's pixels are unknown again (a replug): every column is written next time. */
    forget: () => known.fill(0),
    /**
     * Records `image` drawn at column `x` as shown and returns the span of its
     * columns to write: those that differ, or aren't known. Undefined when the
     * strip already shows it all.
     */
    change: (
      x: number,
      image: Rgba,
    ): { readonly from: number; readonly to: number } | undefined => {
      const span = image.width * 4;
      let from = image.width;
      let to = 0;
      for (let column = 0; column < image.width; column++)
        if (known[x + column] === 0) {
          from = Math.min(from, column);
          to = column + 1;
        }
      for (let row = 0; row < image.height; row++) {
        const before = shown.subarray(row * stride + x * 4, row * stride + x * 4 + span);
        const after = image.data.subarray(row * span, row * span + span);
        if (equal(before, after)) continue;
        let left = 0;
        while (left < from * 4 && samePixel(before, after, left)) left += 4;
        let right = span - 4;
        while (right >= to * 4 && samePixel(before, after, right)) right -= 4;
        from = Math.min(from, left / 4);
        to = Math.max(to, right / 4 + 1);
        before.set(after);
      }
      known.fill(1, x, x + image.width);
      return from < to ? { from, to } : undefined;
    },
  };
};

/** Rasterises a surface, then writes it, timing both for the render metrics. */
const draw = (
  kind: string,
  rasterise: Effect.Effect<Rgba, RasterError>,
  write: (image: Rgba) => Effect.Effect<boolean, unknown>,
) =>
  Effect.gen(function* () {
    const started = yield* Clock.currentTimeMillis;
    const image = yield* rasterise;
    const rasterised = yield* Clock.currentTimeMillis;
    yield* Telemetry.time(rasterDuration, started, rasterised, { kind });
    const wrote = yield* write(image);
    if (!wrote) return yield* Metric.update(Metric.withAttributes(framesSkipped, { kind }), 1);
    const written = yield* Clock.currentTimeMillis;
    yield* Metric.update(Metric.withAttributes(framesDrawn, { kind }), 1);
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

      /** Each key's pixels as last written, to skip writing them again. */
      const keys = new Map<number, Uint8Array>();
      let strip: ReturnType<typeof makeStrip> | undefined;
      const stripOf = (size: { readonly width: number; readonly height: number }) => {
        if (strip?.width !== size.width || strip.height !== size.height)
          strip = makeStrip(size.width, size.height);
        return strip;
      };

      const paint = (frame: Frame) =>
        Effect.gen(function* () {
          const layout = yield* SubscriptionRef.get(deck.layout);
          const css = yield* SubscriptionRef.get(style.css);
          const [kind, index] = frame.surface.split(':');
          const at = Number(index);
          if (kind === 'key')
            return yield* draw('key', raster.rgba(html(frame.node), layout.key, css), (image) => {
              const shown = keys.get(at);
              if (shown && equal(shown, image.data)) return Effect.succeed(false);
              keys.set(at, image.data);
              return Effect.as(deck.key(at, image), true);
            });
          if (kind === 'screen' && layout.lcd) {
            const width = segmentWidth(layout);
            const span = Number(frame.surface.split(':')[2]);
            const screen = stripOf(layout.lcd);
            return yield* draw(
              kind,
              raster.rgba(
                html(frame.node),
                { width: span * width, height: layout.lcd.height },
                css,
              ),
              (image) => {
                const changed = screen.change(at * width, image);
                return changed
                  ? Effect.as(
                      deck.lcd(at * width + changed.from, columns(image, changed.from, changed.to)),
                      true,
                    )
                  : Effect.succeed(false);
              },
            );
          }
          // Knobs have no screen: only the Studio draws them.
        }).pipe(
          Effect.catchCause((cause) =>
            Effect.logWarning('Could not draw a deck surface', frame.surface, cause),
          ),
        );

      // Surfaces wait here to be drawn, the latest frame of each: one that
      // changes again while the deck is busy is drawn once, as it is now.
      const pending = new Map<string, Frame>();
      let unknown = false;
      const wake = yield* Queue.sliding<void>(1);
      const schedule = (frames: ReadonlyArray<Frame>, forget = false) =>
        Effect.andThen(
          Effect.sync(() => {
            if (forget) unknown = true;
            for (const frame of frames) pending.set(frame.surface, frame);
          }),
          Queue.offer(wake, undefined),
        );
      yield* Queue.take(wake).pipe(
        Effect.flatMap(() => {
          const batch = [...pending.values()];
          pending.clear();
          if (unknown) {
            unknown = false;
            keys.clear();
            strip?.forget();
          }
          // Rasterised together on Takumi's threads; the device takes the writes in turn.
          return Effect.forEach(batch, paint, { concurrency: 'unbounded', discard: true });
        }),
        Effect.forever,
        Effect.forkScoped,
      );
      yield* host.frames.pipe(
        Stream.runForEach((frames) => schedule(frames)),
        Effect.forkScoped,
      );
      const repaint = (forget: boolean) =>
        Effect.flatMap(host.current, (frames) => schedule(frames, forget));
      // A new stylesheet (deck.css edited, a plugin added) redraws every surface; those it doesn't change aren't written.
      yield* SubscriptionRef.changes(style.css).pipe(
        Stream.drop(1),
        Stream.runForEach(() => repaint(false)),
        Effect.forkScoped,
      );
      yield* SubscriptionRef.changes(deck.status).pipe(
        Stream.runForEach((status) =>
          status._tag === 'Connected'
            ? // What a deck shows after it was away is unknown: everything is written again.
              repaint(true)
            : Effect.flatMap(SubscriptionRef.get(deck.layout), (layout) =>
                // An unplugged deck holds nothing down.
                Effect.sync(() => {
                  for (let key = 0; key < keyCount(layout); key++)
                    host.fire(`key:${key}`, 'pointercancel', pointer());
                  for (let dial = 0; dial < layout.dials; dial++)
                    host.fire(`knob:${dial}`, 'pointercancel', pointer());
                  for (const name of host.names())
                    if (name.startsWith('screen:')) host.fire(name, 'pointercancel', pointer());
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
