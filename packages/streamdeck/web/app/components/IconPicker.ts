import { Schema } from 'effect';
import { UiSchema } from 'effect/ui';
import { Html } from 'effect/ui/html';
import { Combobox } from 'effect/ui/kit';
import { searchIcons } from '../../../src/studio/Icons.ts';
import { Icon } from './ui.ts';

/** Icons per row of the grid, and how many a search shows at most. */
const columns = 8;
const shown = 64;

export const IconPickerMessage = UiSchema.TaggedEnum({
  RequestedOpenPicker: {},
  RequestedClosePicker: {},
  UpdatedSearch: { text: Schema.String },
  PickedIcon: { icon: Schema.NullOr(Schema.String) },
});

export const IconPickerEvents = UiSchema.TaggedEnum({
  Picked: { icon: Schema.NullOr(Schema.String) },
});

/** A button showing the current icon that opens a searchable grid of the shared icon set. */
export const IconPicker = Html.component({
  name: 'IconPicker',
  props: Schema.Struct({ value: Schema.NullOr(Schema.String), label: Schema.String }),
  model: Schema.Struct({ open: Schema.Boolean, text: Schema.String }),
  message: IconPickerMessage,
  events: IconPickerEvents,
}).make({
  init: () => ({ open: false, text: '' }),
  update: {
    RequestedOpenPicker: ($) => $.evolve({ open: true }),
    RequestedClosePicker: ($) => $.evolve({ open: false, text: '' }),
    UpdatedSearch: ($, { text }) => $.evolve({ text }),
    PickedIcon: ($, { icon }) =>
      $.evolve({ open: false, text: '' }).emit(IconPickerEvents.Picked({ icon })),
  },
  view: (h, model) => {
    const { value, label } = h.props;
    const names = searchIcons(model.text, shown);
    const listed = value !== null && !names.includes(value) ? [value, ...names] : names;
    const items = listed.map((name, index) => ({
      value: name,
      label: name,
      row: Math.floor(index / columns),
    }));
    return Combobox(h, {
      props: {
        open: model.open,
        value,
        inputValue: model.text,
        items,
        filter: 'none',
        inputInPopup: true,
        grid: true,
        placeholder: 'Default icon',
      },
      onEmit: {
        RequestedOpen: () => IconPickerMessage.RequestedOpenPicker(),
        RequestedClose: () => IconPickerMessage.RequestedClosePicker(),
        Picked: ({ value: picked }) =>
          IconPickerMessage.PickedIcon({ icon: typeof picked === 'string' ? picked : null }),
        RequestedInputValue: ({ inputValue }) =>
          IconPickerMessage.UpdatedSearch({ text: inputValue }),
        Highlighted: () => undefined,
        Settled: () => undefined,
      },
      view: (combobox) =>
        h.div.class('picker').children(
          combobox.label(h.div.class('sr-only')).children(label),
          combobox
            .trigger(h.button.class('picker-trigger'))
            .children(
              h.span
                .class('picker-value', value === null && 'muted')
                .children(value !== null && Icon(h, value), combobox.value(h.span)),
              combobox
                .icon(h.span.class('picker-chevron'))
                .children(Icon(h, 'chevrons-up-down', 14)),
            ),
          combobox.positioner(h.div.class('popover-positioner')).children(
            combobox.popup(h.div.class('popover', 'icon-popup')).children(
              h.div
                .class('picker-search')
                .children(
                  Icon(h, 'search', 14),
                  combobox.input(
                    h.input
                      .class('input')
                      .attrs({ placeholder: 'Search icons', 'aria-label': 'Search icons' }),
                  ),
                ),
              combobox
                .empty(h.div.class('picker-empty', 'muted'))
                .children('No icon by that name.'),
              combobox.list(h.div.class('icon-grid')).children(
                combobox.groups.flatMap((group) =>
                  group.rows.map((row, index) =>
                    combobox.row(h.div.class('icon-row').key(String(index))).children(
                      row.map((entry) =>
                        combobox
                          .item({
                            element: h.div.class('icon-cell').attrs({ title: entry.value }),
                            value: entry.value,
                          })
                          .children(
                            Icon(h, entry.value, 20),
                            h.span.class('sr-only').children(entry.label),
                          ),
                      ),
                    ),
                  ),
                ),
              ),
              value !== null &&
                h.button
                  .attr('type', 'button')
                  .class('button', 'button-ghost', 'picker-reset')
                  .on('click', IconPickerMessage.PickedIcon({ icon: null }))
                  .children('Use the default icon'),
            ),
          ),
        ),
    });
  },
});
