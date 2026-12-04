import type { Face } from '@systemcontrol/core/Face.ts';
import type { Live } from '@systemcontrol/core/Registry.ts';
import { Effect, Option, Queue, Schema, Stream } from 'effect';
import { AsyncResult } from 'effect/reactivity';
import { Command, Mount, Subscription, UiSchema } from 'effect/ui';
import { Html } from 'effect/ui/html';
import { knobView } from '../ui/Knob.ts';
import { faceView, overflow, type Activity, type Look } from '../ui/FaceView.ts';
import { DeckBackend } from './DeckBackend.ts';
import * as Gesture from './Gesture.ts';
import { Binding, Dial } from './Profile.ts';
import { measured, widthArgs } from './Measure.ts';
import { HardwareKnobs, TextWidths, TileFace } from './Queries.ts';
import { resting } from './DeckState.ts';

/** Turns closer together than this become one call with their summed delta. */
export const coalesce = '40 millis';
/** How far a press must travel before it is a swipe (screen) or a drag-turn (knob). */
export const travel = 24;
/** Pixels of vertical drag per knob step. */
const dragStep = 12;
/** Pixels of wheel scroll per knob step: one mouse-wheel notch, like one detent of the knob. */
const wheelStep = 100;

export const DialMessage = UiSchema.TaggedEnum({
  PressedKnob: { button: Schema.Int, y: Schema.Number },
  MovedKnob: { y: Schema.Number },
  ReleasedKnob: {},
  CancelledKnob: {},
  ElapsedKnobHold: {},
  ElapsedKnobDouble: {},
  TurnedDial: { delta: Schema.Int },
  ElapsedTurnWindow: {},
  PressedScreen: { button: Schema.Int, x: Schema.Number },
  MovedScreen: { x: Schema.Number },
  ReleasedScreen: { x: Schema.Number },
  CancelledScreen: {},
  LongPressedScreen: {},
  ElapsedScreenHold: {},
  ElapsedScreenDouble: {},
  SucceededAction: {},
  FailedAction: { reason: Schema.String },
  ExpiredFailure: {},
  TickedScroll: {},
  ElapsedReveal: {},
});
export type DialMessage = typeof DialMessage.Type;

export class RunDialAction extends Command.Service<RunDialAction>()('deck/RunDialAction', {
  args: { binding: Binding },
  success: DialMessage,
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const backend = yield* DeckBackend;
      return ({ binding }) =>
        backend.invoke(binding.action, binding.input).pipe(
          Effect.match({
            onSuccess: () => DialMessage.SucceededAction(),
            onFailure: (error) => DialMessage.FailedAction({ reason: error.message }),
          }),
        );
    }),
  );
}

/** A turn binding with the rotation merged into its input. */
export const withDelta = (binding: Binding, delta: number): Binding => ({
  action: binding.action,
  input:
    typeof binding.input === 'object' && binding.input !== null && !Array.isArray(binding.input)
      ? { ...binding.input, delta }
      : { delta },
});

/** What a dial shows: its `show`, else its turn action's face (its input completed with a zero `delta`). */
export const shown = (dial: Dial | undefined) => {
  const turn = dial?.turn && withDelta(dial.turn, 0);
  const show = dial?.show ?? (turn && { operation: turn.action, input: turn.input });
  return show && { operation: show.operation, input: show.input };
};

const knobGestures = (dial: Dial | undefined): Gesture.Gestures => ({
  tap: dial?.press,
  hold: dial?.hold,
  double: dial?.double,
  release: dial?.release,
});
/** How many segments a panel a face opens covers, when the strip has them. */
export const openedSpan = 4;

/**
 * The panel a face opens on a tap, as a `deck.show-panel` binding: it covers
 * `openedSpan` segments from the tapped one, shifted left to fit the strip.
 */
export const opener = (
  face: AsyncResult.AsyncResult<Live<Face>, unknown>,
  index: number,
  dials: number,
): Binding | undefined => {
  const live = Option.getOrUndefined(AsyncResult.value(face));
  const opens = live?._tag === 'Ready' ? live.value.opens : undefined;
  if (opens === undefined) return undefined;
  const span = Math.min(openedSpan, dials);
  return {
    action: 'deck.show-panel',
    input: {
      operation: opens.operation,
      input: opens.input,
      from: Math.max(0, Math.min(index, dials - span)),
      span,
    },
  };
};

