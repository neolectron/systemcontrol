import type { Face } from '@systemcontrol/core/contract/Face.ts';
import type { Live } from '@systemcontrol/core/registry/Registry.ts';
import { Effect, Option, Schema, Stream } from 'effect';
import { AsyncResult } from 'effect/reactivity';
import { Command, Subscription, UiSchema } from 'effect/ui';
import { Html } from 'effect/ui/html';
import { pluginOf } from './Surface.ts';
import { knobView } from './Knob.ts';
import { faceView, overflow, type Activity, type Look } from './FaceView.ts';
import { DeckBackend } from './DeckBackend.ts';
import * as Gesture from './Gesture.ts';
import { Binding, Dial } from '../profile/Profile.ts';
import { measured, widthArgs } from './Measure.ts';
import { SurfaceVars, TextWidths, TileFace } from './Queries.ts';
import { holdOf, styled, type VarFaces } from './Styled.ts';

/** Turns closer together than this become one call with their summed delta. */
export const coalesce = '40 millis';
/** How far a touch must travel on the screen to be a swipe, in screen pixels. */
export const travel = 24;

export const DialMessage = UiSchema.TaggedEnum({
  PressedKnob: {},
  ReleasedKnob: {},
  CancelledKnob: {},
  ElapsedKnobHold: {},
  ElapsedKnobDouble: {},
  TurnedDial: { delta: Schema.Int },
  ElapsedTurnWindow: {},
  PressedScreen: { x: Schema.Number },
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
  ElapsedFlash: {},
});

/** What a dial tells the deck: its value is shown while its knob turns, then not. */
export const DialEvents = UiSchema.TaggedEnum({ Revealed: { on: Schema.Boolean } });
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
 * The panel a face opens on a tap, as a `deck.show-panel` binding: it opens
 * around the tapped segment, over up to `openedSpan` free segments next to it.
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
      around: index,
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

const DialModel = Schema.Struct({
  knob: Gesture.Phase,
  knobPresses: Schema.Int,
  screen: Gesture.Phase,
  screenPresses: Schema.Int,
  /** Where the touch on the screen started, to tell a swipe from a tap. */
  screenFrom: Schema.NullOr(Schema.Number),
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
  /**
   * The knob or the screen was just used, for the Studio's input outline: a
   * tap or a turn from the device is over at once, so it shows a moment.
   */
  knobLit: Schema.Boolean,
  screenLit: Schema.Boolean,
  flashes: Schema.Int,
});
type Model = typeof DialModel.Type;

/** How long the value stays in the ring after the knob was used. */
const revealFor = '2 seconds';
/** How long a tap or a turn stays outlined in the Studio. */
const flashFor = '250 millis';
const scrollEvery = '100 millis';

