import { Option, Schema } from 'effect';
import { AsyncResult } from 'effect/reactivity';
import { Component, UiSchema } from 'effect/ui';
import { Html } from 'effect/ui/html';
import { Combobox } from 'effect/ui/kit';
import {
  findOperation,
  findPlugin,
  pickable,
  searchOperations,
} from '../../../src/studio/Catalogue.ts';
import { StudioCatalogue } from '../../../src/studio/Queries.ts';
import { Badge, Icon, operationIcon } from './ui.ts';

export const ActionPickerMessage = UiSchema.TaggedEnum({
  RequestedOpenPicker: {},
  RequestedClosePicker: {},
  UpdatedSearch: { text: Schema.String },
  PickedOperation: { operation: Schema.NullOr(Schema.String) },
});

export const ActionPickerEvents = UiSchema.TaggedEnum({
  Picked: { operation: Schema.String },
});

/**
 * Picks an action (or, for "Shows", any operation with a face) from the
 * catalogue: a button that shows the current choice and opens a searchable
 * list grouped by plugin. Actions that ask first carry a badge.
 */
const item = (operation: {
  readonly id: string;
  readonly title: string;
  readonly plugin: string;
}) => ({
  value: operation.id,
  label: operation.title,
  group: operation.plugin,
});

export const ActionPickerNoDeps = Html.component({
  name: 'ActionPicker',
  props: Schema.Struct({
    value: Schema.NullOr(Schema.String),
    kind: Schema.Literals(['action', 'face']),
    /** Names the button, such as "Tap action". */
    label: Schema.String,
  }),
  model: Schema.Struct({ open: Schema.Boolean, text: Schema.String }),
  message: ActionPickerMessage,
  events: ActionPickerEvents,
  queries: { catalogue: { query: StudioCatalogue, args: () => ({}) } },
}).make({
  init: () => ({ open: false, text: '' }),
  update: {
    RequestedOpenPicker: ($) => $.evolve({ open: true }),
    RequestedClosePicker: ($) => $.evolve({ open: false, text: '' }),
    UpdatedSearch: ($, { text }) => $.evolve({ text }),
    PickedOperation: ($, { operation }) =>
      operation === null || operation === $.props.value
        ? $.evolve({ open: false, text: '' })
        : $.evolve({ open: false, text: '' }).emit(ActionPickerEvents.Picked({ operation })),
  },
  view: (h, model) => {
    const catalogue = Option.getOrElse(AsyncResult.value(h.queries.catalogue), () => []);
    const { value, kind, label } = h.props;
    const current = value === null ? undefined : findOperation(catalogue, value);
    const items = pickable(catalogue, kind).map(item);
    const shown = searchOperations(catalogue, kind, model.text).map(item);
    return Combobox(h, {
      props: {
        open: model.open,
        value,
        inputValue: model.text,
        items,
        filteredItems: shown,
        inputInPopup: true,
        autoHighlight: true,
        placeholder: kind === 'action' ? 'Choose an action' : 'Choose what it shows',
      },
      onEmit: {
        RequestedOpen: () => ActionPickerMessage.RequestedOpenPicker(),
        RequestedClose: () => ActionPickerMessage.RequestedClosePicker(),
        Picked: ({ value: picked }) =>
          ActionPickerMessage.PickedOperation({
            operation: typeof picked === 'string' ? picked : null,
          }),
        RequestedInputValue: ({ inputValue }) =>
          ActionPickerMessage.UpdatedSearch({ text: inputValue }),
        Highlighted: () => undefined,
        Settled: () => undefined,
      },
      view: (combobox) =>
        h.div.class('picker').children(
          combobox.label(h.div.class('sr-only')).children(label),
          combobox
            .trigger(h.button.class('picker-trigger'))
            .children(
              current === undefined
                ? combobox.value(h.span.class('picker-value', 'muted'))
                : h.span
                    .class('picker-value')
                    .children(
                      Icon(h, operationIcon(current)),
                      combobox.value(h.span),
                      current.danger === 'confirm' && Badge(h, 'warning', 'Asks first'),
                    ),
              value !== null && current === undefined && Badge(h, 'danger', 'Not installed'),
              combobox
                .icon(h.span.class('picker-chevron'))
                .children(Icon(h, 'chevrons-up-down', 14)),
            ),
          combobox.positioner(h.div.class('popover-positioner')).children(
            combobox.popup(h.div.class('popover', 'picker-popup')).children(
              h.div
                .class('picker-search')
                .children(
                  Icon(h, 'search', 14),
                  combobox.input(
                    h.input
                      .class('input')
                      .attrs({ placeholder: 'Search actions', 'aria-label': 'Search' }),
                  ),
                ),
              combobox.empty(h.div.class('picker-empty', 'muted')).children('Nothing matches.'),
              combobox.list(h.div.class('picker-list')).children(
                combobox.groups.map((group) =>
                  combobox
                    .group({
                      element: h.div.class('picker-group').key(group.key ?? ''),
                      group: group.key ?? '',
                    })
                    .children(
                      combobox
                        .groupLabel({
                          element: h.div.class('picker-group-label'),
                          group: group.key ?? '',
                        })
                        .children(findPlugin(catalogue, group.key ?? '')?.title ?? group.key ?? ''),
                      group.items.map((entry) => {
                        const operation = findOperation(catalogue, entry.value);
                        return combobox
                          .item({ element: h.div.class('picker-item'), value: entry.value })
                          .children(
                            Icon(h, operation === undefined ? 'zap' : operationIcon(operation)),
                            h.span
                              .class('picker-item-text')
                              .children(
                                h.span.class('picker-item-title').children(entry.label),
                                operation?.description !== undefined &&
                                  h.span
                                    .class('picker-item-description')
                                    .children(operation.description),
                              ),
                            operation?.kind === 'source' && Badge(h, 'neutral', 'Source'),
                            operation?.danger === 'confirm' && Badge(h, 'warning', 'Asks first'),
                          );
                      }),
                    ),
                ),
              ),
            ),
          ),
        ),
    });
  },
});

export const ActionPicker = ActionPickerNoDeps.pipe(Component.provide(StudioCatalogue.layer));
