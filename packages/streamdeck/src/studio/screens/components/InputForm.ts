import { pretty } from '@systemcontrol/core/contract/Json.ts';
import { Schema } from 'effect';
import { UiSchema, type View } from 'effect/ui';
import { Html } from 'effect/ui/html';
import {
  withChoices,
  fieldProblem,
  formFields,
  get,
  parseJson,
  parseNumber,
  put,
  type FormField,
} from '../../editor/Forms.ts';
import { SuggestField } from './SuggestField.ts';

const Path = Schema.Array(Schema.String);

export const InputFormMessage = UiSchema.TaggedEnum({
  UpdatedText: { path: Path, text: Schema.String },
  UpdatedNumber: { path: Path, text: Schema.String },
  UpdatedJson: { path: Path, text: Schema.String },
  LeftJson: { path: Path },
  PickedChoice: { path: Path, value: Schema.String },
  /** Text from a suggested field, and the sibling fields its suggestion fills. */
  Suggested: {
    path: Path,
    text: Schema.String,
    fill: Schema.NullOr(Schema.Record(Schema.String, Schema.Json)),
  },
  ToggledSwitch: { path: Path, checked: Schema.Boolean },
});

export const InputFormEvents = UiSchema.TaggedEnum({
  Changed: { value: Schema.Json },
});

const at = (path: ReadonlyArray<string>) => path.join('.');

/** The field a path names, nested fields included. */
const fieldAt = (
  fields: ReadonlyArray<FormField>,
  path: ReadonlyArray<string>,
): FormField | undefined => {
  const [head, ...rest] = path;
  const found = fields.find((field) => field.name === head);
  return rest.length === 0 || found?.kind !== 'object' ? found : fieldAt(found.fields, rest);
};

/** The bounds of a number field, as a hint next to its label. */
const range = (field: Extract<FormField, { kind: 'number' }>) =>
  field.minimum !== undefined && field.maximum !== undefined
    ? `${field.minimum} – ${field.maximum}`
    : field.minimum !== undefined
      ? `≥ ${field.minimum}`
      : field.maximum !== undefined
        ? `≤ ${field.maximum}`
        : undefined;

/**
 * An action's input, as a form generated from its JSON Schema. The value is
 * controlled: every valid edit is reported with `Changed`, and the parent
 * stores it. Text that isn't a valid number or JSON yet stays here, with its
 * error, until the user fixes it.
 */
