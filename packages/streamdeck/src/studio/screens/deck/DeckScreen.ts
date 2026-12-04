import { Schema } from 'effect';
import { AsyncResult } from 'effect/reactivity';
import { Component, Head, Mount, UiSchema } from 'effect/ui';
import { Html } from 'effect/ui/html';
import { StudioSnapshot } from '../../rpc/Queries.ts';
import { geometry } from '../../../surfaces/Geometry.ts';
import { fit, MeasureRoom, Room } from '../components/Fit.ts';
import { Icon, Notice } from '../components/ui.ts';
import { StudioRoute, type DeckMode } from '../routes.ts';
import { page } from '../../../profile/Profile.ts';
import { DeckMirror } from './DeckMirror.ts';
import { EditorGrid } from './EditorGrid.ts';
import { Inspector } from './Inspector.ts';
import { Library } from '../library/Library.ts';
import { PageBar } from './PageBar.ts';
import { PageDots } from './PageDots.ts';

const DeckRoute = StudioRoute.subset(['Deck']);

/** The share of the window's height the deck takes. */
export const deckShare = 0.62;

const DeckScreenMessage = UiSchema.TaggedEnum({ MeasuredRoom: { room: Room } });

const modes: ReadonlyArray<{
  readonly mode: DeckMode;
  readonly label: string;
  readonly icon: string;
}> = [
  { mode: 'use', label: 'Use', icon: 'mouse-pointer-click' },
  { mode: 'edit', label: 'Edit', icon: 'pencil' },
];

/**
 * The deck, laid out like the official app: the deck with its pages under
 * it, the inspector below, the library on the right. Use mirrors the device
 * live (a click is a press, a right-click edits); Edit works on the draft
 * (a click selects, library items drop onto keys and dials).
 */
export const DeckScreenNoDeps = Html.component({
  name: 'DeckScreen',
  props: Schema.Struct({ route: DeckRoute }),
  /** The width the deck may take, measured, so it shrinks to fit its column. */
  model: Schema.Struct({ room: Schema.NullOr(Room) }),
  message: DeckScreenMessage,
  queries: { snapshot: { query: StudioSnapshot, args: () => ({}) } },
}).make({
  init: () => ({ room: null }),
  update: { MeasuredRoom: ($, { room }) => $.evolve({ room }) },
  head: ({ props }) => [Head.title(props.route.search.mode === 'edit' ? 'Edit the deck' : 'Deck')],
  view: (h, model) => {
    const { mode } = h.props.route.search;
    const measure = MeasureRoom({}).pipe(
      Mount.map((room) => DeckScreenMessage.MeasuredRoom({ room })),
    );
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
              ? 'Click, hold or double-click like on the deck; drag or scroll knobs. Right-click anything to edit it.'
              : 'Click a key or dial to edit it, or drag an action onto it. Changes stay in a draft until you save.',
          ),
      ),
      AsyncResult.match(h.queries.snapshot, {
        onInitial: () => h.p.class('muted').children('Connecting to the deck engine…'),
        onFailure: () =>
          Notice(h, 'danger', 'The deck engine is unreachable. Is systemcontrol running?'),
        onSuccess: ({ value: { layout, profile, navigation } }) => {
          const onDeck = page(profile, navigation).id;
          // Room under the deck for its pages and the top of the inspector, as in the official app.
          const zoom = fit(model.room, geometry(layout), deckShare);
          return h.div.class('workspace').children(
            h.div.class('workspace-main').children(
              h.div
                .key('canvas')
                .class('editor-canvas')
                .onMount(measure)
                .children(
                  h.div
                    .class(mode === 'use' ? 'live-deck' : 'editing-deck')
                    .style({ zoom: String(zoom) })
                    .children(
                      mode === 'use'
                        ? DeckMirror(h, { props: { layout, page: onDeck, zoom } })
                        : EditorGrid(h, { props: { layout } }),
                    ),
                ),
              PageDots(h, { props: { mode, saved: profile, onDeck } }),
              h.div
                .class('workspace-details')
                .children(PageBar(h, {}), Inspector(h, { props: { layout } })),
            ),
            Library(h, {}),
          );
        },
      }),
    );
  },
});

export const DeckScreen = DeckScreenNoDeps.pipe(Component.provide(StudioSnapshot.layer));
