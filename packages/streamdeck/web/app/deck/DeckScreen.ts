import { Schema } from 'effect';
import { AsyncResult } from 'effect/reactivity';
import { Component, Head, Mount, UiSchema } from 'effect/ui';
import { Html } from 'effect/ui/html';
import { StudioSnapshot } from '../../../src/studio/Queries.ts';
import { geometry } from '../../../src/deck/Geometry.ts';
import { fit, MeasureRoom, Room } from '../components/Fit.ts';
import { Icon, Notice } from '../components/ui.ts';
import { StudioRoute, type DeckMode } from '../routes.ts';
import { page } from '../../../src/deck/Profile.ts';
import { DeckMirror } from './DeckMirror.ts';
import { EditorGrid } from './EditorGrid.ts';
import { Inspector } from './Inspector.ts';
import { PagesSidebar } from './PagesSidebar.ts';

const DeckRoute = StudioRoute.subset(['Deck']);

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
 * The deck, used or edited. Use mirrors the device live: the same deck view
 * the hardware runs, so a click is a press. Edit works on the draft profile.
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
              ? 'Click, hold or double-click keys. Scroll or drag knobs, hold to push-turn. Tap, hold or swipe the screen.'
              : 'Click a key or dial to edit it. Changes stay in a draft until you save.',
          ),
      ),
      AsyncResult.match(h.queries.snapshot, {
        onInitial: () => h.p.class('muted').children('Connecting to the deck engine…'),
        onFailure: () =>
          Notice(h, 'danger', 'The deck engine is unreachable. Is systemcontrol running?'),
        // One page for both modes: only the deck in the middle changes, live
        // or editable, at the same place and size.
        onSuccess: ({ value: { layout, profile, navigation } }) =>
          h.div.class('editor').children(
            PagesSidebar(h, {}),
            h.div
              .key('canvas')
              .class('editor-canvas')
              .onMount(measure)
              .children(
                h.div
                  .class(mode === 'use' ? 'live-deck' : 'editing-deck')
                  .style({ zoom: String(fit(model.room, geometry(layout))) })
                  .children(
                    mode === 'use'
                      ? DeckMirror(h, {
                          props: {
                            layout,
                            page: page(profile, navigation).id,
                            zoom: fit(model.room, geometry(layout)),
                          },
                        })
                      : EditorGrid(h, { props: { layout } }),
                  ),
              ),
            Inspector(h, { props: { layout } }),
          ),
      }),
    );
  },
});

export const DeckScreen = DeckScreenNoDeps.pipe(Component.provide(StudioSnapshot.layer));
