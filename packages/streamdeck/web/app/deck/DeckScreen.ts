import { Schema } from 'effect';
import { AsyncResult } from 'effect/reactivity';
import { Component, Head } from 'effect/ui';
import { Html } from 'effect/ui/html';
import { DeckView } from '../../../src/deck/DeckView.ts';
import { DeckSnapshot } from '../../../src/deck/Queries.ts';
import { naturalWidth } from '../../../src/studio/Grid.ts';
import { Icon, Notice } from '../components/ui.ts';
import { StudioRoute, type DeckMode } from '../routes.ts';
import { EditorGrid } from './EditorGrid.ts';
import { Inspector } from './Inspector.ts';
import { PagesSidebar } from './PagesSidebar.ts';

const DeckRoute = StudioRoute.subset(['Deck']);

const modes: ReadonlyArray<{
  readonly mode: DeckMode;
  readonly label: string;
  readonly icon: string;
}> = [
  { mode: 'use', label: 'Use', icon: 'mouse-pointer-click' },
  { mode: 'edit', label: 'Edit', icon: 'pencil' },
];

/**
 * The deck, used or edited. Use mirrors the device live: the same deck view
 * the hardware runs, so a click is a press. Edit works on the draft profile.
 */
export const DeckScreenNoDeps = Html.component({
  name: 'DeckScreen',
  props: Schema.Struct({ route: DeckRoute }),
  model: Schema.Null,
  message: Schema.Never,
  queries: { snapshot: { query: DeckSnapshot, args: () => ({}) } },
}).make({
  init: () => null,
  update: ($) => $.model,
  head: ({ props }) => [Head.title(props.route.search.mode === 'edit' ? 'Edit the deck' : 'Deck')],
  view: (h) => {
    const { mode } = h.props.route.search;
    return h.section.class('screen', 'deck-screen', `deck-${mode}`).children(
      h.header.class('screen-header').children(
        h.h1.class('screen-title').children('Deck'),
        h.nav
          .class('segmented')
          .attr('aria-label', 'Mode')
          .children(
            modes.map((entry) =>
              h.a
                .key(entry.mode)
                .class('segment')
                .attrs({
                  href: StudioRoute.Deck.href({ search: { mode: entry.mode } }),
                  'aria-current': entry.mode === mode ? 'page' : undefined,
                })
                .children(Icon(h, entry.icon, 14), entry.label),
            ),
          ),
        h.p
          .class('screen-hint')
          .children(
            mode === 'use'
              ? 'Keys: click, hold, double-click. Knobs: scroll or drag to turn, click to press, scroll while pressed to push-turn (arrow keys and Space work too). Screen: tap, double tap, long press or right-click, swipe.'
              : 'Changes stay in a draft until you save. The deck keeps running the saved profile.',
          ),
      ),
      AsyncResult.match(h.queries.snapshot, {
        onInitial: () => h.p.class('muted').children('Connecting to the deck engine…'),
        onFailure: () =>
          Notice(h, 'danger', 'The deck engine is unreachable. Is systemcontrol running?'),
        onSuccess: ({ value: { layout } }) =>
          mode === 'use'
            ? h.div
                .class('deck-live')
                .style({ '--deck-natural': String(naturalWidth(layout)) })
                .children(DeckView(h, {}))
            : h.div
                .class('editor')
                .children(
                  PagesSidebar(h, {}),
                  h.div.class('editor-canvas').children(EditorGrid(h, { props: { layout } })),
                  Inspector(h, { props: { layout } }),
                ),
      }),
    );
  },
});

export const DeckScreen = DeckScreenNoDeps.pipe(Component.provide(DeckSnapshot.layer));
