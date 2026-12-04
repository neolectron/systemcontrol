import { Html } from 'effect/ui/html';
import { ActivityScreen } from '../activity/ActivityScreen.ts';
import { Icon } from '../components/ui.ts';
import { Library } from '../library/Library.ts';
import { StudioRoute, type Pane } from '../routes.ts';
import { SettingsScreen } from '../settings/SettingsScreen.ts';

const DeckRoute = StudioRoute.subset(['Deck']);
type DeckRoute = typeof DeckRoute.Type;

const tabs: ReadonlyArray<{ readonly pane: Pane; readonly label: string; readonly icon: string }> =
  [
    { pane: 'library', label: 'Library', icon: 'blocks' },
    { pane: 'activity', label: 'Activity', icon: 'list-checks' },
    { pane: 'settings', label: 'Settings', icon: 'settings' },
  ];

/**
 * The side column, as in the official app: the library of tiles, actions and
 * sources, the activity log and the settings, as tabs. The tab is in the URL.
 * It takes the window's full height and scrolls on its own.
 */
export const SidePane = <M>(h: Html.H<M>, route: DeckRoute) => {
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
            ? Library(h, { key: 'library' })
            : current === 'activity'
              ? ActivityScreen(h, { key: 'activity', props: { route } })
              : SettingsScreen(h, { key: 'settings', props: { route } }),
        ),
    );
};
