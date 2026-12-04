import { Effect, Layer, Stream, SubscriptionRef } from 'effect';
import { Renderer } from 'effect/ui';
import { Deck } from '../device/Deck.ts';
import { keyCount, type Input, type Layout } from '../device/Device.ts';
import { DeckState, resting, type Knob } from '../deck/DeckState.ts';
import { DeckView } from '../deck/DeckView.ts';
import { DeckHost, type Frame } from '../render/DeckHost.ts';
import { Raster } from '../render/Raster.ts';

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

/** The physical knobs after an input: turned, pressed or released. */
export const knobsAfter = (knobs: ReadonlyArray<Knob>, input: Input): ReadonlyArray<Knob> => {
  if (input._tag !== 'DialRotate' && input._tag !== 'DialDown' && input._tag !== 'DialUp')
    return knobs;
  const next = Array.from(
    { length: Math.max(knobs.length, input.dial + 1) },
    (_, index) => knobs[index] ?? resting,
  );
  const knob = next[input.dial] ?? resting;
  next[input.dial] =
    input._tag === 'DialRotate'
      ? { ...knob, rotation: knob.rotation + input.delta }
      : { ...knob, pressed: input._tag === 'DialDown' };
  return next;
};

/**
 * Drives the device from the deck view: mounts it on DeckHost, rasterises
 * each surface that changed, repaints everything after a replug, and feeds
 * hardware input back into the view. An unplug cancels every held key.
 */
export const layer = Layer.effectDiscard(
  Effect.gen(function* () {
    const host = yield* DeckHost;
    const deck = yield* Deck;
    const raster = yield* Raster;
    const state = yield* DeckState;
    yield* Renderer.mount(DeckView, {}, host.root);

    const paint = (frame: Frame) =>
      Effect.gen(function* () {
        const layout = yield* SubscriptionRef.get(deck.layout);
        const [kind, index] = frame.surface.split(':');
        const at = Number(index);
        if (kind === 'key')
          return yield* Effect.flatMap(raster.rgb(frame.html, layout.key), (image) =>
            deck.key(at, image),
          );
        if (kind === 'dial' && layout.lcd) {
          const width = segmentWidth(layout);
          return yield* Effect.flatMap(
            raster.rgb(frame.html, { width, height: layout.lcd.height }),
            (image) => deck.lcd(at * width, image),
          );
        }
        if (kind === 'panel' && layout.lcd) {
          const width = segmentWidth(layout);
          const span = Number(frame.surface.split(':')[2]);
          return yield* Effect.flatMap(
            raster.rgb(frame.html, { width: span * width, height: layout.lcd.height }),
            (image) => deck.lcd(at * width, image),
          );
        }
      }).pipe(
        Effect.catchCause((cause) =>
          Effect.logWarning('Could not draw a deck surface', frame.surface, cause),
        ),
      );

    yield* host.frames.pipe(Stream.runForEach(paint), Effect.forkScoped);
    yield* SubscriptionRef.changes(deck.status).pipe(
      Stream.runForEach((status) =>
        status._tag === 'Connected'
          ? Effect.flatMap(host.current, (frames) =>
              Effect.forEach(frames, paint, { discard: true }),
            )
          : Effect.flatMap(SubscriptionRef.get(deck.layout), (layout) =>
              Effect.sync(() => {
                // An unplugged knob is no longer held.
                for (let key = 0; key < keyCount(layout); key++)
                  host.fire(`key:${key}`, 'pointercancel', pointer());
                for (let dial = 0; dial < layout.dials; dial++) {
                  host.fire(`knob:${dial}`, 'pointercancel', pointer());
                  host.fire(`dial:${dial}`, 'pointercancel', pointer());
                }
              }).pipe(
                Effect.andThen(
                  SubscriptionRef.update(state.knobs, (knobs) =>
                    knobs.map((knob) => ({ ...knob, pressed: false })),
                  ),
                ),
              ),
            ),
      ),
      Effect.forkScoped,
    );
    yield* deck.input.pipe(
      Stream.runForEach((input) =>
        Effect.flatMap(SubscriptionRef.get(deck.layout), (layout) =>
          Effect.andThen(
            Effect.sync(() => route(host, layout, input)),
            SubscriptionRef.update(state.knobs, (knobs) => knobsAfter(knobs, input)),
          ),
        ),
      ),
      Effect.forkScoped,
    );
  }),
);
