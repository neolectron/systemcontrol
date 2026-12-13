import { CanvasHost, type Rect } from '@neolectron/effect-ui-canvas';
import * as NodeGraphics from '@neolectron/effect-ui-canvas/node';
import { Clock, Context, Effect, Layer, Metric, Queue, Stream, SubscriptionRef } from 'effect';
import { Deck } from '../device/Deck.ts';
import { keyCount, type Input, type Layout, type Rgba } from '../device/Device.ts';
import {
  equal,
  framesDrawn,
  framesSkipped,
  inputs,
  makeStrip,
  writeDuration,
} from '../engine/Painter.ts';
import * as Telemetry from '@systemcontrol/core/telemetry/Telemetry.ts';
import { canvasArea, CanvasDeckView, surfaceProp } from './CanvasDeck.ts';
import * as Fonts from './Fonts.ts';

type Element = CanvasHost.CanvasHost['Service']['root'];

const pointer = (x = 0, y = 0) =>
  ({
    button: 0,
    x,
    y,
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

/** The canvas's surfaces, by the name their element was given (`key:3`, `screen:0:4`, `knob:1`). */
const surfaces = (root: Element): Map<string, Element> => {
  const found = new Map<string, Element>();
  const walk = (element: Element) => {
    const name = element.declared[surfaceProp];
    if (typeof name === 'string') found.set(name, element);
    for (const child of element.children) if (child._tag === 'Element') walk(child);
  };
  walk(root);
  return found;
};

/** Fires an event at an element as a click in a browser would reach it: the innermost handler wins. */
const fireAt = (element: Element | undefined, event: string, payload: unknown): boolean => {
  for (let at = element; at !== undefined; at = at.parent) {
    const handler = at.events?.handlers[event];
    if (at.events !== undefined && handler !== undefined)
      return at.events.dispatch(event, handler, payload);
  }
  return false;
};

/** What a frame's damage touches: the keys under it, and the strip's columns. */
export const touched = (
  layout: Layout,
  damage: ReadonlyArray<Rect.Rect>,
): {
  readonly keys: ReadonlySet<number>;
  readonly strip: { from: number; to: number } | undefined;
} => {
  const area = canvasArea(layout);
  const keys = new Set<number>();
  let from = Infinity;
  let to = -Infinity;
  for (const rect of damage) {
    const right = rect.x + rect.width;
    const bottom = rect.y + rect.height;
    if (rect.y < area.keys.height) {
      const c0 = Math.max(0, Math.floor(rect.x / layout.key.width));
      const c1 = Math.min(layout.columns - 1, Math.ceil(right / layout.key.width) - 1);
      const r0 = Math.max(0, Math.floor(rect.y / layout.key.height));
      const r1 = Math.min(
        layout.rows - 1,
        Math.ceil(Math.min(bottom, area.keys.height) / layout.key.height) - 1,
      );
      for (let r = r0; r <= r1; r++)
        for (let c = c0; c <= c1; c++) keys.add(r * layout.columns + c);
    }
    if (bottom > area.strip.y && area.strip.width > 0) {
      from = Math.min(from, Math.max(0, Math.floor(rect.x)));
      to = Math.max(to, Math.min(area.strip.width, Math.ceil(right)));
    }
  }
  return { keys, strip: from < to ? { from, to } : undefined };
};

/** Writes a surface, counting and timing it for the render metrics. */
const timed = (kind: string, write: Effect.Effect<void, unknown>) =>
  Effect.gen(function* () {
    const started = yield* Clock.currentTimeMillis;
    yield* write;
    const written = yield* Clock.currentTimeMillis;
    yield* Metric.update(Metric.withAttributes(framesDrawn, { kind }), 1);
    yield* Telemetry.time(writeDuration, started, written, { kind });
  }).pipe(Effect.catchCause((cause) => Effect.logWarning('Could not write a deck surface', cause)));

/**
 * The deck drawn by effect-ui-canvas: one canvas holds the keys' grid and the
 * strip, each surface a region of it. Each frame's damage rectangles say
 * which keys to send whole and which columns of the strip to write; the
 * canvas keeps its pixels, so a replug sends what it holds without drawing
 * anything again. Input from the device reaches the view through the
 * canvas's own hit-testing (presses, taps) or straight at a surface's
 * element (cancels, long presses, turns).
 */
export class CanvasPainter extends Context.Service<
  CanvasPainter,
  {
    /** Input from anywhere but the device, delivered exactly as the device's. */
    readonly input: (input: Input) => Effect.Effect<void>;
    /** The canvas, for snapshots and tests. */
    readonly host: CanvasHost.CanvasHost['Service'];
  }
>()('@systemcontrol/streamdeck/CanvasPainter') {
  static readonly layer = Layer.effect(
    CanvasPainter,
    Effect.gen(function* () {
      const deck = yield* Deck;
      // One canvas for the deck it starts with; another deck model would need a new one.
      const layout = yield* SubscriptionRef.get(deck.layout);
      const area = canvasArea(layout);
      yield* Fonts.register;
      const canvas = yield* Layer.build(
        CanvasHost.layer({ width: area.width, height: area.height }).pipe(
          Layer.provide(NodeGraphics.layer()),
        ),
      );
      const host = Context.get(canvas, CanvasHost.CanvasHost);
      yield* CanvasHost.mount(CanvasDeckView, {}).pipe(Effect.provide(canvas));
      const context = host.surface.context;
      const read = (x: number, y: number, width: number, height: number): Rgba => {
        const data = context.getImageData(x, y, width, height).data;
        return {
          width,
          height,
          data: new Uint8Array(data.buffer, data.byteOffset, data.byteLength),
        };
      };

      /** Each key's pixels as last written, to skip writing them again. */
      const shown = new Map<number, Uint8Array>();
      const strip = makeStrip(area.strip.width, area.strip.height);
      const pendingKeys = new Set<number>();
      let pendingStrip: { from: number; to: number } | undefined;
      let unknown = false;
      const wake = yield* Queue.sliding<void>(1);

      const writeKey = (index: number) => {
        const at = area.key(index);
        const image = read(at.x, at.y, at.width, at.height);
        const before = shown.get(index);
        if (before !== undefined && equal(before, image.data))
          return Metric.update(Metric.withAttributes(framesSkipped, { kind: 'key' }), 1);
        // The canvas reuses its buffer: keep a copy of what the device shows.
        shown.set(index, image.data.slice());
        return timed('key', deck.key(index, image));
      };
      const writeStrip = (span: { from: number; to: number }) => {
        const image = read(span.from, area.strip.y, span.to - span.from, area.strip.height);
        const changed = strip.change(span.from, image);
        if (changed === undefined)
          return Metric.update(Metric.withAttributes(framesSkipped, { kind: 'screen' }), 1);
        return timed(
          'screen',
          deck.lcd(
            span.from + changed.from,
            read(
              span.from + changed.from,
              area.strip.y,
              changed.to - changed.from,
              area.strip.height,
            ),
          ),
        );
      };

      yield* Queue.take(wake).pipe(
        Effect.flatMap(() => {
          if (unknown) {
            unknown = false;
            shown.clear();
            strip.forget();
            // Only what the canvas has laid out; the rest comes with its first frame.
            const drawn = names();
            for (let key = 0; key < keyCount(layout); key++)
              if (drawn.get(`key:${key}`)?.box !== undefined) pendingKeys.add(key);
            if (
              area.strip.width > 0 &&
              [...drawn.keys()].some((name) => name.startsWith('screen:'))
            )
              pendingStrip = { from: 0, to: area.strip.width };
          }
          const keys = [...pendingKeys];
          const span = pendingStrip;
          pendingKeys.clear();
          pendingStrip = undefined;
          return Effect.andThen(
            Effect.forEach(keys, writeKey, { discard: true }),
            span === undefined ? Effect.void : writeStrip(span),
          );
        }),
        Effect.forever,
        Effect.forkScoped,
      );
      const schedule = Queue.offer(wake, undefined);
      yield* host.frames.pipe(
        Stream.runForEach((frame) =>
          Effect.andThen(
            Effect.sync(() => {
              const hit = touched(layout, frame.damage);
              // Until the view has drawn the page (its snapshot is loading), there is nothing to send.
              const drawn = names();
              for (const key of hit.keys) if (drawn.has(`key:${key}`)) pendingKeys.add(key);
              if (
                hit.strip !== undefined &&
                [...drawn.keys()].some((name) => name.startsWith('screen:'))
              )
                pendingStrip =
                  pendingStrip === undefined
                    ? hit.strip
                    : {
                        from: Math.min(pendingStrip.from, hit.strip.from),
                        to: Math.max(pendingStrip.to, hit.strip.to),
                      };
            }),
            schedule,
          ),
        ),
        Effect.forkScoped,
      );

      const names = () => surfaces(host.root);
      const fire = (name: string, event: string, payload: unknown) =>
        fireAt(names().get(name), event, payload);
      const regionAt = (x: number) => {
        const width = layout.dials > 0 ? Math.floor(area.strip.width / layout.dials) : 0;
        if (width <= 0) return undefined;
        const at = Math.min(layout.dials - 1, Math.floor(x / width));
        return [...names().keys()].find((name) => {
          const [kind, from, span] = name.split(':');
          return kind === 'screen' && at >= Number(from) && at < Number(from) + Number(span);
        });
      };
      const keyCentre = (key: number) => {
        const at = area.key(key);
        return [at.x + at.width / 2, at.y + at.height / 2] as const;
      };
      const route = (input: Input) => {
        switch (input._tag) {
          case 'KeyDown':
            return void host.pointer('down', ...keyCentre(input.key));
          case 'KeyUp':
            return void host.pointer('up', ...keyCentre(input.key));
          case 'DialDown':
            return void fire(`knob:${input.dial}`, 'pointerdown', pointer());
          case 'DialUp':
            return void fire(`knob:${input.dial}`, 'pointerup', pointer());
          case 'DialRotate':
            for (let step = 0; step < Math.abs(input.delta); step++)
              fire(
                `knob:${input.dial}`,
                'keydown',
                arrow(input.delta > 0 ? 'ArrowUp' : 'ArrowDown'),
              );
            return;
          case 'TouchTap': {
            const y = area.strip.y + Math.min(area.strip.height - 1, Math.max(0, input.position.y));
            if (input.hold) {
              const at = regionAt(input.position.x);
              return void (at && fire(at, 'contextmenu', pointer(input.position.x, y)));
            }
            host.pointer('down', input.position.x, y);
            return void host.pointer('up', input.position.x, y);
          }
          case 'TouchSwipe': {
            // Both ends go to the region the finger started on, as on the HTML deck.
            const at = regionAt(input.from.x);
            if (at === undefined) return;
            fire(at, 'pointerdown', pointer(input.from.x));
            return void fire(at, 'pointerup', pointer(input.to.x));
          }
        }
      };

      yield* SubscriptionRef.changes(deck.status).pipe(
        Stream.runForEach((status) =>
          status._tag === 'Connected'
            ? // What a deck shows after it was away is unknown: everything the canvas holds is sent again.
              Effect.andThen(
                Effect.sync(() => {
                  unknown = true;
                }),
                Queue.offer(wake, undefined),
              )
            : Effect.sync(() => {
                // An unplugged deck holds nothing down.
                for (const element of names().values()) fireAt(element, 'pointercancel', pointer());
                host.pointer('leave', 0, 0);
              }),
        ),
        Effect.forkScoped,
      );
      const elsewhere = yield* Queue.unbounded<Input>();
      yield* Stream.merge(deck.input, Stream.fromQueue(elsewhere)).pipe(
        Stream.runForEach((input) =>
          Effect.andThen(
            Metric.update(Metric.withAttributes(inputs, { kind: input._tag }), 1),
            Effect.sync(() => route(input)),
          ),
        ),
        Effect.forkScoped,
      );
      return {
        host,
        input: (input) => Queue.offer(elsewhere, input).pipe(Effect.asVoid),
      };
    }),
  );
}
