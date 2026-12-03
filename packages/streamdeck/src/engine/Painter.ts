import { Effect, Layer, Stream, SubscriptionRef } from 'effect';
import { Renderer } from 'effect/ui';
import { Deck } from '../device/Deck.ts';
import { keyCount, type Input, type Layout } from '../device/Device.ts';
import { DeckView } from '../deck/DeckView.ts';
import { DeckHost, type Frame } from '../render/DeckHost.ts';
import { Raster } from '../render/Raster.ts';

const pointer = {
  button: 0,
  x: 0,
  y: 0,
  shift: false,
  ctrl: false,
  alt: false,
  meta: false,
  pointerId: 1,
  pointerType: 'touch',
} as const;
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

/** Hardware input, delivered to the deck view as the browser delivers clicks and keys. */
export const route = (host: DeckHost['Service'], layout: Layout, input: Input) => {
  switch (input._tag) {
    case 'KeyDown':
      return void host.fire(`key:${input.key}`, 'pointerdown', pointer);
    case 'KeyUp':
      return void host.fire(`key:${input.key}`, 'pointerup', pointer);
    case 'DialDown':
      return void host.fire(`dial:${input.dial}`, 'click', pointer);
    case 'DialUp':
      return;
    case 'DialRotate':
      for (let step = 0; step < Math.abs(input.delta); step++)
        host.fire(
          `dial:${input.dial}`,
          'keydown',
          arrow(input.delta > 0 ? 'ArrowUp' : 'ArrowDown'),
        );
      return;
    case 'TouchTap': {
      const width = segmentWidth(layout);
      if (width > 0) host.fire(`dial:${Math.floor(input.position.x / width)}`, 'click', pointer);
      return;
    }
    case 'TouchSwipe':
      return;
  }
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
                for (let key = 0; key < keyCount(layout); key++)
                  host.fire(`key:${key}`, 'pointercancel', pointer);
              }),
            ),
      ),
      Effect.forkScoped,
    );
    yield* deck.input.pipe(
      Stream.runForEach((input) =>
        Effect.flatMap(SubscriptionRef.get(deck.layout), (layout) =>
          Effect.sync(() => route(host, layout, input)),
        ),
      ),
      Effect.forkScoped,
    );
  }),
);
