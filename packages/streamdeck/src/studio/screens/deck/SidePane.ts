import { Schema } from 'effect';
import { Html } from 'effect/ui/html';
import { Layout } from '../../../device/Device.ts';
import { ActivityScreen } from '../activity/ActivityScreen.ts';
import { Icon } from '../components/ui.ts';
import { Library } from '../library/Library.ts';
import { StudioRoute, type Pane } from '../routes.ts';
import { SettingsScreen } from '../settings/SettingsScreen.ts';
import { DeckDraft } from './DeckDraft.ts';
import { SurfaceEditor } from './SurfaceEditor.ts';

const DeckRoute = StudioRoute.subset(['Deck']);

const tabs: ReadonlyArray<{ readonly pane: Pane; readonly label: string; readonly icon: string }> =
  [
    { pane: 'library', label: 'Library', icon: 'blocks' },
    { pane: 'activity', label: 'Activity', icon: 'list-checks' },
    { pane: 'settings', label: 'Settings', icon: 'settings' },
  ];

/**
 * The side column: the library, the activity log and the settings, as tabs
 * whose choice is in the URL. With a key or dial selected it is that
 * surface's editor instead, then the library open on what it uses.
 */
export const SidePane = Html.component({
  name: 'SidePane',
  props: Schema.Struct({ route: DeckRoute, layout: Layout }),
  model: Schema.Null,
  message: Schema.Never,
  reads: { draft: DeckDraft },
}).make({
  init: () => null,
  update: ($) => $.model,
  view: (h) => {
    const { route, layout } = h.props;
    // A key or dial selected: its editor on top, and under it the library, open where its pieces come from.
    if (h.reads.draft.selection !== null)
      return h.aside
        .class('side-pane', 'is-editing')
        .attr('aria-label', 'Side panel')
        .children(
          h.div.class('pane-editor').children(SurfaceEditor(h, { props: { layout } })),
          h.div.class('pane-content').children(Library(h, { key: 'library', props: { route } })),
        );
    const current = route.search.pane;
    return h.aside
      .class('side-pane')
      .attr('aria-label', 'Side panel')
      .children(
        h.nav
          .class('pane-tabs')
          .attr('aria-label', 'Side panel')
          .children(
            tabs.map((tab) =>
              h.a
                .key(tab.pane)
                .class('pane-tab')
                .attrs({
                  href: StudioRoute.Deck.href({ search: { ...route.search, pane: tab.pane } }),
                  'aria-current': tab.pane === current ? 'page' : undefined,
                })
                .children(Icon(h, tab.icon, 14), tab.label),
            ),
          ),
        h.div
          .class('pane-content')
          .children(
            current === 'library'
              ? Library(h, { key: 'library', props: { route } })
              : current === 'activity'
                ? ActivityScreen(h, { key: 'activity', props: { route } })
                : SettingsScreen(h, { key: 'settings', props: { route } }),
          ),
      );
  },
});