/**
 * The screen's gestures. A tap runs `touch`; else it opens the panel the face
 * offers (a mixer slot playing Spotify opens what plays); else it presses
 * the knob.
 */
export const screenGestures = (dial: Dial | undefined, opens?: Binding): Gesture.Gestures => ({
  tap: dial?.touch ?? opens ?? dial?.press,
  hold: dial?.touchHold,
  double: dial?.touchDouble,
});

/** Mouse wheel and trackpad scrolling over the knob, in knob steps (up is positive). */
const KnobWheel = Mount.makeStream('deck/KnobWheel', {}, (node: HTMLElement) =>
  Stream.callback<number>((queue) =>
    Effect.acquireRelease(
      Effect.sync(() => {
        let rest = 0;
        const listener = (event: WheelEvent) => {
          event.preventDefault();
          rest -= event.deltaMode === 0 ? event.deltaY : event.deltaY * wheelStep;
          const steps = Math.trunc(rest / wheelStep);
          if (steps === 0) return;
          rest -= steps * wheelStep;
          Queue.offerUnsafe(queue, steps);
        };
        node.addEventListener('wheel', listener, { passive: false });
        return listener;
      }),
      (listener) => Effect.sync(() => node.removeEventListener('wheel', listener)),
    ),
  ),
);

const DialModel = Schema.Struct({
  knob: Gesture.Phase,
  knobPresses: Schema.Int,
  /** Where a pointer press on the knob started; a drag past `travel` turns it. */
  knobFrom: Schema.NullOr(Schema.Number),
  dragging: Schema.Boolean,
  screen: Gesture.Phase,
  screenPresses: Schema.Int,
  screenFrom: Schema.NullOr(Schema.Number),
  swiping: Schema.Boolean,
  /** Rotation not sent yet, and whether it was turned with the knob held down. */
  pending: Schema.Int,
  pushed: Schema.Boolean,
  /** Counts bursts of turns, so each burst gets its own flush timer. */
  bursts: Schema.Int,
  /** Where the knob's mark points, in steps, for feedback only. */
  rotation: Schema.Int,
  failure: Schema.NullOr(Schema.String),
  /** Steps of the slow scroll of a name too long for the screen. */
  tick: Schema.Int,
  /** Counts knob actions; while one is recent the value shows in the ring. */
  touches: Schema.Int,
  revealed: Schema.Boolean,
});
type Model = typeof DialModel.Type;

/** How long the value stays in the ring after the knob was used. */
const revealFor = '2 seconds';
const scrollEvery = '100 millis';

/** How a dial's screen looks: its face with the dial's label and icon on top. */
const lookOf = (
  face: AsyncResult.AsyncResult<Live<Face>, unknown>,
  dial: Dial | undefined,
  failure: string | null,
  activity: Activity,
): Look => {
  const look: Look = AsyncResult.match(face, {
    onInitial: () => ({ face: {}, activity }),
    onFailure: () => ({ face: {}, note: 'Offline', activity }),
    onSuccess: ({ value }) =>
      value._tag === 'Ready'
        ? { face: value.value, activity }
        : { face: {}, note: 'Unavailable', activity },
  });
  return {
    ...look,
    face: {
      ...look.face,
      ...(dial?.icon !== undefined ? { icon: dial.icon } : {}),
      ...(dial?.label !== undefined ? { title: dial.label } : {}),
    },
    note: failure !== null ? 'Failed' : look.note,
  };
};

const DeckDialDef = Html.component({
  name: 'DeckDial',
  props: Schema.Struct({
    index: Schema.Int,
    dial: Schema.optional(Dial),
    width: Schema.Int,
    height: Schema.Int,
    /** The knob's diameter; it sits centred under its screen segment. */
    knob: Schema.Int,
    /** A panel covers its screen segment: only the knob is drawn. */
    covered: Schema.optional(Schema.Boolean),
    /** How many dials the deck has, to place a panel this one opens. */
    dials: Schema.optional(Schema.Int),
  }),
  model: DialModel,
  message: DialMessage,
  queries: {
    face: { query: TileFace, args: ({ props }) => shown(props.dial) },
    hardware: { query: HardwareKnobs, args: () => ({}) },
    widths: {
      query: TextWidths,
      args: ({ props, model, queries }) =>
        widthArgs(lookOf(queries.face, props.dial, model.failure, 'idle'), props),
    },
  },
});

const run = (bindings: ReadonlyArray<Binding | undefined>) =>
  bindings.flatMap((binding) => (binding ? [RunDialAction.make({ binding })] : []));

