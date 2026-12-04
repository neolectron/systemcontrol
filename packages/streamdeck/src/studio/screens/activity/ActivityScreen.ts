import { pretty } from '@systemcontrol/core/contract/Json.ts';
import type { Activity } from '@systemcontrol/core/registry/Registry.ts';
import { DateTime, Layer, Option, Schema } from 'effect';
import { AsyncResult } from 'effect/reactivity';
import { Command, Component, Head, Router, UiSchema } from 'effect/ui';
import { Html } from 'effect/ui/html';
import { titleOf } from '../../editor/Catalogue.ts';
import { StudioActivity, StudioCatalogue } from '../../rpc/Queries.ts';
import { Badge, EmptyState, Icon, Notice } from '../components/ui.ts';
import { Outcome, StudioRoute } from '../routes.ts';

const ActivityRoute = StudioRoute.subset(['Activity']);

export const ActivityScreenMessage = UiSchema.TaggedEnum({
  PickedOutcome: { outcome: Schema.NullOr(Outcome) },
  ToggledEntry: { id: Schema.Int },
});

const time = (at: number) => DateTime.formatLocal(DateTime.makeUnsafe(at), { timeStyle: 'medium' });
const duration = (ms: number) =>
  ms < 1000 ? `${Math.round(ms)} ms` : `${(ms / 1000).toFixed(1)} s`;

const filters: ReadonlyArray<{
  readonly outcome: typeof Outcome.Type | null;
  readonly label: string;
}> = [
  { outcome: null, label: 'All' },
  { outcome: 'success', label: 'Succeeded' },
  { outcome: 'failure', label: 'Failed' },
];

/** Every action run lately, from any surface: deck, Studio, CLI, MCP or HTTP. */
export const ActivityScreenNoDeps = Html.component({
  name: 'ActivityScreen',
  props: Schema.Struct({ route: ActivityRoute }),
  model: Schema.Struct({ open: Schema.Array(Schema.Int) }),
  message: ActivityScreenMessage,
  queries: {
    activity: { query: StudioActivity, args: () => ({}) },
    catalogue: { query: StudioCatalogue, args: () => ({}) },
  },
}).make({
  init: () => ({ open: [] }),
  update: {
    PickedOutcome: ($, { outcome }) =>
      $.run(
        Router.patchSearch(StudioRoute, $.props.route, { outcome: outcome ?? undefined }).pipe(
          Command.asNoop,
        ),
      ),
    ToggledEntry: ($, { id }) =>
      $.evolve({
        open: (open) => (open.includes(id) ? open.filter((other) => other !== id) : [...open, id]),
      }),
  },
  head: () => [Head.title('Activity')],
  view: (h, model) => {
    const { outcome } = h.props.route.search;
    const catalogue = Option.getOrElse(AsyncResult.value(h.queries.catalogue), () => []);
    const row = (entry: Activity) => {
      const open = model.open.includes(entry.id);
      const detailsId = h.id(`details-${entry.id}`);
      return [
        h.tr
          .key(`${entry.id}`)
          .class('activity-row', entry.outcome === 'failure' && 'is-failure')
          .children(
            h.td.class('activity-time').children(time(entry.at)),
            h.td.children(
              h.button
                .attrs({ type: 'button', 'aria-expanded': `${open}`, 'aria-controls': detailsId })
                .class('activity-toggle')
                .on('click', ActivityScreenMessage.ToggledEntry({ id: entry.id }))
                .children(
                  Icon(h, open ? 'chevron-down' : 'chevron-right', 14),
                  h.span.children(titleOf(catalogue, entry.action)),
                  h.code.class('op-id').children(entry.action),
                ),
            ),
            h.td.children(
              entry.outcome === 'success'
                ? Badge(h, 'positive', 'Succeeded')
                : Badge(h, 'danger', 'Failed'),
            ),
            h.td.class('activity-duration').children(duration(entry.durationMs)),
            h.td.class('activity-message').children(entry.message ?? ''),
          ),
        open &&
          h.tr
            .key(`${entry.id}:details`)
            .class('activity-details')
            .attr('id', detailsId)
            .children(
              h.td
                .attr('colspan', '5')
                .children(
                  h.span.class('field-label').children('Input'),
                  h.pre.class('mono', 'raw').children(pretty(entry.input)),
                ),
            ),
      ];
    };
    return h.section.class('screen', 'activity-screen').children(
      h.header.class('screen-header').children(
        h.h1.class('screen-title').children('Activity'),
        h.div
          .class('segmented')
          .attrs({ role: 'radiogroup', 'aria-label': 'Outcome' })
          .children(
            filters.map((filter) =>
              h.button
                .key(filter.label)
                .class('segment')
                .attrs({
                  type: 'button',
                  role: 'radio',
                  'aria-checked': `${(outcome ?? null) === filter.outcome}`,
                })
                .on('click', ActivityScreenMessage.PickedOutcome({ outcome: filter.outcome }))
                .children(filter.label),
            ),
          ),
      ),
      AsyncResult.match(h.queries.activity, {
        onInitial: () => h.p.class('muted').children('Loading activity…'),
        onFailure: () => Notice(h, 'danger', 'The deck engine is unreachable.'),
        onSuccess: ({ value }) => {
          const shown = value.filter((entry) => outcome === undefined || entry.outcome === outcome);
          return shown.length === 0
            ? EmptyState(h, {
                icon: 'list-checks',
                title: outcome === undefined ? 'Nothing has run yet' : 'No runs match this filter',
                text: 'Press a key, turn a dial or run an action from the library; each run shows up here.',
              })
            : h.table
                .class('activity-table')
                .children(
                  h.thead.children(
                    h.tr.children(
                      h.th.attr('scope', 'col').children('Time'),
                      h.th.attr('scope', 'col').children('Action'),
                      h.th.attr('scope', 'col').children('Outcome'),
                      h.th.attr('scope', 'col').children('Duration'),
                      h.th.attr('scope', 'col').children('Message'),
                    ),
                  ),
                  h.tbody.children(shown.flatMap(row)),
                );
        },
      }),
    );
  },
});

export const ActivityScreen = ActivityScreenNoDeps.pipe(
  Component.provide(Layer.mergeAll(StudioActivity.layer, StudioCatalogue.layer)),
);
