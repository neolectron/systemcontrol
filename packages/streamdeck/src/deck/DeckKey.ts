import { Effect, Schema, Stream } from 'effect';
import { AsyncResult } from 'effect/reactivity';
import { Command, Subscription, UiSchema } from 'effect/ui';
import { Html } from 'effect/ui/html';
import { faceView, type Activity, type Look } from '../ui/FaceView.ts';
import { DeckBackend } from './DeckBackend.ts';
import { Binding, Tile } from './Profile.ts';
import { TileFace } from './Queries.ts';

/** Long enough that a firm tap is not a hold; short enough not to feel stuck. */
export const holdAfter = '500 millis';
/** How long a release waits for a second press before running the tap. */
export const doubleWithin = '250 millis';

export const KeyMessage = UiSchema.TaggedEnum({
  PressedKey: {},
  ReleasedKey: {},
  CancelledPress: {},
  ElapsedHold: {},
  ElapsedDoubleWindow: {},
  SucceededAction: {},
  FailedAction: { reason: Schema.String },
  ExpiredFailure: {},
});
export type KeyMessage = typeof KeyMessage.Type;

/**
 * Where a press is. A key with only a tap fires on press for snappiness;
 * a hold or a double press needs the gesture to finish first.
 */
const Phase = Schema.Union([
  Schema.TaggedStruct('Idle', {}),
  Schema.TaggedStruct('Down', { fired: Schema.Boolean }),
  Schema.TaggedStruct('Held', {}),
  Schema.TaggedStruct('AwaitingSecond', {}),
  Schema.TaggedStruct('DownAgain', {}),
]);

export class RunKeyAction extends Command.Service<RunKeyAction>()('deck/RunKeyAction', {
  args: { binding: Binding },
  success: KeyMessage,
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const backend = yield* DeckBackend;
      return ({ binding }) =>
        backend.invoke(binding.action, binding.input).pipe(
          Effect.match({
            onSuccess: () => KeyMessage.SucceededAction(),
            onFailure: (error) => KeyMessage.FailedAction({ reason: error.message }),
          }),
        );
    }),
  );
}

/** What a tile shows: its `show`, else the face of its first gesture (tap, then hold, then double press). */
export const shown = (tile: Tile | undefined) => {
  const binding = tile?.tap ?? tile?.hold ?? tile?.double;
  const show = tile?.show ?? (binding && { operation: binding.action, input: binding.input });
  return show ? { operation: show.operation, input: show.input } : undefined;
};

const DeckKeyDef = Html.component({
  name: 'DeckKey',
  props: Schema.Struct({
    index: Schema.Int,
    tile: Schema.optional(Tile),
    width: Schema.Int,
    height: Schema.Int,
  }),
  model: Schema.Struct({
    phase: Phase,
    /** Counts presses, so each one gets its own hold and double-press timers. */
    presses: Schema.Int,
    failure: Schema.NullOr(Schema.String),
  }),
  message: KeyMessage,
  queries: {
    face: { query: TileFace, args: ({ props }) => shown(props.tile) },
  },
});

const run = (binding: Binding | undefined) => (binding ? [RunKeyAction.make({ binding })] : []);