/** The pending rotation as a call, sent to the binding it was turned for. */
const flush = (model: Model, dial: Dial | undefined): ReadonlyArray<Binding> => {
  const binding = model.pushed ? dial?.pushTurn : dial?.turn;
  return binding && model.pending !== 0 ? [withDelta(binding, model.pending)] : [];
};

/**
 * A turn. Held down with a `pushTurn`, it is a push-turn, and the press that
 * started it no longer counts as a tap. A change of mode mid-burst sends what
 * the first mode collected.
 */
const turned = (model: Model, dial: Dial | undefined, delta: number) => {
  const pushed = Gesture.isDown(model.knob) && dial?.pushTurn !== undefined;
  const binding = pushed ? dial?.pushTurn : dial?.turn;
  if (binding === undefined) return { model, run: [] as ReadonlyArray<Binding> };
  const switched = model.pending !== 0 && model.pushed !== pushed;
  const sent = switched ? flush(model, dial) : [];
  const fresh = model.pending === 0 || switched;
  return {
    model: {
      ...model,
      knob: pushed ? Gesture.heldPushed(model.knob) : model.knob,
      pending: (fresh ? 0 : model.pending) + delta,
      pushed,
      bursts: fresh ? model.bursts + 1 : model.bursts,
      rotation: model.rotation + delta,
    },
    run: sent,
  };
};

