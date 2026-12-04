import { Suggestions, type Suggestion } from '@systemcontrol/core/contract/Suggest.ts';
import { Option, Schema } from 'effect';
import { AsyncResult } from 'effect/reactivity';
import { Component, UiSchema } from 'effect/ui';
import { Html } from 'effect/ui/html';
import { Autocomplete } from 'effect/ui/kit';
import { SourceValue } from '../../rpc/Queries.ts';
import { Icon } from './ui.ts';

export const SuggestFieldMessage = UiSchema.TaggedEnum({
  /** Opened by typing (`typed`) filters at once; by a click or the chevron, it lists everything. */
  RequestedOpen: { typed: Schema.Boolean },
  RequestedClose: {},
  Updated: { text: Schema.String },
});

export const SuggestFieldEvents = UiSchema.TaggedEnum({
  /** The text, and the sibling fields its suggestion fills when it is one. */
  Changed: { text: Schema.String, fill: Schema.NullOr(Schema.Record(Schema.String, Schema.Json)) },
});

const decode = Schema.decodeUnknownOption(Suggestions);

/** The suggestions a source gives, once it has: an unavailable source suggests nothing. */
export const suggestionsOf = (
  live: AsyncResult.AsyncResult<{ readonly _tag: string; readonly value?: unknown }, unknown>,
): ReadonlyArray<Suggestion> => {
  const value = Option.getOrUndefined(AsyncResult.value(live));
  return value?._tag === 'Ready' ? Option.getOrElse(decode(value.value), () => []) : [];
};

/**
 * A text field with a plugin's suggestions: type to filter them, pick one,
 * or keep whatever you typed. Picking a suggestion also fills the fields it
 * names, such as a unit's scope.
 */
export const SuggestFieldNoDeps = Html.component({
  name: 'SuggestField',
  props: Schema.Struct({
    id: Schema.String,
    value: Schema.String,
    source: Schema.String,
    input: Schema.Json,
    describedBy: Schema.optional(Schema.String),
    invalid: Schema.Boolean,
  }),
  model: Schema.Struct({
    open: Schema.Boolean,
    /** Typed since it opened: the text filters the list. Until then it shows every suggestion. */
    filtering: Schema.Boolean,
  }),
  message: SuggestFieldMessage,
  events: SuggestFieldEvents,
  queries: {
    suggestions: {
      query: SourceValue,
      args: ({ props }) => ({ id: props.source, input: props.input }),
    },
  },
}).make({
  init: () => ({ open: false, filtering: false }),
  update: {
    RequestedOpen: ($, { typed }) => $.evolve({ open: true, filtering: typed }),
    RequestedClose: ($) => $.evolve({ open: false, filtering: false }),
    Updated: ($, { text }) => {
      const picked = suggestionsOf($.queries.suggestions).find((each) => each.value === text);
      return $.evolve({ filtering: true }).emit(
        SuggestFieldEvents.Changed({ text, fill: picked?.fill ?? null }),
      );
    },
  },
  view: (h, model) => {
    const { id, value, describedBy, invalid } = h.props;
    const suggestions = suggestionsOf(h.queries.suggestions);
    const byValue = new Map(suggestions.map((each) => [each.value, each]));
    const items = suggestions.map((each) => ({ value: each.value, label: each.value }));
    return Autocomplete(h, {
      props: {
        open: model.open,
        value,
        items,
        // Opened by a click or the chevron, it lists everything, even under a value already set.
        ...(model.filtering ? {} : { filteredItems: items }),
        openOnInputClick: true,
      },
      onEmit: {
        RequestedOpen: ({ reason }) =>
          SuggestFieldMessage.RequestedOpen({ typed: reason === 'input-change' }),
        RequestedClose: () => SuggestFieldMessage.RequestedClose(),
        Updated: ({ value: text }) => SuggestFieldMessage.Updated({ text }),
        Highlighted: () => undefined,
        Settled: () => undefined,
      },
      view: (autocomplete) =>
        h.div.class('suggest').children(
          autocomplete.inputGroup(h.div.class('suggest-group')).children(
            autocomplete.input(
              h.input.class('input').attrs({
                id,
                type: 'text',
                'aria-describedby': describedBy,
                'aria-invalid': invalid ? 'true' : undefined,
              }),
            ),
            autocomplete
              .trigger(
                h.button
                  .class('suggest-trigger')
                  .attrs({ type: 'button', 'aria-label': 'Show suggestions' }),
              )
              .children(Icon(h, 'chevron-down', 14)),
          ),
          autocomplete.positioner(h.div.class('popover-positioner')).children(
            autocomplete.popup(h.div.class('popover', 'suggest-popup')).children(
              autocomplete
                .empty(h.div.class('picker-empty', 'muted'))
                .children('No match: kept as typed.'),
              autocomplete.list(h.div.class('suggest-list')).children(
                autocomplete.items.map(({ value: each }) => {
                  const suggestion = byValue.get(each);
                  return autocomplete
                    .item({ element: h.div.class('suggest-item'), value: each })
                    .children(
                      h.span.class('suggest-label').children(suggestion?.label ?? each),
                      suggestion?.detail !== undefined &&
                        h.span.class('suggest-detail').children(suggestion.detail),
                    );
                }),
              ),
            ),
          ),
        ),
    });
  },
});

export const SuggestField = SuggestFieldNoDeps.pipe(Component.provide(SourceValue.layer));
