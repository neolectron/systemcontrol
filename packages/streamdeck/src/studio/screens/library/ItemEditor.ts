import { Operation } from '@systemcontrol/core/registry/Registry.ts';
import { Schema } from 'effect';
import { UiSchema } from 'effect/ui';
import { Html } from 'effect/ui/html';
import { Dial, Tile } from '../../../profile/Profile.ts';
import { formFields, initial } from '../../editor/Forms.ts';
import {
  bindingAt,
  dialGestures,
  keyGestures,
  omitted,
  shows,
  Slot,
} from '../../editor/Gestures.ts';
import { InputForm } from '../components/InputForm.ts';
import { DeckDraft, DeckDraftMessage, SurfaceEdit } from '../deck/DeckDraft.ts';

const Choice = Schema.Struct({ value: Schema.String, label: Schema.String });

export const ItemEditorMessage = UiSchema.TaggedEnum({
  ToggledSlot: { slot: Slot },
  ChangedInput: { slot: Slot, value: Schema.Json },
});

/**
 * A library item on the selected key or dial: chips for the gestures it can
 * sit in (a source only shows), lit where it is, and its settings for each.
 * A chip puts it there, or takes it off.
 */
export const ItemEditor = Html.component({
  name: 'ItemEditor',
  props: Schema.Struct({
    operation: Operation,
    kind: Schema.Literals(['Key', 'Dial']),
    surface: Schema.optional(Schema.Union([Tile, Dial])),
    choices: Schema.Record(Schema.String, Schema.Array(Choice)),
  }),
  model: Schema.Null,
  message: ItemEditorMessage,
}).make({
  init: () => null,
  update: ($, message) => {
    const { operation, surface, kind } = $.props;
    const bound = (slot: Slot, binding: { action: string; input: Schema.Json } | null) =>
      $.send(
        DeckDraft,
        DeckDraftMessage.EditedSurface({ edit: SurfaceEdit.Bound({ slot, binding }) }),
      );
    switch (message._tag) {
      case 'ToggledSlot': {
        const { slot } = message;
        const current = bindingAt(surface, slot);
        if (current?.action === operation.id) return bound(slot, null);
        // Its settings from another gesture it sits in, else the form's defaults.
        const sibling = [...(kind === 'Key' ? keyGestures : dialGestures), shows]
          .map((gesture) => bindingAt(surface, gesture.slot))
          .find((binding) => binding?.action === operation.id);
        return bound(slot, {
          action: operation.id,
          input: sibling?.input ?? initial(formFields(operation.input, omitted(slot))),
        });
      }
      case 'ChangedInput':
        return bound(message.slot, { action: operation.id, input: message.value });
    }
  },
  view: (h) => {
    const { operation, kind, surface, choices } = h.props;
    const slots =
      operation.kind === 'source'
        ? [shows]
        : [...(kind === 'Key' ? keyGestures : dialGestures), shows];
    const here = slots.filter(({ slot }) => bindingAt(surface, slot)?.action === operation.id);
    return h.div.class('item-editor').children(
      h.div
        .class('gesture-chips')
        .attr('role', 'group')
        .attr('aria-label', `${operation.title} on this ${kind === 'Key' ? 'key' : 'dial'}`)
        .children(
          slots.map(({ slot, label }) =>
            h.button
              .key(slot)
              .class('chip')
              .attrs({
                type: 'button',
                'aria-pressed': `${bindingAt(surface, slot)?.action === operation.id}`,
              })
              .on('click', ItemEditorMessage.ToggledSlot({ slot }))
              .children(label),
          ),
        ),
      here.map(({ slot, label }) => {
        const binding = bindingAt(surface, slot);
        const fields = formFields(operation.input, omitted(slot));
        return (
          fields.length > 0 &&
          binding !== undefined &&
          h.div
            .key(slot)
            .class('item-slot')
            .children(
              here.length > 1 && h.h4.class('item-slot-title').children(label),
              InputForm(h, {
                key: `${operation.id}:${slot}`,
                props: {
                  document: operation.input,
                  value: binding.input,
                  omit: omitted(slot),
                  choices,
                },
                onEmit: { Changed: ({ value }) => ItemEditorMessage.ChangedInput({ slot, value }) },
              }),
            )
        );
      }),
    );
  },
});
