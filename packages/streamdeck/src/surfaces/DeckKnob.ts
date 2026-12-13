import { Effect, Option, Schema, Stream } from 'effect';
import { AsyncResult } from 'effect/reactivity';
import { Command, Component, Subscription, UiSchema } from 'effect/ui';
import { Html } from 'effect/ui/html';
import { knobView } from './Knob.ts';
import { DeckBackend } from './DeckBackend.ts';
import * as Gesture from './Gesture.ts';
import { Binding, Dial } from '../profile/Profile.ts';
import { TileFace } from './Queries.ts';
import { holdOf } from './Styled.ts';

/** Turns closer together than this become one call with their summed delta. */
export const coalesce = '40 millis';

export const KnobMessage = UiSchema.TaggedEnum({
  PressedKnob: {},
  ReleasedKnob: {},
  CancelledKnob: {},
  ElapsedKnobHold: {},
  ElapsedKnobDouble: {},
  TurnedKnob: { delta: Schema.Int },
  ElapsedTurnWindow: {},
  SucceededAction: {},
  FailedAction: { reason: Schema.String },
  ExpiredFailure: {},
  ElapsedReveal: {},
  ElapsedFlash: {},
});
export type KnobMessage = typeof KnobMessage.Type;

/**
 * What a knob tells the deck: its value is shown while it turns, then not;
 * an action it ran failed, then the failure expired. The deck shows both on
 * the screen above it, whatever lies there.
 */
export const KnobEvents = UiSchema.TaggedEnum({
  Revealed: { on: Schema.Boolean },
  Failed: { reason: Schema.NullOr(Schema.String) },
});