export const InputForm = Html.component({
  name: 'InputForm',
  props: Schema.Struct({
    /** The operation's input JSON Schema document, from the catalogue. */
    document: Schema.Json,
    value: Schema.Json,
    /** Top-level fields the engine fills in, such as a dial's `delta`. */
    omit: Schema.Array(Schema.String),
    /** Top-level text fields offered as a list instead, such as page ids. */
    choices: Schema.Record(
      Schema.String,
      Schema.Array(Schema.Struct({ value: Schema.String, label: Schema.String })),
    ),
  }),
  model: Schema.Struct({ texts: Schema.Record(Schema.String, Schema.String) }),
  message: InputFormMessage,
  events: InputFormEvents,
}).make({
  init: () => ({ texts: {} }),
  update: ($, message) => {
    const { document, omit, value, choices } = $.props;
    const field = fieldAt(withChoices(formFields(document, omit), choices), message.path);
    const key = at(message.path);
    const { [key]: _, ...others } = $.model.texts;
    const commit = (next: Schema.Json | undefined) =>
      $.set({ texts: others }).emit(
        InputFormEvents.Changed({ value: put(value, message.path, next) }),
      );
    const optionalEmpty = (text: string) => text.trim() === '' && field?.required !== true;
    switch (message._tag) {
      case 'UpdatedText':
        return commit(message.text === '' && field?.required !== true ? undefined : message.text);
      case 'Suggested': {
        const typed = message.text === '' && field?.required !== true ? undefined : message.text;
        const parent = message.path.slice(0, -1);
        const filled = Object.entries(message.fill ?? {}).reduce(
          (next, [name, fill]) => put(next, [...parent, name], fill),
          put(value, message.path, typed),
        );
        return $.set({ texts: others }).emit(InputFormEvents.Changed({ value: filled }));
      }
      case 'PickedChoice':
        return commit(message.value === '' ? undefined : message.value);
      case 'ToggledSwitch':
        return commit(message.checked);
      case 'UpdatedNumber': {
        if (optionalEmpty(message.text)) return commit(undefined);
        const parsed = field?.kind === 'number' ? parseNumber(field, message.text) : { error: '' };
        return 'value' in parsed
          ? commit(parsed.value)
          : $.set({ texts: { ...others, [key]: message.text } });
      }
      case 'UpdatedJson':
        return $.set({ texts: { ...others, [key]: message.text } });
      case 'LeftJson': {
        const text = $.model.texts[key];
        if (text === undefined) return $.model;
        if (optionalEmpty(text)) return commit(undefined);
        const parsed = parseJson(text);
        return 'value' in parsed ? commit(parsed.value) : $.model;
      }
    }
  },
  view: (h, model) => {
    const { document, omit, value, choices } = h.props;
    const fields = withChoices(formFields(document, omit), choices);

    const describe = (field: FormField) => {
      const id = h.id(`field-${at(field.path)}`);
      const text = model.texts[at(field.path)];
      const current = get(value, field.path);
      // A field nobody filled in yet isn't an error to point at; whoever runs the input checks it.
      const error =
        text === undefined
          ? current === undefined
            ? undefined
            : fieldProblem(field, current)
          : field.kind === 'number'
            ? (() => {
                const parsed = parseNumber(field, text);
                return 'error' in parsed ? parsed.error : undefined;
              })()
            : (() => {
                const parsed = parseJson(text);
                return 'error' in parsed ? parsed.error : undefined;
              })();
      return { id, text, current, error };
    };

    const frame = <R, C extends View.Input<typeof InputFormMessage.Type, R>>(
      field: FormField,
      control: C,
      hint?: string,
    ) => {
      const { id, error } = describe(field);
      return h.div
        .key(at(field.path))
        .class('field')
        .attr('data-invalid', error === undefined ? undefined : '')
        .children(
          h.label
            .class('field-label')
            .attr('for', id)
            .children(
              field.label,
              !field.required && h.span.class('field-optional').children('optional'),
              hint !== undefined && h.span.class('field-hint').children(hint),
            ),
          control,
          field.description !== undefined &&
            h.p
              .class('field-description')
              .attr('id', `${id}-description`)
              .children(field.description),
          error !== undefined && h.p.class('field-error').attr('id', `${id}-error`).children(error),
        );
    };

    const described = (field: FormField) => {
      const { id, error } = describe(field);
      return {
        id,
        'aria-invalid': error === undefined ? undefined : ('true' as const),
        'aria-describedby':
          [
            field.description !== undefined && `${id}-description`,
            error !== undefined && `${id}-error`,
          ]
            .filter(Boolean)
            .join(' ') || undefined,
      };
    };

    // A nested object shows its own fields in a fieldset; deeper nesting is edited as JSON.
    const leaf = (field: FormField) => {
      const { text, current } = describe(field);
      const path = field.path;
      switch (field.kind) {
        case 'text':
          if (field.suggest !== undefined) {
            const { id, error } = describe(field);
            const { 'aria-describedby': describedBy } = described(field);
            return frame(
              field,
              SuggestField(h, {
                key: at(path),
                props: {
                  id,
                  value: typeof current === 'string' ? current : '',
                  source: field.suggest.source,
                  input: field.suggest.input,
                  ...(describedBy === undefined ? {} : { describedBy }),
                  invalid: error !== undefined,
                },
                onEmit: {
                  Changed: ({ text: typed, fill }) =>
                    InputFormMessage.Suggested({ path, text: typed, fill }),
                },
              }),
            );
          }
          return frame(
            field,
            h.input
              .class('input')
              .attrs({ type: 'text', ...described(field) })
              .value(typeof current === 'string' ? current : '')
              .on('input', ({ value: typed }) =>
                InputFormMessage.UpdatedText({ path, text: typed }),
              ),
          );
        case 'number':
          return frame(
            field,
            h.input
              .class('input')
              .attrs({
                type: 'text',
                inputmode: field.integer ? 'numeric' : 'decimal',
                ...described(field),
              })
              .value(text ?? (typeof current === 'number' ? String(current) : ''))
              .on('input', ({ value: typed }) =>
                InputFormMessage.UpdatedNumber({ path, text: typed }),
              ),
            range(field),
          );
        case 'boolean':
          return h.div
            .key(at(path))
            .class('field', 'field-inline')
            .children(
              h.label.class('switch-row').children(
                h.input
                  .class('checkbox')
                  .attrs({ type: 'checkbox', ...described(field) })
                  .checked(current === true)
                  .on('change', ({ checked }) => InputFormMessage.ToggledSwitch({ path, checked })),
                field.label,
              ),
              field.description !== undefined &&
                h.p.class('field-description').children(field.description),
            );
        case 'choice':
          return frame(
            field,
            h.select
              .class('input')
              .attrs(described(field))
              .value(typeof current === 'string' ? current : '')
              .on('change', ({ value: picked }) =>
                InputFormMessage.PickedChoice({ path, value: picked }),
              )
              .children(
                (!field.required || typeof current !== 'string') &&
                  h.option.attr('value', '').children('—'),
                field.options.map((option) =>
                  h.option
                    .key(option)
                    .attr('value', option)
                    .children(field.labels[option] ?? option),
                ),
              ),
          );
        case 'object':
        case 'json':
          return frame(
            field,
            h.textarea
              .class('input', 'mono')
              .attrs({ rows: '3', spellcheck: 'false', ...described(field) })
              .value(text ?? (current === undefined ? '' : pretty(current)))
              .on('input', ({ value: typed }) =>
                InputFormMessage.UpdatedJson({ path, text: typed }),
              )
              .on('blur', InputFormMessage.LeftJson({ path })),
            'JSON',
          );
      }
    };
    const render = (field: FormField) =>
      field.kind === 'object'
        ? h.fieldset
            .key(at(field.path))
            .class('fieldset')
            .children(h.legend.class('field-label').children(field.label), field.fields.map(leaf))
        : leaf(field);

    return fields.length === 0
      ? h.p.class('muted', 'form-empty').children('No settings needed.')
      : h.div.class('form').children(fields.map(render));
  },
});
