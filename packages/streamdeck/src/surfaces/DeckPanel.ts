import { Effect, Option, Schema } from 'effect';
import { AsyncResult } from 'effect/reactivity';
import { Command, UiSchema } from 'effect/ui';
import { Html } from 'effect/ui/html';
import { pluginOf } from './Surface.ts';
import { panelView } from './PanelView.ts';
import { DeckBackend } from './DeckBackend.ts';
import { OpenPanel } from '../profile/DeckState.ts';
import { PanelView, TileFace } from './Queries.ts';
import { Show } from '../profile/Profile.ts';

export const PanelMessage = UiSchema.TaggedEnum({
  TappedPanel: {},
  ClosedPanel: {},
});

/** A tap anywhere on a panel closes it. */
export class ClosePanel extends Command.Service<ClosePanel>()('deck/ClosePanel', {
  success: PanelMessage,
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const backend = yield* DeckBackend;
      return () =>
        backend
          .invoke('deck.hide-panel', {})
          .pipe(Effect.ignore, Effect.as(PanelMessage.ClosedPanel()));
    }),
  );
}

/**
 * A panel open on the touch screen, across the segments it covers: an
 * operation's detailed view, live. The device draws it as one surface.
 */
export const DeckPanel = Html.component({
  name: 'DeckPanel',
  props: Schema.Struct({
    panel: OpenPanel,
    width: Schema.Int,
    height: Schema.Int,
    /** What a knob turning under the panel shows, such as the volume it changes. */
    turning: Schema.optional(Show),
  }),
  model: Schema.Null,
  message: PanelMessage,
  queries: {
    view: {
      query: PanelView,
      args: ({ props }) => ({ operation: props.panel.operation, input: props.panel.input }),
    },
    turning: { query: TileFace, args: ({ props }) => props.turning },
  },
}).make({
  init: () => null,
  update: {
    TappedPanel: ($) => $.run(ClosePanel.make()),
    ClosedPanel: ($) => $.model,
  },
  view: (h) => {
    const { panel, width, height } = h.props;
    const size = { width, height };
    const live = Option.getOrUndefined(AsyncResult.value(h.queries.turning));
    const turning =
      h.props.turning !== undefined && live?._tag === 'Ready' ? live.value : undefined;
    return h.div
      .attrs({
        'data-surface': `panel:${panel.from}:${panel.span}`,
        ...pluginOf(panel.operation),
        role: 'button',
        'aria-label': 'Panel: tap to close',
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
