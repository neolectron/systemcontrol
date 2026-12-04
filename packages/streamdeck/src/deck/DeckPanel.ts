import { Effect, Schema } from 'effect';
import { AsyncResult } from 'effect/reactivity';
import { Command, UiSchema } from 'effect/ui';
import { Html } from 'effect/ui/html';
import { panelView } from '../ui/PanelView.ts';
import { DeckBackend } from './DeckBackend.ts';
import { OpenPanel } from './DeckState.ts';
import { PanelView } from './Queries.ts';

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
  props: Schema.Struct({ panel: OpenPanel, width: Schema.Int, height: Schema.Int }),
  model: Schema.Null,
  message: PanelMessage,
  queries: {
    view: {
      query: PanelView,
      args: ({ props }) => ({ operation: props.panel.operation, input: props.panel.input }),
    },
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
    return h.div
      .attrs({
        'data-surface': `panel:${panel.from}:${panel.span}`,
        role: 'button',
        'aria-label': 'Panel: tap to close',
      })
      .style({
        gridRow: '2',
        gridColumn: `${panel.from + 2} / span ${panel.span}`,
        touchAction: 'none',
      })
      .on('pointerup', PanelMessage.TappedPanel())
      .children(
        AsyncResult.match(h.queries.view, {
          onInitial: () => panelView(h, { title: '…' }, size),
          onFailure: () => panelView(h, { title: 'Offline', icon: 'unplug' }, size),
          onSuccess: ({ value }) =>
            value._tag === 'Ready'
              ? panelView(h, value.value, size)
              : panelView(h, { title: 'Unavailable', icon: 'circle-alert' }, size, value.message),
        }),
      );
  },
});
