import { Effect, Schema, Stream } from 'effect';
import { AsyncResult } from 'effect/reactivity';
import { Command, Subscription, UiSchema } from 'effect/ui';
import { Html } from 'effect/ui/html';
import { faceView, type Activity, type Look } from '../ui/FaceView.ts';
import { DeckBackend } from './DeckBackend.ts';
import { Binding, Dial } from './Profile.ts';
import { TileFace } from './Queries.ts';

/** Turns closer together than this become one call with their summed delta. */
export const coalesce = '40 millis';

export const DialMessage = UiSchema.TaggedEnum({
  TurnedDial: { delta: Schema.Int },
  PressedDial: {},
  ElapsedTurnWindow: {},
  SucceededAction: {},
  FailedAction: { reason: Schema.String },
  ExpiredFailure: {},
});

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

export const DeckDial = Html.component({
  name: 'DeckDial',
  props: Schema.Struct({
    index: Schema.Int,
    dial: Schema.optional(Dial),
    width: Schema.Int,
    height: Schema.Int,
  }),
  model: Schema.Struct({
    /** Rotation not sent yet. */
    pending: Schema.Int,
    /** Counts bursts of turns, so each burst gets its own flush timer. */
    bursts: Schema.Int,
    failure: Schema.NullOr(Schema.String),
  }),
  message: DialMessage,
  queries: {
    face: { query: TileFace, args: ({ props }) => shown(props.dial) },
  },
}).make({
  init: () => ({ pending: 0, bursts: 0, failure: null }),
  update: {
    TurnedDial: ($, { delta }) =>
      $.props.dial?.turn === undefined
        ? $.model
        : $.evolve({
            pending: (pending) => pending + delta,
            bursts: (bursts) => ($.model.pending === 0 ? bursts + 1 : bursts),
          }),
    ElapsedTurnWindow: ($) => {
      const turn = $.props.dial?.turn;
      return turn === undefined || $.model.pending === 0
        ? $.model
        : $.evolve({ pending: 0 }).run(
            RunDialAction.make({ binding: withDelta(turn, $.model.pending) }),
          );
    },
    PressedDial: ($) => {
      const press = $.props.dial?.press;
      return press === undefined
        ? $.model
        : $.evolve({ failure: null }).run(RunDialAction.make({ binding: press }));
    },
    SucceededAction: ($) => $.model,
    FailedAction: ($, { reason }) => $.evolve({ failure: reason }),
    ExpiredFailure: ($) => $.evolve({ failure: null }),
  },
  subscriptions: ({ model }) => [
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
    const { dial, index, width, height } = h.props;
    const activity: Activity =
      model.failure !== null ? 'failed' : h.isRunning(RunDialAction) ? 'running' : 'idle';
    const look: Look = AsyncResult.match(h.queries.face, {
      onInitial: () => ({ face: {}, activity }),
      onFailure: () => ({ face: {}, note: 'Offline', activity }),
      onSuccess: ({ value }) =>
        value._tag === 'Ready'
          ? { face: value.value, activity }
          : { face: {}, note: 'Unavailable', activity },
    });
    return h.div
      .attrs({
        'data-surface': `dial:${index}`,
        role: 'slider',
        tabindex: '0',
        'aria-label': dial?.label ?? look.face.title ?? `Dial ${index + 1}`,
        'aria-valuetext': look.face.value ?? '',
      })
      .on('click', DialMessage.PressedDial())
      .on(
        'keydown',
        ({ key }) =>
          key === 'ArrowUp' || key === 'ArrowRight'
            ? DialMessage.TurnedDial({ delta: 1 })
            : key === 'ArrowDown' || key === 'ArrowLeft'
              ? DialMessage.TurnedDial({ delta: -1 })
              : key === 'Enter' || key === ' '
                ? DialMessage.PressedDial()
                : undefined,
        { preventDefault: true },
      )
      .children(
        faceView(
          h,
          {
            ...look,
            face: {
              ...look.face,
              ...(dial?.icon !== undefined ? { icon: dial.icon } : {}),
              ...(dial?.label !== undefined ? { title: dial.label } : {}),
            },
            note: model.failure !== null ? 'Failed' : look.note,
          },
          { width, height },
        ),
      );
  },
});
