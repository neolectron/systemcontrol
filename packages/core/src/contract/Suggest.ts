import { Schema } from 'effect';
import type * as Source from './Source.ts';

/**
 * One value a plugin suggests for an input field: the text it puts in the
 * field (`value`), how it reads in the list, and other fields of the same
 * input it fills when picked, such as a unit's scope beside its name.
 */
export const Suggestion = Schema.Struct({
  value: Schema.String,
  label: Schema.optional(Schema.String),
  /** A second line, such as a unit's state. */
  detail: Schema.optional(Schema.String),
  /** Sibling fields of the input, set when this suggestion is picked. */
  fill: Schema.optional(Schema.Record(Schema.String, Schema.Json)),
});
export type Suggestion = typeof Suggestion.Type;
export const Suggestions = Schema.Array(Suggestion);

/** The JSON Schema keyword a suggested field carries, for forms to find its source. */
export const keyword = 'x-suggest';

/**
 * Marks a text field as suggested by `source`, a source of the same plugin
 * whose value is `Suggestions`: forms offer its values and still take any
 * text. Use as an annotation: `UnitName.annotate(Suggest.from(Services))`.
 */
export const from = <S extends Source.Any>(
  source: S & { readonly value: Schema.Codec<ReadonlyArray<Suggestion>, unknown> },
  input: S['input']['Encoded'] = {} as S['input']['Encoded'],
) => ({ [keyword]: { source: source.id, input: input as Schema.Json } }) as const;
