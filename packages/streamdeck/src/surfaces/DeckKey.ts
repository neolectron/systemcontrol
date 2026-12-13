import { Effect, Option, Schema, Stream } from 'effect';
import { AsyncResult } from 'effect/reactivity';
import { Command, Component, Subscription, UiSchema } from 'effect/ui';
import { Html } from 'effect/ui/html';
import { pluginOf } from './Surface.ts';
import type { Face } from '@systemcontrol/core/contract/Face.ts';
import type { Live } from '@systemcontrol/core/registry/Registry.ts';
import { faceView, overflow, vars, type Activity, type Look } from './FaceView.ts';
import { DeckBackend } from './DeckBackend.ts';
import * as Gesture from './Gesture.ts';
import { Binding, Tile } from '../profile/Profile.ts';
import { measured, widthArgs } from './Measure.ts';
import { SurfaceVars, TextWidths, TileFace } from './Queries.ts';
import { holdOf, styled, type VarFaces } from './Styled.ts';

export const KeyMessage = UiSchema.TaggedEnum({
  PressedKey: {},
  ReleasedKey: {},
  CancelledPress: {},
  ElapsedHold: {},
  ElapsedDoubleWindow: {},
  SucceededAction: {},
  FailedAction: { reason: Schema.String },
  ExpiredFailure: {},
  TickedScroll: {},
});
export type KeyMessage = typeof KeyMessage.Type;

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

/** How often a value line too long for its key moves a step. */
const scrollEvery = '100 millis';

/** How a key looks: its face, styled with what was set on the tile. */
export const lookOf = (
  face: AsyncResult.AsyncResult<Live<Face>, unknown>,
  named: AsyncResult.AsyncResult<VarFaces, unknown>,
  tile: Tile | undefined,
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
      tile,
      Option.getOrElse(AsyncResult.value(named), () => ({})),
    ),
    note: failure !== null ? 'Failed' : look.note,
  };
};

const DeckKeyDef = Component.define({
  name: 'DeckKey',
  props: Schema.Struct({
    index: Schema.Int,
    tile: Schema.optional(Tile),
    width: Schema.Int,
    height: Schema.Int,
  }),
  model: Schema.Struct({
    phase: Gesture.Phase,
    /** Counts presses, so each one gets its own hold and double-press timers. */
    presses: Schema.Int,
    failure: Schema.NullOr(Schema.String),
    /** Steps of the value line's slow scroll, when it doesn't fit. */
    tick: Schema.Int,
  }),
  message: KeyMessage,
  queries: {
    face: { query: TileFace, args: ({ props }) => shown(props.tile) },
    vars: {
      query: SurfaceVars,
      args: ({ props }) => (props.tile?.vars === undefined ? undefined : { vars: props.tile.vars }),
    },
    widths: {
      query: TextWidths,
      args: ({ props, model, queries }) =>
        widthArgs(lookOf(queries.face, queries.vars, props.tile, model.failure, 'idle'), props),
    },
  },
});

const run = (bindings: ReadonlyArray<Binding>) =>
  bindings.map((binding) => RunKeyAction.make({ binding }));

/** A key's state machine: gestures, its action running, failures and the scroll; each host adds its own view. */
export const DeckKeyLogic = DeckKeyDef.logic({
  init: () => ({ phase: Gesture.idle, presses: 0, failure: null, tick: 0 }),
  update: {
    PressedKey: ($) => {
      const step = Gesture.pressed($.model.phase, $.props.tile ?? {}, true);
      return $.evolve({ phase: step.phase, presses: (n) => n + 1, failure: null }).run(
        ...run(step.run),
      );
    },
    ReleasedKey: ($) => {
      const step = Gesture.released($.model.phase, $.props.tile ?? {});
      return $.evolve({ phase: step.phase }).run(...run(step.run));
    },
    CancelledPress: ($) => {
      const step = Gesture.cancelled($.model.phase, $.props.tile ?? {});
      return $.evolve({ phase: step.phase }).run(...run(step.run));
    },
    ElapsedHold: ($) => {
      const step = Gesture.heldLong($.model.phase, $.props.tile ?? {});
      return $.evolve({ phase: step.phase }).run(...run(step.run));
    },
    ElapsedDoubleWindow: ($) => {
      const step = Gesture.secondMissed($.model.phase, $.props.tile ?? {});
      return $.evolve({ phase: step.phase }).run(...run(step.run));
    },
    SucceededAction: ($) => $.model,
    FailedAction: ($, { reason }) => $.evolve({ failure: reason }),
    ExpiredFailure: ($) => $.evolve({ failure: null }),
    TickedScroll: ($) => $.evolve({ tick: (tick) => tick + 1 }),
  },
  subscriptions: ({ model, props, queries }) => [
    overflow(
      measured(
        lookOf(queries.face, queries.vars, props.tile, model.failure, 'idle'),
        props,
        queries.widths,
      ),
      props,
    ) > 0 &&
      Subscription.make('scroll', null, () =>
        Stream.tick(scrollEvery).pipe(Stream.map(() => KeyMessage.TickedScroll())),
      ),
    Gesture.awaitsHold(model.phase, props.tile ?? {}) &&
      Subscription.make('hold', model.presses, () =>
        Stream.fromEffect(Effect.as(Effect.sleep(holdOf(props.tile)), KeyMessage.ElapsedHold())),
      ),
    model.phase._tag === 'AwaitingSecond' &&
      Subscription.make('double', model.presses, () =>
        Stream.fromEffect(
          Effect.as(Effect.sleep(Gesture.doubleWithin), KeyMessage.ElapsedDoubleWindow()),
        ),
      ),
    model.failure !== null &&
      Subscription.make('failure', model.presses, () =>
        Stream.fromEffect(Effect.as(Effect.sleep('3 seconds'), KeyMessage.ExpiredFailure())),
      ),
  ],
});

/** What a key is doing, for its look. */
export const keyActivity = (failure: string | null, running: boolean, pressed: boolean): Activity =>
  failure !== null ? 'failed' : running ? 'running' : pressed ? 'pressed' : 'idle';

export const DeckKey = Html.component(DeckKeyLogic).make({
  view: (h, model) => {
    const { tile, index, width, height } = h.props;
    const pressed = Gesture.isDown(model.phase);
    const activity = keyActivity(model.failure, h.isRunning(RunKeyAction), pressed);
    const look = measured(
      lookOf(h.queries.face, h.queries.vars, tile, model.failure, activity),
      { width, height },
      h.queries.widths,
    );
    const merged: Look = { ...look, tick: model.tick };
    return h.div
      .attrs({
        'data-surface': `key:${index}`,
        ...pluginOf(shown(tile)?.operation),
        'aria-label': merged.face.title ?? `Key ${index + 1}`,
        ...(model.failure !== null ? { title: model.failure } : {}),
        // Held down, even an empty key: the Studio outlines it (see deck.css).
        ...(pressed ? { 'data-input': '' } : {}),
      })
      .on('pointerdown', KeyMessage.PressedKey())
      .on('pointerup', KeyMessage.ReleasedKey())
      .on('pointercancel', KeyMessage.CancelledPress())
      .children(
        tile === undefined ? emptyKey(h, width, height) : faceView(h, merged, { width, height }),
      );
  },
});

const emptyKey = <M>(h: Html.H<M>, width: number, height: number) =>
  h.div
    .class('deck-key-empty')
    .attr('style', vars({ w: width, h: height }))
    .children();