export class RunKnobAction extends Command.Service<RunKnobAction>()('deck/RunKnobAction', {
  args: { binding: Binding },
  success: KnobMessage,
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const backend = yield* DeckBackend;
      return ({ binding }) =>
        backend.invoke(binding.action, binding.input).pipe(
          Effect.match({
            onSuccess: () => KnobMessage.SucceededAction(),
            onFailure: (error) => KnobMessage.FailedAction({ reason: error.message }),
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

const KnobModel = Schema.Struct({
  phase: Gesture.Phase,
  presses: Schema.Int,
  /** Rotation not sent yet, and whether it was turned with the knob held down. */
  pending: Schema.Int,
  pushed: Schema.Boolean,
  /** Counts bursts of turns, so each burst gets its own flush timer. */
  bursts: Schema.Int,
  /** Where the knob's mark points, in steps, for feedback only. */
  rotation: Schema.Int,
  failure: Schema.NullOr(Schema.String),
  /** Counts knob actions; while one is recent the value shows above it. */
  touches: Schema.Int,
  revealed: Schema.Boolean,
  /** Just used, for the Studio's input outline: a turn is over at once, so it shows a moment. */
  lit: Schema.Boolean,
  flashes: Schema.Int,
});
type Model = typeof KnobModel.Type;

/** How long the value stays shown after the knob was used. */
const revealFor = '2 seconds';
/** How long a turn stays outlined in the Studio. */
const flashFor = '250 millis';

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
  const pushed = Gesture.isDown(model.phase) && dial?.pushTurn !== undefined;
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
      phase: pushed ? Gesture.heldPushed(model.phase) : model.phase,
      pending: (fresh ? 0 : model.pending) + delta,
      pushed,
      bursts: fresh ? model.bursts + 1 : model.bursts,
      rotation: model.rotation + delta,
    },
    run: sent,
  };
};

const run = (bindings: ReadonlyArray<Binding | undefined>) =>
  bindings.flatMap((binding) => (binding ? [RunKnobAction.make({ binding })] : []));

/**
 * A dial's knob: turned, pushed, held, double pressed and push-turned. It has
 * no screen of its own; what it shows is drawn on the screen above it by
 * whatever lies there (see DeckView).
 */
export const DeckKnobLogic = Component.define({
  name: 'DeckKnob',
  props: Schema.Struct({
    index: Schema.Int,
    dial: Schema.optional(Dial),
    /** The knob's diameter. */
    size: Schema.Int,
  }),
  model: KnobModel,
  message: KnobMessage,
  events: KnobEvents,
  queries: { face: { query: TileFace, args: ({ props }) => shown(props.dial) } },
}).logic({
  init: () => ({
    phase: Gesture.idle,
    presses: 0,
    pending: 0,
    pushed: false,
    bursts: 0,
    rotation: 0,
    failure: null,
    touches: 0,
    revealed: false,
    lit: false,
    flashes: 0,
  }),
  update: {
    PressedKnob: ($) => {
      const step = Gesture.pressed($.model.phase, knobGestures($.props.dial), false);
      return $.evolve({
        touches: (n) => n + 1,
        revealed: true,
        phase: step.phase,
        presses: (n) => n + 1,
        lit: true,
        flashes: (n) => n + 1,
      }).run(...run(step.run));
    },
    ReleasedKnob: ($) => {
      const step = Gesture.released($.model.phase, knobGestures($.props.dial));
      return $.evolve({ phase: step.phase }).run(...run(step.run));
    },
    CancelledKnob: ($) => {
      const step = Gesture.cancelled($.model.phase, knobGestures($.props.dial));
      return $.evolve({ phase: step.phase }).run(...run(step.run));
    },
    ElapsedKnobHold: ($) => {
      const step = Gesture.heldLong($.model.phase, knobGestures($.props.dial));
      return $.evolve({ phase: step.phase }).run(...run(step.run));
    },
    ElapsedKnobDouble: ($) => {
      const step = Gesture.secondMissed($.model.phase, knobGestures($.props.dial));
      return $.evolve({ phase: step.phase }).run(...run(step.run));
    },
    TurnedKnob: ($, { delta }) => {
      const next = turned($.model, $.props.dial, delta);
      const turnedNow = $.set({
        ...next.model,
        touches: next.model.touches + 1,
        revealed: true,
        lit: true,
        flashes: next.model.flashes + 1,
      }).run(...run(next.run));
      return $.model.revealed ? turnedNow : turnedNow.emit(KnobEvents.Revealed({ on: true }));
    },
    ElapsedReveal: ($) => $.evolve({ revealed: false }).emit(KnobEvents.Revealed({ on: false })),
    ElapsedFlash: ($) => $.evolve({ lit: false }),
    ElapsedTurnWindow: ($) => $.evolve({ pending: 0 }).run(...run(flush($.model, $.props.dial))),
    SucceededAction: ($) => $.model,
    FailedAction: ($, { reason }) =>
      $.evolve({ failure: reason }).emit(KnobEvents.Failed({ reason })),
    ExpiredFailure: ($) => $.evolve({ failure: null }).emit(KnobEvents.Failed({ reason: null })),
  },
  subscriptions: ({ model, props }) => [
    model.lit &&
      Subscription.make('flash', model.flashes, () =>
        Stream.fromEffect(Effect.as(Effect.sleep(flashFor), KnobMessage.ElapsedFlash())),
      ),
    model.revealed &&
      Subscription.make('reveal', model.touches, () =>
        Stream.fromEffect(Effect.as(Effect.sleep(revealFor), KnobMessage.ElapsedReveal())),
      ),
    Gesture.awaitsHold(model.phase, knobGestures(props.dial)) &&
      Subscription.make('hold', model.presses, () =>
        Stream.fromEffect(
          Effect.as(Effect.sleep(holdOf(props.dial)), KnobMessage.ElapsedKnobHold()),
        ),
      ),
    model.phase._tag === 'AwaitingSecond' &&
      Subscription.make('double', model.presses, () =>
        Stream.fromEffect(
          Effect.as(Effect.sleep(Gesture.doubleWithin), KnobMessage.ElapsedKnobDouble()),
        ),
      ),
    model.pending !== 0 &&
      Subscription.make('turn', model.bursts, () =>
        Stream.fromEffect(Effect.as(Effect.sleep(coalesce), KnobMessage.ElapsedTurnWindow())),
      ),
    model.failure !== null &&
      Subscription.make('failure', model.failure, () =>
        Stream.fromEffect(Effect.as(Effect.sleep('3 seconds'), KnobMessage.ExpiredFailure())),
      ),
  ],
});

/** A knob turn as the device delivers it: an arrow key (see Painter.route). */
export const turnOf = (key: string) =>
  key === 'ArrowUp'
    ? KnobMessage.TurnedKnob({ delta: 1 })
    : key === 'ArrowDown'
      ? KnobMessage.TurnedKnob({ delta: -1 })
      : undefined;

export const DeckKnob = Html.component(DeckKnobLogic).make({
  view: (h, model) => {
    const { dial, index, size } = h.props;
    const live = Option.getOrUndefined(AsyncResult.value(h.queries.face));
    const face = live?._tag === 'Ready' ? live.value : undefined;
    const name = dial?.label ?? face?.title ?? `Dial ${index + 1}`;
    const down = Gesture.isDown(model.phase);
    // The device's input arrives as these events (see Painter.route); the
    // Studio mirrors the knob and sends input the same way.
    return h.div
      .attrs({
        'data-surface': `knob:${index}`,
        'aria-label': name,
        'aria-valuetext': face?.value ?? '',
        ...(model.failure !== null ? { title: model.failure } : {}),
        ...(model.lit || down ? { 'data-input': '' } : {}),
      })
      .on('pointerdown', KnobMessage.PressedKnob())
      .on('pointerup', KnobMessage.ReleasedKnob())
      .on('pointercancel', KnobMessage.CancelledKnob())
      .on('keydown', ({ key }) => turnOf(key))
      .children(knobView(h, { size, rotation: model.rotation, down, id: `knob-${index}` }));
  },
});
