import { Effect, Option, Schema, Stream } from 'effect';
import { AsyncResult } from 'effect/reactivity';
import { Command, Component, Subscription, UiSchema } from 'effect/ui';
import { Html } from 'effect/ui/html';
import { pluginOf } from './Surface.ts';
import { panelView } from './PanelView.ts';
import { DeckBackend } from './DeckBackend.ts';
import { PanelView, TileFace } from './Queries.ts';
import { Binding, Show } from '../profile/Profile.ts';

export const PanelMessage = UiSchema.TaggedEnum({
  TappedPanel: {},
  Ran: {},
  ElapsedFlash: {},
});

/** What a tap on the panel runs. */
export class TapPanel extends Command.Service<TapPanel>()('deck/TapPanel', {
  args: { binding: Binding },
  success: PanelMessage,
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const backend = yield* DeckBackend;
      return ({ binding }) =>
        backend
          .invoke(binding.action, binding.input)
          .pipe(Effect.ignore, Effect.as(PanelMessage.Ran()));
    }),
  );
}

/** The deck's own panel closes on a tap. */
export const closePanel: Binding = { action: 'deck.hide-panel', input: {} };

/**
 * An operation's detailed view, live, across segments `from` to
 * `from + span - 1` of the touch screen: a panel the deck opened, or a region
 * a strip app laid out. The device draws it as one surface.
 */
export const DeckPanelLogic = Component.define({
  name: 'DeckPanel',
  props: Schema.Struct({
    from: Schema.Int,
    span: Schema.Int,
    show: Show,
    /** What a tap runs. */
    tap: Schema.optional(Binding),
    width: Schema.Int,
    height: Schema.Int,
    /** What a knob turning under the panel shows, such as the volume it changes. */
    turning: Schema.optional(Show),
  }),
  model: Schema.Struct({ lit: Schema.Boolean, flashes: Schema.Int }),
  message: PanelMessage,
  queries: {
    view: {
      query: PanelView,
      args: ({ props }) => ({ operation: props.show.operation, input: props.show.input }),
    },
    turning: { query: TileFace, args: ({ props }) => props.turning },
  },
}).logic({
  init: () => ({ lit: false, flashes: 0 }),
  update: {
    TappedPanel: ($) => {
      const lit = $.evolve({ lit: true, flashes: (n) => n + 1 });
      return $.props.tap === undefined ? lit : lit.run(TapPanel.make({ binding: $.props.tap }));
    },
    Ran: ($) => $.model,
    ElapsedFlash: ($) => $.evolve({ lit: false }),
  },
  subscriptions: ({ model }) => [
    model.lit &&
      Subscription.make('flash', model.flashes, () =>
        Stream.fromEffect(Effect.as(Effect.sleep('250 millis'), PanelMessage.ElapsedFlash())),
      ),
  ],
});

export const DeckPanel = Html.component(DeckPanelLogic).make({
  view: (h, model) => {
    const { from, span, show, width, height } = h.props;
    const size = { width, height };
    const live = Option.getOrUndefined(AsyncResult.value(h.queries.turning));
    const turning =
      h.props.turning !== undefined && live?._tag === 'Ready' ? live.value : undefined;
    return h.div
      .attrs({
        'data-surface': `screen:${from}:${span}`,
        ...pluginOf(show.operation),
        role: 'button',
        'aria-label': 'Panel: tap to close',
        ...(model.lit ? { 'data-input': '' } : {}),
      })
      .on('pointerup', PanelMessage.TappedPanel())
      .children(
        AsyncResult.match(h.queries.view, {
          onInitial: () => panelView(h, { title: '…' }, size),
          onFailure: () => panelView(h, { title: 'Offline', icon: 'unplug' }, size),
          onSuccess: ({ value }) =>
            value._tag === 'Ready'
              ? panelView(h, value.value, size, undefined, turning)
              : panelView(h, { title: 'Unavailable', icon: 'circle-alert' }, size, value.message),
        }),
      );
  },
});
