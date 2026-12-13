import type { Face } from '@systemcontrol/core/contract/Face.ts';
import type { Live } from '@systemcontrol/core/registry/Registry.ts';
import { Effect, Option, Schema, Stream } from 'effect';
import { AsyncResult } from 'effect/reactivity';
import { Command, Component, Subscription, UiSchema } from 'effect/ui';
import { Html } from 'effect/ui/html';
import { pluginOf } from './Surface.ts';
import { faceView, overflow, type Activity, type Look } from './FaceView.ts';
import { DeckBackend } from './DeckBackend.ts';
import * as Gesture from './Gesture.ts';
import { Binding, Dial } from '../profile/Profile.ts';
import { measured, widthArgs } from './Measure.ts';
import { SurfaceVars, TextWidths, TileFace } from './Queries.ts';
import { holdOf, styled, type VarFaces } from './Styled.ts';
import { shown } from './DeckKnob.ts';

/** How far a touch must travel on the screen to be a swipe, in screen pixels. */
export const travel = 24;

export const ScreenMessage = UiSchema.TaggedEnum({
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
  ElapsedFlash: {},
});
export type ScreenMessage = typeof ScreenMessage.Type;

export class RunScreenAction extends Command.Service<RunScreenAction>()('deck/RunScreenAction', {
  args: { binding: Binding },
  success: ScreenMessage,
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const backend = yield* DeckBackend;
      return ({ binding }) =>
        backend.invoke(binding.action, binding.input).pipe(
          Effect.match({
            onSuccess: () => ScreenMessage.SucceededAction(),
            onFailure: (error) => ScreenMessage.FailedAction({ reason: error.message }),
          }),
        );
    }),
  );
}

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
    input: { operation: opens.operation, input: opens.input, around: index, span },
  };
};

/**
 * The screen's gestures. A tap runs `touch`; on the deck's own segments it
 * then opens the panel the face offers, else presses the knob below.
 */
export const screenGestures = (dial: Dial | undefined, opens?: Binding): Gesture.Gestures => ({
  tap: dial?.touch ?? opens ?? dial?.press,
  hold: dial?.touchHold,
  double: dial?.touchDouble,
});

const ScreenModel = Schema.Struct({
  phase: Gesture.Phase,
  presses: Schema.Int,
  /** Where the touch started, to tell a swipe from a tap. */
  from: Schema.NullOr(Schema.Number),
  failure: Schema.NullOr(Schema.String),
  /** Steps of the slow scroll of a name too long for the screen. */
  tick: Schema.Int,
  /** Just touched, for the Studio's input outline: a tap from the device is over at once. */
  lit: Schema.Boolean,
  flashes: Schema.Int,
});

const scrollEvery = '100 millis';
const flashFor = '250 millis';

