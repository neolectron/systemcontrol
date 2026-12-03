import { Schema } from 'effect';
import { AsyncResult } from 'effect/reactivity';
import { Command, Component, Head, Router, UiSchema } from 'effect/ui';
import { Html } from 'effect/ui/html';
import { searchPlugins, type PluginMatch } from '../../../src/studio/Catalogue.ts';
import { StudioCatalogue } from '../../../src/studio/Queries.ts';
import { EmptyState, Icon, Notice } from '../components/ui.ts';
import { StudioRoute } from '../routes.ts';
import { ActionCard } from './ActionCard.ts';
import { SourceCard } from './SourceCard.ts';

const PluginsRoute = StudioRoute.subset(['Plugins']);

export const PluginsScreenMessage = UiSchema.TaggedEnum({
  UpdatedSearch: { text: Schema.String },
  ToggledPlugin: { id: Schema.String },
});

/**
 * Every plugin, its actions (run them, add them to the deck) and its live
 * sources. The search lives in the URL; while it is set, every plugin with
 * a match is open.
 */
export const PluginsScreenNoDeps = Html.component({
  name: 'PluginsScreen',
  props: Schema.Struct({ route: PluginsRoute }),
  model: Schema.Struct({ open: Schema.Array(Schema.String) }),
  message: PluginsScreenMessage,
  queries: { catalogue: { query: StudioCatalogue, args: () => ({}) } },
}).make({
  init: () => ({ open: [] }),
  update: {
    UpdatedSearch: ($, { text }) =>
      $.run(
        Router.patchSearch(StudioRoute, $.props.route, { q: text === '' ? undefined : text }).pipe(
          Command.asNoop,
        ),
      ),
    ToggledPlugin: ($, { id }) =>
      $.evolve({
        open: (open) => (open.includes(id) ? open.filter((other) => other !== id) : [...open, id]),
      }),
  },
  head: () => [Head.title('Plugins')],
  view: (h, model) => {
    const query = h.props.route.search.q ?? '';
    const searching = query.trim() !== '';
    const searchId = h.id('search');
    const plugin = ({ plugin: info, actions, sources }: PluginMatch) => {
      const open = searching || model.open.includes(info.id);
      const bodyId = h.id(`body-${info.id}`);
      const total = info.operations.filter((operation) => operation.kind === 'action').length;
      const watched = info.operations.length - total;
      return h.section
        .key(info.id)
        .class('plugin', open && 'is-open')
        .children(
          h.h2.class('plugin-heading').children(
            h.button
              .attrs({ type: 'button', 'aria-expanded': `${open}`, 'aria-controls': bodyId })
              .class('plugin-toggle')
              .on('click', PluginsScreenMessage.ToggledPlugin({ id: info.id }))
              .children(
                h.span.class('plugin-icon').children(Icon(h, info.icon ?? 'blocks', 20)),
                h.span
                  .class('plugin-text')
                  .children(
                    h.span.class('plugin-title').children(info.title),
                    h.span.class('plugin-description').children(info.description),
                  ),
                h.span
                  .class('plugin-counts')
                  .children(
                    `${total} action${total === 1 ? '' : 's'} · ${watched} source${watched === 1 ? '' : 's'}`,
                  ),
                h.span
                  .class('plugin-chevron')
                  .children(Icon(h, open ? 'chevron-up' : 'chevron-down', 16)),
              ),
          ),
          open &&
            h.div
              .class('plugin-body')
              .attr('id', bodyId)
              .children(
                actions.length > 0 &&
                  h.div
                    .class('op-group')
                    .children(
                      h.h3.class('op-group-title').children('Actions'),
                      h.div
                        .class('op-grid')
                        .children(
                          actions.map((operation) =>
                            ActionCard(h, { key: operation.id, props: { operation } }),
                          ),
                        ),
                    ),
                sources.length > 0 &&
                  h.div
                    .class('op-group')
                    .children(
                      h.h3.class('op-group-title').children('Sources'),
                      h.div
                        .class('op-grid')
                        .children(
                          sources.map((operation) =>
                            SourceCard(h, { key: operation.id, props: { operation } }),
                          ),
                        ),
                    ),
              ),
        );
    };
    return h.section.class('screen', 'plugins-screen').children(
      h.header.class('screen-header').children(
        h.h1.class('screen-title').children('Plugins'),
        h.div.class('search').children(
          h.label
            .class('sr-only')
            .attr('for', searchId)
            .children('Search plugins, actions and sources'),
          Icon(h, 'search', 16),
          h.input
            .class('input')
            .attrs({
              id: searchId,
              type: 'search',
              placeholder: 'Search plugins, actions and sources',
            })
            .value(query)
            .on('input', ({ value }) => PluginsScreenMessage.UpdatedSearch({ text: value })),
        ),
      ),
      AsyncResult.match(h.queries.catalogue, {
        onInitial: () => h.p.class('muted').children('Loading plugins…'),
        onFailure: () => Notice(h, 'danger', 'The deck engine is unreachable.'),
        onSuccess: ({ value }) => {
          const found = searchPlugins(value, query);
          return found.length === 0
            ? EmptyState(h, {
                icon: 'search-x',
                title: searching ? `Nothing matches “${query}”` : 'No plugins yet',
                text: searching
                  ? 'Try another word, or clear the search.'
                  : 'Plugins appear here once the engine loads them.',
              })
            : h.div.class('plugin-list').children(found.map(plugin));
        },
      }),
    );
  },
});

export const PluginsScreen = PluginsScreenNoDeps.pipe(Component.provide(StudioCatalogue.layer));