export const DeckDial = DeckDialDef.make({
  init: () => ({
    knob: Gesture.idle,
    knobPresses: 0,
    knobFrom: null,
    dragging: false,
    screen: Gesture.idle,
    screenPresses: 0,
    screenFrom: null,
    swiping: false,
    pending: 0,
    pushed: false,
    bursts: 0,
    rotation: 0,
    failure: null,
    tick: 0,
    touches: 0,
    revealed: false,
  }),
  update: {
    PressedKnob: ($, { button, y }) => {
      if (button !== 0) return $.model;
      const step = Gesture.pressed($.model.knob, knobGestures($.props.dial), false);
      return $.evolve({
        touches: (n) => n + 1,
        revealed: true,
        knob: step.phase,
        knobPresses: (n) => n + 1,
        knobFrom: y,
        dragging: false,
        failure: null,
      }).run(...run(step.run));
    },
    MovedKnob: ($, { y }) => {
      const { knobFrom, dragging } = $.model;
      if (knobFrom === null) return $.model;
      const distance = knobFrom - y;
      if (!dragging && Math.abs(distance) < travel) return $.model;
      // A drag turns the knob: the press that started it is no longer a press.
      const cancel = dragging
        ? { phase: $.model.knob, run: [] }
        : Gesture.cancelled($.model.knob, knobGestures($.props.dial));
      const steps = Math.trunc(distance / dragStep);
      const base: Model = { ...$.model, knob: cancel.phase, dragging: true };
      const next =
        steps === 0
          ? { model: base, run: [] }
          : turned({ ...base, knobFrom: knobFrom - steps * dragStep }, $.props.dial, steps);
      return $.set(next.model).run(...run([...cancel.run, ...next.run]));
    },
    ReleasedKnob: ($) => {
      const step = Gesture.released($.model.knob, knobGestures($.props.dial));
      return $.evolve({ knob: step.phase, knobFrom: null, dragging: false }).run(...run(step.run));
    },
    CancelledKnob: ($) => {
      const step = Gesture.cancelled($.model.knob, knobGestures($.props.dial));
      return $.evolve({ knob: step.phase, knobFrom: null, dragging: false }).run(...run(step.run));
    },
    ElapsedKnobHold: ($) => {
      const step = Gesture.heldLong($.model.knob, knobGestures($.props.dial));
      return $.evolve({ knob: step.phase }).run(...run(step.run));
    },
    ElapsedKnobDouble: ($) => {
      const step = Gesture.secondMissed($.model.knob, knobGestures($.props.dial));
      return $.evolve({ knob: step.phase }).run(...run(step.run));
    },
    TurnedDial: ($, { delta }) => {
      const next = turned($.model, $.props.dial, delta);
      return $.set({ ...next.model, touches: next.model.touches + 1, revealed: true }).run(
        ...run(next.run),
      );
    },
    TickedScroll: ($) => $.evolve({ tick: (tick) => tick + 1 }),
    ElapsedReveal: ($) => $.evolve({ revealed: false }),
    ElapsedTurnWindow: ($) => $.evolve({ pending: 0 }).run(...run(flush($.model, $.props.dial))),
    PressedScreen: ($, { button, x }) => {
      if (button !== 0) return $.model;
      // A press on the screen may become a swipe, so even a lone tap waits for the release.
      const step = Gesture.pressed($.model.screen, screenGestures($.props.dial), false);
      return $.evolve({
        screen: step.phase,
        screenPresses: (n) => n + 1,
        screenFrom: x,
        swiping: false,
        failure: null,
      }).run(...run(step.run));
    },
    MovedScreen: ($, { x }) =>
      $.model.screenFrom !== null && !$.model.swiping && Math.abs(x - $.model.screenFrom) >= travel
        ? $.evolve({ swiping: true })
        : $.model,
    ReleasedScreen: ($, { x }) => {
      const { screenFrom } = $.model;
      const { dial } = $.props;
      const distance = screenFrom === null ? 0 : x - screenFrom;
      if (Math.abs(distance) >= travel && Gesture.isDown($.model.screen))
        return $.evolve({ screen: Gesture.idle, screenFrom: null, swiping: false }).run(
          ...run([distance < 0 ? dial?.swipeLeft : dial?.swipeRight]),
        );
      const step = Gesture.released(
        $.model.screen,
        screenGestures(dial, opener($.queries.face, $.props.index, $.props.dials ?? 1)),
      );
      return $.evolve({ screen: step.phase, screenFrom: null, swiping: false }).run(
        ...run(step.run),
      );
    },
    CancelledScreen: ($) => $.evolve({ screen: Gesture.idle, screenFrom: null, swiping: false }),
    // A right-click in the browser; the device reports its own long press.
    LongPressedScreen: ($) =>
      $.evolve({ screen: Gesture.idle, screenFrom: null, swiping: false, failure: null }).run(
        ...run([$.props.dial?.touchHold]),
      ),
    ElapsedScreenHold: ($) => {
      const step = Gesture.heldLong($.model.screen, screenGestures($.props.dial));
      return $.evolve({ screen: step.phase }).run(...run(step.run));
    },
    ElapsedScreenDouble: ($) => {
      const step = Gesture.secondMissed(
        $.model.screen,
        screenGestures($.props.dial, opener($.queries.face, $.props.index, $.props.dials ?? 1)),
      );
      return $.evolve({ screen: step.phase }).run(...run(step.run));
    },
    SucceededAction: ($) => $.model,
    FailedAction: ($, { reason }) => $.evolve({ failure: reason }),
    ExpiredFailure: ($) => $.evolve({ failure: null }),
  },
  subscriptions: ({ model, props, queries }) => [
    model.revealed &&
      Subscription.make('reveal', model.touches, () =>
        Stream.fromEffect(Effect.as(Effect.sleep(revealFor), DialMessage.ElapsedReveal())),
      ),
    overflow(
      measured(lookOf(queries.face, props.dial, model.failure, 'idle'), props, queries.widths),
      props,
    ) > 0 &&
      Subscription.make('scroll', null, () =>
        Stream.tick(scrollEvery).pipe(Stream.map(() => DialMessage.TickedScroll())),
      ),
    Gesture.awaitsHold(model.knob, knobGestures(props.dial)) &&
      !model.dragging &&
      Subscription.make('knob-hold', model.knobPresses, () =>
        Stream.fromEffect(
          Effect.as(Effect.sleep(Gesture.holdAfter), DialMessage.ElapsedKnobHold()),
        ),
      ),
    model.knob._tag === 'AwaitingSecond' &&
      Subscription.make('knob-double', model.knobPresses, () =>
        Stream.fromEffect(
          Effect.as(Effect.sleep(Gesture.doubleWithin), DialMessage.ElapsedKnobDouble()),
        ),
      ),
    Gesture.awaitsHold(model.screen, screenGestures(props.dial)) &&
      !model.swiping &&
      Subscription.make('screen-hold', model.screenPresses, () =>
        Stream.fromEffect(
          Effect.as(Effect.sleep(Gesture.holdAfter), DialMessage.ElapsedScreenHold()),
        ),
      ),
    model.screen._tag === 'AwaitingSecond' &&
      Subscription.make('screen-double', model.screenPresses, () =>
        Stream.fromEffect(
          Effect.as(Effect.sleep(Gesture.doubleWithin), DialMessage.ElapsedScreenDouble()),
        ),
      ),
    model.pending !== 0 &&
      Subscription.make('turn', model.bursts, () =>
        Stream.fromEffect(Effect.as(Effect.sleep(coalesce), DialMessage.ElapsedTurnWindow())),
      ),
    model.failure !== null &&
      Subscription.make('failure', model.failure, () =>
        Stream.fromEffect(Effect.as(Effect.sleep('3 seconds'), DialMessage.ExpiredFailure())),
      ),
  ],
  view: (h, model) => {
    const { dial, index, width, height, knob, covered } = h.props;
    const activity: Activity =
      model.failure !== null
        ? 'failed'
        : h.isRunning(RunDialAction)
          ? 'running'
          : Gesture.isDown(model.screen)
            ? 'pressed'
            : 'idle';
    const look = measured(
      lookOf(h.queries.face, dial, model.failure, activity),
      { width, height },
      h.queries.widths,
    );
    const name = dial?.label ?? look.face.title ?? `Dial ${index + 1}`;
    // The physical knob turns and presses this one too, wherever the view runs.
    const physical =
      Option.getOrUndefined(AsyncResult.value(h.queries.hardware))?.[index] ?? resting;
    const knobDown = Gesture.isDown(model.knob) || model.dragging || physical.pressed;
    const column = String(index + 2);
    // Its screen segment and its knob go in the deck's dial grid, in its own column.
    return h.div
      .class('deck-dial')
      .style({ display: 'contents' })
      .children(
        !covered &&
          h.div
            .attrs({
              'data-surface': `dial:${index}`,
              role: 'button',
              'aria-label': `${name} screen: tap, double tap, long press or right-click, swipe left or right`,
              ...(model.failure !== null ? { title: model.failure } : {}),
            })
            .style({ touchAction: 'none', gridRow: '2', gridColumn: column })
            .on('pointerdown', ({ button, x }) => DialMessage.PressedScreen({ button, x }), {
              capturePointer: true,
            })
            .on('pointermove', ({ x }) =>
              model.screenFrom === null ? undefined : DialMessage.MovedScreen({ x }),
            )
            .on('pointerup', ({ x }) => DialMessage.ReleasedScreen({ x }))
            .on('pointercancel', DialMessage.CancelledScreen())
            .on('contextmenu', DialMessage.LongPressedScreen(), { preventDefault: true })
            .children(
              faceView(h, { ...look, tick: model.tick, reveal: model.revealed }, { width, height }),
            ),
        h.div
          .attrs({
            'data-surface': `knob:${index}`,
            role: 'slider',
            tabindex: '0',
            'aria-label': `${name} knob: turn, press, hold, double press, turn while pressed`,
            'aria-valuetext': look.face.value ?? '',
          })
          .style({
            gridRow: '5',
            gridColumn: column,
            alignSelf: 'center',
            justifySelf: 'center',
            width: `${knob}px`,
            height: `${knob}px`,
            borderRadius: '50%',
            touchAction: 'none',
            cursor: 'grab',
          })
          .onMount(KnobWheel({}).pipe(Mount.map((delta) => DialMessage.TurnedDial({ delta }))))
          .on('pointerdown', ({ button, y }) => DialMessage.PressedKnob({ button, y }), {
            capturePointer: true,
          })
          .on('pointermove', ({ y }) =>
            model.knobFrom === null ? undefined : DialMessage.MovedKnob({ y }),
          )
          .on('pointerup', DialMessage.ReleasedKnob())
          .on('pointercancel', DialMessage.CancelledKnob())
          .on(
            'keydown',
            ({ key, repeat }) =>
              key === 'ArrowUp' || key === 'ArrowRight'
                ? DialMessage.TurnedDial({ delta: 1 })
                : key === 'ArrowDown' || key === 'ArrowLeft'
                  ? DialMessage.TurnedDial({ delta: -1 })
                  : (key === 'Enter' || key === ' ') && !repeat
                    ? DialMessage.PressedKnob({ button: 0, y: 0 })
                    : undefined,
            { preventDefault: true },
          )
          .on('keyup', ({ key }) =>
            key === 'Enter' || key === ' ' ? DialMessage.ReleasedKnob() : undefined,
          )
          .children(
            knobView(h, {
              size: knob,
              // Its own turns (mouse, keyboard) plus the physical knob's.
              rotation: model.rotation + physical.rotation,
              down: knobDown,
              id: h.id(`knob-${index}`),
            }),
          ),
      );
  },
});