/** How a region looks: its face, styled with what was set on it. */
export const lookOf = (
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

const ScreenProps = Schema.Struct({
  /** The first segment it covers and how many. */
  from: Schema.Int,
  span: Schema.Int,
  /** What it shows and the gestures it takes, in a dial's terms. */
  dial: Schema.optional(Dial),
  width: Schema.Int,
  height: Schema.Int,
  /**
   * The deck's own segment, which falls back as the official deck does: a
   * tap opens the panel the face offers, else presses the knob below. A
   * strip app's region runs only what the app gave it.
   */
  segment: Schema.optional(Schema.Boolean),
  /** How many dials the deck has, to place a panel this one opens. */
  dials: Schema.optional(Schema.Int),
  /** A knob below is turning: a gauge shows its value inside the ring. */
  reveal: Schema.optional(Schema.Boolean),
  /** An action of the knob below failed. */
  knobFailure: Schema.optional(Schema.NullOr(Schema.String)),
});
type ScreenProps = typeof ScreenProps.Type;

const ScreenDef = Component.define({
  name: 'DeckScreen',
  props: ScreenProps,

  model: ScreenModel,
  message: ScreenMessage,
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
  bindings.flatMap((binding) => (binding ? [RunScreenAction.make({ binding })] : []));

const gestures = (props: ScreenProps, face?: AsyncResult.AsyncResult<Live<Face>, unknown>) =>
  props.segment === true
    ? screenGestures(
        props.dial,
        face === undefined ? undefined : opener(face, props.from, props.dials ?? 1),
      )
    : {
        tap: props.dial?.touch,
        hold: props.dial?.touchHold,
        double: props.dial?.touchDouble,
      };

/**
 * A region of the touch screen showing a face: a dial's own segment, or a
 * region a strip app laid out. Taps, double taps, long presses and swipes.
 */
export const DeckScreenLogic = ScreenDef.logic({
  init: () => ({
    phase: Gesture.idle,
    presses: 0,
    from: null,
    failure: null,
    tick: 0,
    lit: false,
    flashes: 0,
  }),
  update: {
    PressedScreen: ($, { x }) => {
      // A press on the screen may become a swipe, so even a lone tap waits for the release.
      const step = Gesture.pressed($.model.phase, gestures($.props), false);
      return $.evolve({
        phase: step.phase,
        presses: (n) => n + 1,
        from: x,
        failure: null,
        lit: true,
        flashes: (n) => n + 1,
      }).run(...run(step.run));
    },
    ReleasedScreen: ($, { x }) => {
      const { from } = $.model;
      const { dial } = $.props;
      const distance = from === null ? 0 : x - from;
      if (Math.abs(distance) >= travel && Gesture.isDown($.model.phase))
        return $.evolve({ phase: Gesture.idle, from: null }).run(
          ...run([distance < 0 ? dial?.swipeLeft : dial?.swipeRight]),
        );
      const step = Gesture.released($.model.phase, gestures($.props, $.queries.face));
      return $.evolve({ phase: step.phase, from: null }).run(...run(step.run));
    },
    CancelledScreen: ($) => $.evolve({ phase: Gesture.idle, from: null }),
    // The device reports a long press itself.
    LongPressedScreen: ($) =>
      $.evolve({
        phase: Gesture.idle,
        from: null,
        failure: null,
        lit: true,
        flashes: (n) => n + 1,
      }).run(...run([$.props.dial?.touchHold])),
    ElapsedScreenHold: ($) => {
      const step = Gesture.heldLong($.model.phase, gestures($.props));
      return $.evolve({ phase: step.phase }).run(...run(step.run));
    },
    ElapsedScreenDouble: ($) => {
      const step = Gesture.secondMissed($.model.phase, gestures($.props, $.queries.face));
      return $.evolve({ phase: step.phase }).run(...run(step.run));
    },
    SucceededAction: ($) => $.model,
    FailedAction: ($, { reason }) => $.evolve({ failure: reason }),
    ExpiredFailure: ($) => $.evolve({ failure: null }),
    TickedScroll: ($) => $.evolve({ tick: (tick) => tick + 1 }),
    ElapsedFlash: ($) => $.evolve({ lit: false }),
  },
  subscriptions: ({ model, props, queries }) => [
    model.lit &&
      Subscription.make('flash', model.flashes, () =>
        Stream.fromEffect(Effect.as(Effect.sleep(flashFor), ScreenMessage.ElapsedFlash())),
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
        Stream.tick(scrollEvery).pipe(Stream.map(() => ScreenMessage.TickedScroll())),
      ),
    Gesture.awaitsHold(model.phase, gestures(props)) &&
      Subscription.make('hold', model.presses, () =>
        Stream.fromEffect(
          Effect.as(Effect.sleep(holdOf(props.dial)), ScreenMessage.ElapsedScreenHold()),
        ),
      ),
    model.phase._tag === 'AwaitingSecond' &&
      Subscription.make('double', model.presses, () =>
        Stream.fromEffect(
          Effect.as(Effect.sleep(Gesture.doubleWithin), ScreenMessage.ElapsedScreenDouble()),
        ),
      ),
    model.failure !== null &&
      Subscription.make('failure', model.failure, () =>
        Stream.fromEffect(Effect.as(Effect.sleep('3 seconds'), ScreenMessage.ExpiredFailure())),
      ),
  ],
});

/** What a region is doing, for its look. */
export const screenActivity = (failure: string | null, running: boolean, down: boolean): Activity =>
  failure !== null ? 'failed' : running ? 'running' : down ? 'pressed' : 'idle';

export const DeckScreen = Html.component(DeckScreenLogic).make({
  view: (h, model) => {
    const { dial, from, span, width, height } = h.props;
    const failure = model.failure ?? h.props.knobFailure ?? null;
    const down = Gesture.isDown(model.phase);
    const activity = screenActivity(failure, h.isRunning(RunScreenAction), down);
    const look = measured(
      lookOf(h.queries.face, h.queries.vars, dial, failure, activity),
      { width, height },
      h.queries.widths,
    );
    return h.div
      .attrs({
        'data-surface': `screen:${from}:${span}`,
        ...pluginOf(shown(dial)?.operation),
        'aria-label': dial?.label ?? look.face.title ?? `Screen ${from + 1}`,
        ...(failure !== null ? { title: failure } : {}),
        ...(model.lit || down ? { 'data-input': '' } : {}),
      })
      .on('pointerdown', ({ x }) => ScreenMessage.PressedScreen({ x }))
      .on('pointerup', ({ x }) => ScreenMessage.ReleasedScreen({ x }))
      .on('pointercancel', ScreenMessage.CancelledScreen())
      .on('contextmenu', ScreenMessage.LongPressedScreen())
      .children(
        faceView(
          h,
          { ...look, tick: model.tick, reveal: h.props.reveal ?? false },
          { width, height },
        ),
      );
  },
});