export const DeckKey = DeckKeyDef.make({
  init: () => ({ phase: { _tag: 'Idle' }, presses: 0, failure: null }),
  update: {
    PressedKey: ($) => {
      const { tile } = $.props;
      const presses = $.model.presses + 1;
      if ($.model.phase._tag === 'AwaitingSecond')
        return $.evolve({ phase: { _tag: 'DownAgain' }, presses, failure: null });
      const immediate = !tile?.hold && !tile?.double;
      return $.evolve({ phase: { _tag: 'Down', fired: immediate }, presses, failure: null }).run(
        ...(immediate ? run(tile?.tap) : []),
      );
    },
    ReleasedKey: ($) => {
      const { phase } = $.model;
      const { tile } = $.props;
      const release =
        phase._tag === 'AwaitingSecond' || phase._tag === 'Idle' ? [] : run(tile?.release);
      if (phase._tag === 'Down' && !phase.fired)
        return tile?.double
          ? $.evolve({ phase: { _tag: 'AwaitingSecond' } }).run(...release)
          : $.evolve({ phase: { _tag: 'Idle' } }).run(...run(tile?.tap), ...release);
      if (phase._tag === 'DownAgain')
        return $.evolve({ phase: { _tag: 'Idle' } }).run(...run(tile?.double), ...release);
      return phase._tag === 'AwaitingSecond'
        ? $.model
        : $.evolve({ phase: { _tag: 'Idle' } }).run(...release);
    },
    CancelledPress: ($) =>
      $.model.phase._tag === 'AwaitingSecond' || $.model.phase._tag === 'Idle'
        ? $.model
        : $.evolve({ phase: { _tag: 'Idle' } }).run(...run($.props.tile?.release)),
    ElapsedHold: ($) =>
      $.model.phase._tag === 'Down'
        ? $.evolve({ phase: { _tag: 'Held' } }).run(...run($.props.tile?.hold))
        : $.model,
    ElapsedDoubleWindow: ($) =>
      $.model.phase._tag === 'AwaitingSecond'
        ? $.evolve({ phase: { _tag: 'Idle' } }).run(...run($.props.tile?.tap))
        : $.model,
    SucceededAction: ($) => $.model,
    FailedAction: ($, { reason }) => $.evolve({ failure: reason }),
    ExpiredFailure: ($) => $.evolve({ failure: null }),
  },
  subscriptions: ({ model, props }) => [
    model.phase._tag === 'Down' &&
      !model.phase.fired &&
      props.tile?.hold !== undefined &&
      Subscription.make('hold', model.presses, () =>
        Stream.fromEffect(Effect.as(Effect.sleep(holdAfter), KeyMessage.ElapsedHold())),
      ),
    model.phase._tag === 'AwaitingSecond' &&
      Subscription.make('double', model.presses, () =>
        Stream.fromEffect(Effect.as(Effect.sleep(doubleWithin), KeyMessage.ElapsedDoubleWindow())),
      ),
    model.failure !== null &&
      Subscription.make('failure', model.presses, () =>
        Stream.fromEffect(Effect.as(Effect.sleep('3 seconds'), KeyMessage.ExpiredFailure())),
      ),
  ],
  view: (h, model) => {
    const { tile, index, width, height } = h.props;
    const pressed =
      model.phase._tag === 'Down' ||
      model.phase._tag === 'DownAgain' ||
      model.phase._tag === 'Held';
    const activity: Activity =
      model.failure !== null
        ? 'failed'
        : h.isRunning(RunKeyAction)
          ? 'running'
          : pressed
            ? 'pressed'
            : 'idle';
    const face = h.queries.face;
    const look: Look = AsyncResult.match(face, {
      onInitial: () => ({ face: {}, activity }),
      onFailure: () => ({ face: {}, note: 'Offline', activity }),
      onSuccess: ({ value }) =>
        value._tag === 'Ready'
          ? { face: value.value, activity }
          : { face: {}, note: 'Unavailable', activity },
    });
    const merged: Look = {
      ...look,
      face: {
        ...look.face,
        ...(tile?.icon !== undefined ? { icon: tile.icon } : {}),
        ...(tile?.label !== undefined ? { title: tile.label } : {}),
      },
      note: model.failure !== null ? 'Failed' : look.note,
    };
    return h.div
      .attrs({
        'data-surface': `key:${index}`,
        role: 'button',
        tabindex: '0',
        'aria-label': merged.face.title ?? `Key ${index + 1}`,
        ...(model.failure !== null ? { title: model.failure } : {}),
      })
      .on('pointerdown', KeyMessage.PressedKey())
      .on('pointerup', KeyMessage.ReleasedKey())
      .on('pointercancel', KeyMessage.CancelledPress())
      .on('pointerleave', () => (pressed ? KeyMessage.CancelledPress() : undefined))
      .children(
        tile === undefined ? emptyKey(h, width, height) : faceView(h, merged, { width, height }),
      );
  },
});

const emptyKey = <M>(h: Html.H<M>, width: number, height: number) =>
  h.div.style({ width: `${width}px`, height: `${height}px`, background: '#1c1d23' }).children();