/** How a dial's screen looks: its face, styled with what was set on the dial. */
const lookOf = (
  face: AsyncResult.AsyncResult<Live<Face>, unknown>,
  vars: AsyncResult.AsyncResult<VarFaces, unknown>,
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
    ...styled(
      look,
      dial,
      Option.getOrElse(AsyncResult.value(vars), () => ({})),
    ),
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
  events: DialEvents,
  queries: {
    face: { query: TileFace, args: ({ props }) => shown(props.dial) },
    vars: {
      query: SurfaceVars,
      args: ({ props }) => (props.dial?.vars === undefined ? undefined : { vars: props.dial.vars }),
    },
    widths: {
      query: TextWidths,
      args: ({ props, model, queries }) =>
        widthArgs(lookOf(queries.face, queries.vars, props.dial, model.failure, 'idle'), props),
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
  // The knob turns on screen even when nothing is bound to the turn.
  if (binding === undefined)
    return {
      model: { ...model, rotation: model.rotation + delta },
      run: [] as ReadonlyArray<Binding>,
    };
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
    screen: Gesture.idle,
    screenPresses: 0,
    screenFrom: null,
    pending: 0,
    pushed: false,
    bursts: 0,
    rotation: 0,
    failure: null,
    tick: 0,
    touches: 0,
    revealed: false,
    knobLit: false,
    screenLit: false,
    flashes: 0,
  }),
  update: {
    PressedKnob: ($) => {
      const step = Gesture.pressed($.model.knob, knobGestures($.props.dial), false);
      return $.evolve({
        touches: (n) => n + 1,
        revealed: true,
        knob: step.phase,
        knobPresses: (n) => n + 1,
        failure: null,
        knobLit: true,
        flashes: (n) => n + 1,
      }).run(...run(step.run));
    },
    ReleasedKnob: ($) => {
      const step = Gesture.released($.model.knob, knobGestures($.props.dial));
      return $.evolve({ knob: step.phase }).run(...run(step.run));
    },
    CancelledKnob: ($) => {
      const step = Gesture.cancelled($.model.knob, knobGestures($.props.dial));
      return $.evolve({ knob: step.phase }).run(...run(step.run));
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
      const turnedNow = $.set({
        ...next.model,
        touches: next.model.touches + 1,
        revealed: true,
        knobLit: true,
        flashes: next.model.flashes + 1,
      }).run(...run(next.run));
      return $.model.revealed ? turnedNow : turnedNow.emit(DialEvents.Revealed({ on: true }));
    },
    TickedScroll: ($) => $.evolve({ tick: (tick) => tick + 1 }),
    ElapsedReveal: ($) => $.evolve({ revealed: false }).emit(DialEvents.Revealed({ on: false })),
    ElapsedFlash: ($) => $.evolve({ knobLit: false, screenLit: false }),
    ElapsedTurnWindow: ($) => $.evolve({ pending: 0 }).run(...run(flush($.model, $.props.dial))),
    PressedScreen: ($, { x }) => {
      // A press on the screen may become a swipe, so even a lone tap waits for the release.
      const step = Gesture.pressed($.model.screen, screenGestures($.props.dial), false);
      return $.evolve({
        screen: step.phase,
        screenPresses: (n) => n + 1,
        screenFrom: x,
        failure: null,
        screenLit: true,
        flashes: (n) => n + 1,
      }).run(...run(step.run));
    },
    ReleasedScreen: ($, { x }) => {
      const { screenFrom } = $.model;
      const { dial } = $.props;
      const distance = screenFrom === null ? 0 : x - screenFrom;
      if (Math.abs(distance) >= travel && Gesture.isDown($.model.screen))
        return $.evolve({ screen: Gesture.idle, screenFrom: null }).run(
          ...run([distance < 0 ? dial?.swipeLeft : dial?.swipeRight]),
        );
      const step = Gesture.released(
        $.model.screen,
        screenGestures(dial, opener($.queries.face, $.props.index, $.props.dials ?? 1)),
      );
      return $.evolve({ screen: step.phase, screenFrom: null }).run(...run(step.run));
    },
    CancelledScreen: ($) => $.evolve({ screen: Gesture.idle, screenFrom: null }),
    // The device reports a long press itself.
    LongPressedScreen: ($) =>
      $.evolve({
        screen: Gesture.idle,
        screenFrom: null,
        failure: null,
        screenLit: true,
        flashes: (n) => n + 1,
      }).run(...run([$.props.dial?.touchHold])),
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
    (model.knobLit || model.screenLit) &&
      Subscription.make('flash', model.flashes, () =>
        Stream.fromEffect(Effect.as(Effect.sleep(flashFor), DialMessage.ElapsedFlash())),
      ),
    model.revealed &&
      Subscription.make('reveal', model.touches, () =>
        Stream.fromEffect(Effect.as(Effect.sleep(revealFor), DialMessage.ElapsedReveal())),
      ),
    overflow(
      measured(
        lookOf(queries.face, queries.vars, props.dial, model.failure, 'idle'),
        props,
        queries.widths,
      ),
      props,
    ) > 0 &&
      Subscription.make('scroll', null, () =>
        Stream.tick(scrollEvery).pipe(Stream.map(() => DialMessage.TickedScroll())),
      ),
    Gesture.awaitsHold(model.knob, knobGestures(props.dial)) &&
      Subscription.make('knob-hold', model.knobPresses, () =>
        Stream.fromEffect(
          Effect.as(Effect.sleep(holdOf(props.dial)), DialMessage.ElapsedKnobHold()),
        ),
      ),
    model.knob._tag === 'AwaitingSecond' &&
      Subscription.make('knob-double', model.knobPresses, () =>
        Stream.fromEffect(
          Effect.as(Effect.sleep(Gesture.doubleWithin), DialMessage.ElapsedKnobDouble()),
        ),
      ),
    Gesture.awaitsHold(model.screen, screenGestures(props.dial)) &&
      Subscription.make('screen-hold', model.screenPresses, () =>
        Stream.fromEffect(
          Effect.as(Effect.sleep(holdOf(props.dial)), DialMessage.ElapsedScreenHold()),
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
      lookOf(h.queries.face, h.queries.vars, dial, model.failure, activity),
      { width, height },
      h.queries.widths,
    );
    const name = dial?.label ?? look.face.title ?? `Dial ${index + 1}`;
    // The device's input arrives as these events (see Painter.route); the
    // Studio mirrors the surfaces and sends input the same way.
    return h.div.children(
      !covered &&
        h.div
          .attrs({
            'data-surface': `dial:${index}`,
            ...pluginOf(shown(dial)?.operation),
            'aria-label': name,
            ...(model.failure !== null ? { title: model.failure } : {}),
            ...(model.screenLit || Gesture.isDown(model.screen) ? { 'data-input': '' } : {}),
          })
          .on('pointerdown', ({ x }) => DialMessage.PressedScreen({ x }))
          .on('pointerup', ({ x }) => DialMessage.ReleasedScreen({ x }))
          .on('pointercancel', DialMessage.CancelledScreen())
          .on('contextmenu', DialMessage.LongPressedScreen())
          .children(
            faceView(h, { ...look, tick: model.tick, reveal: model.revealed }, { width, height }),
          ),
      h.div
        .attrs({
          'data-surface': `knob:${index}`,
          'aria-label': name,
          'aria-valuetext': look.face.value ?? '',
          ...(model.knobLit || Gesture.isDown(model.knob) ? { 'data-input': '' } : {}),
        })
        .on('pointerdown', DialMessage.PressedKnob())
        .on('pointerup', DialMessage.ReleasedKnob())
        .on('pointercancel', DialMessage.CancelledKnob())
        .on('keydown', ({ key }) =>
          key === 'ArrowUp'
            ? DialMessage.TurnedDial({ delta: 1 })
            : key === 'ArrowDown'
              ? DialMessage.TurnedDial({ delta: -1 })
              : undefined,
        )
        .children(
          knobView(h, {
            size: knob,
            rotation: model.rotation,
            down: Gesture.isDown(model.knob),
            id: `knob-${index}`,
          }),
        ),
    );
  },
});
