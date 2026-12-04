import { standalone, type JsonObject } from '@systemcontrol/core/contract/JsonSchema.ts';
import { keyword } from '@systemcontrol/core/contract/Suggest.ts';
import { Predicate, Schema } from 'effect';

/**
 * An action's input form, derived from the JSON Schema document the
 * catalogue carries. The form edits a JSON value directly; whatever the
 * model cannot express becomes a JSON text field.
 */

const Common = Schema.Struct({
  /** Property names from the input's root. */
  path: Schema.Array(Schema.String),
  name: Schema.String,
  label: Schema.String,
  description: Schema.UndefinedOr(Schema.String),
  required: Schema.Boolean,
});
type Common = typeof Common.Type;

export type FormField =
  | (Common & {
      readonly kind: 'text';
      readonly minLength: number | undefined;
      readonly maxLength: number | undefined;
      /** The plugin source that suggests values for it (`Suggest.from`), if any. */
      readonly suggest: { readonly source: string; readonly input: Schema.Json } | undefined;
    })
  | (Common & {
      readonly kind: 'number';
      readonly integer: boolean;
      readonly minimum: number | undefined;
      readonly maximum: number | undefined;
    })
  | (Common & { readonly kind: 'boolean' })
  | (Common & {
      readonly kind: 'choice';
      readonly options: ReadonlyArray<string>;
      /** What each option reads as, when it isn't the value itself. */
      readonly labels: Readonly<Record<string, string>>;
    })
  | (Common & { readonly kind: 'object'; readonly fields: ReadonlyArray<FormField> })
  | (Common & { readonly kind: 'json' });

/** What is wrong with a form's value, and where. */
export const Problem = Schema.Struct({ path: Schema.Array(Schema.String), message: Schema.String });
export type Problem = typeof Problem.Type;

const record = (value: unknown): JsonObject =>
  Predicate.isObject(value) ? (value as JsonObject) : {};
const number = (value: unknown): number | undefined =>
  typeof value === 'number' && Math.abs(value) < Number.MAX_SAFE_INTEGER ? value : undefined;

/** `pageId` → `Page id`, `max-items` → `Max items`. */
export const humanize = (name: string): string => {
  const words = name
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/[-_]+/g, ' ')
    .trim()
    .toLowerCase();
  return words.charAt(0).toUpperCase() + words.slice(1);
};

const isNull = (schema: JsonObject) => schema['type'] === 'null';
/** How effect encodes non-finite numbers next to `number`; a form never offers them. */
const isNonFinite = (schema: JsonObject) =>
  schema['type'] === 'string' && Array.isArray(schema['enum']) && schema['enum'].includes('NaN');

const resolver = (defs: JsonObject) => {
  const resolve = (schema: JsonObject, depth = 0): JsonObject => {
    const ref = schema['$ref'];
    if (typeof ref === 'string' && depth < 16) {
      const name = ref.replace(/^#\/(\$defs|definitions)\//, '');
      return resolve(record(defs[name]), depth + 1);
    }
    const variants = Array.isArray(schema['anyOf'])
      ? schema['anyOf'].map((variant) => resolve(record(variant), depth + 1))
      : [];
    const meaningful = variants.filter((variant) => !isNull(variant) && !isNonFinite(variant));
    if (variants.length > 0 && meaningful.length === 1)
      return { ...meaningful[0], ...pick(schema) };
    return schema;
  };
  return resolve;
};

const pick = (schema: JsonObject) =>
  Object.fromEntries(
    ['title', 'description'].flatMap((key) =>
      schema[key] === undefined ? [] : [[key, schema[key]]],
    ),
  );

/** The editable fields of an input document, leaving out `omit` (such as a dial's `delta`). */
/**
 * A field's suggestion source, from the `x-suggest` keyword a plugin set. On
 * a string with checks (a pattern, say) it sits in one of its `allOf` parts.
 */
const suggestOf = (schema: JsonObject) => {
  const parts = [schema, ...(Array.isArray(schema['allOf']) ? schema['allOf'].map(record) : [])];
  const declared = record(parts.find((part) => part[keyword] !== undefined)?.[keyword]);
  return Predicate.isString(declared['source'])
    ? { source: declared['source'], input: (declared['input'] ?? {}) as Schema.Json }
    : undefined;
};

export const formFields = (
  document: Schema.Json,
  omit: ReadonlyArray<string> = [],
): ReadonlyArray<FormField> => {
  const root = standalone(document as never);
  const resolve = resolver(record(root['$defs']));
  const objectFields = (
    schema: JsonObject,
    path: ReadonlyArray<string>,
  ): ReadonlyArray<FormField> => {
    const required = Array.isArray(schema['required'])
      ? schema['required'].filter(Predicate.isString)
      : [];
    return Object.entries(record(schema['properties'])).flatMap(
      ([name, declared]): ReadonlyArray<FormField> => {
        if (path.length === 0 && omit.includes(name)) return [];
        const property = resolve(record(declared));
        const common: Common = {
          path: [...path, name],
          name,
          label: Predicate.isString(property['title']) ? property['title'] : humanize(name),
          description: Predicate.isString(property['description'])
            ? property['description']
            : undefined,
          required: required.includes(name),
        };
        return [field(property, common)];
      },
    );
  };
  const field = (schema: JsonObject, common: Common): FormField => {
    const choices = schema['enum'];
    if (Array.isArray(choices) && choices.length > 0 && choices.every(Predicate.isString))
      return { ...common, kind: 'choice', options: choices, labels: {} };
    if (Predicate.isString(schema['const']))
      return { ...common, kind: 'choice', options: [schema['const']], labels: {} };
    switch (schema['type']) {
      case 'string':
        return {
          ...common,
          kind: 'text',
          minLength: number(schema['minLength']),
          maxLength: number(schema['maxLength']),
          suggest: suggestOf(schema),
        };
      case 'number':
      case 'integer':
        return {
          ...common,
          kind: 'number',
          integer: schema['type'] === 'integer',
          minimum: number(schema['minimum']),
          maximum: number(schema['maximum']),
        };
      case 'boolean':
        return { ...common, kind: 'boolean' };
      case 'object':
        return Predicate.isObject(schema['properties']) &&
          Object.keys(schema['properties']).length > 0
          ? { ...common, kind: 'object', fields: objectFields(schema, common.path) }
          : { ...common, kind: 'json' };
      default:
        return { ...common, kind: 'json' };
    }
  };
  return root['type'] === 'object' ? objectFields(root, []) : [];
};

export const Choice = Schema.Struct({ value: Schema.String, label: Schema.String });
export type Choice = typeof Choice.Type;

/**
 * Turns top-level text fields into choices the Studio knows better than the
 * schema, such as the pages of the profile for `deck.open-page`.
 */
export const withChoices = (
  fields: ReadonlyArray<FormField>,
  choices: Readonly<Record<string, ReadonlyArray<Choice>>>,
): ReadonlyArray<FormField> =>
  fields.map((field) => {
    const options = choices[field.name];
    return options === undefined || field.kind !== 'text'
      ? field
      : {
          ...field,
          kind: 'choice',
          options: options.map((option) => option.value),
          labels: Object.fromEntries(options.map((option) => [option.value, option.label])),
        };
  });

export const get = (
  value: Schema.Json | undefined,
  path: ReadonlyArray<string>,
): Schema.Json | undefined =>
  path.reduce<Schema.Json | undefined>(
    (current, key) =>
      Predicate.isObject(current) && !Array.isArray(current)
        ? (current as Record<string, Schema.Json>)[key]
        : undefined,
    value,
  );

/** Writes `next` at `path`, creating objects on the way; `undefined` removes the key. */
export const put = (
  value: Schema.Json | undefined,
  path: ReadonlyArray<string>,
  next: Schema.Json | undefined,
): Schema.Json => {
  const [head, ...rest] = path;
  const object: Record<string, Schema.Json> =
    Predicate.isObject(value) && !Array.isArray(value)
      ? { ...(value as Record<string, Schema.Json>) }
      : {};
  if (head === undefined) return next ?? {};
  const child = rest.length === 0 ? next : put(object[head], rest, next);
  if (child === undefined) delete object[head];
  else object[head] = child;
  return object;
};

/** A starting input: required switches off, required choices on their first option. */
export const initial = (fields: ReadonlyArray<FormField>): Schema.Json =>
  fields.reduce<Schema.Json>((value, field) => {
    if (!field.required) return value;
    switch (field.kind) {
      case 'boolean':
        return put(value, [field.name], false);
      case 'choice':
        return field.options[0] === undefined ? value : put(value, [field.name], field.options[0]);
      case 'object':
        return put(value, [field.name], initial(field.fields));
      default:
        return value;
    }
  }, {});

/** Reads typed text as the field's number, or says why it isn't one. */
export const parseNumber = (
  field: Extract<FormField, { kind: 'number' }>,
  text: string,
): { readonly value: number } | { readonly error: string } => {
  const trimmed = text.trim();
  const value = Number(trimmed);
  if (trimmed === '' || !Number.isFinite(value)) return { error: 'Enter a number' };
  if (field.integer && !Number.isInteger(value)) return { error: 'Enter a whole number' };
  return { value };
};

/** Reads JSON text, or says why it isn't JSON. */
export const parseJson = (
  text: string,
): { readonly value: Schema.Json } | { readonly error: string } => {
  const parsed = Schema.decodeUnknownOption(Schema.fromJsonString(Schema.Json))(text);
  return parsed._tag === 'Some' ? { value: parsed.value } : { error: 'Not valid JSON' };
};

/** What is wrong with one field's value, if anything. */
export const fieldProblem = (
  field: FormField,
  value: Schema.Json | undefined,
): string | undefined => {
  if (value === undefined || value === null)
    return field.required && field.kind !== 'object' ? 'Required' : undefined;
  switch (field.kind) {
    case 'text':
      if (typeof value !== 'string') return 'Expected text';
      if (
        field.required &&
        field.minLength !== undefined &&
        field.minLength > 0 &&
        value.length === 0
      )
        return 'Required';
      if (field.minLength !== undefined && value.length < field.minLength)
        return `At least ${field.minLength} characters`;
      if (field.maxLength !== undefined && value.length > field.maxLength)
        return `At most ${field.maxLength} characters`;
      return undefined;
    case 'number':
      if (typeof value !== 'number') return 'Enter a number';
      if (field.integer && !Number.isInteger(value)) return 'Enter a whole number';
      if (field.minimum !== undefined && value < field.minimum) return `At least ${field.minimum}`;
      if (field.maximum !== undefined && value > field.maximum) return `At most ${field.maximum}`;
      return undefined;
    case 'boolean':
      return typeof value === 'boolean' ? undefined : 'Expected on or off';
    case 'choice':
      return typeof value === 'string' && field.options.includes(value)
        ? undefined
        : 'Pick one of the options';
    case 'object':
      return Predicate.isObject(value) && !Array.isArray(value) ? undefined : 'Expected an object';
    case 'json':
      return undefined;
  }
};

/** Every problem of an input, nested fields included, in form order. */
export const problems = (
  fields: ReadonlyArray<FormField>,
  value: Schema.Json | undefined,
): ReadonlyArray<Problem> =>
  fields.flatMap((field): ReadonlyArray<Problem> => {
    const current = get(value, field.path);
    const problem = fieldProblem(field, current);
    if (problem !== undefined) return [{ path: field.path, message: problem }];
    return field.kind === 'object' && current !== undefined ? problems(field.fields, value) : [];
  });

/** `percent: At most 100` for a summary line. */
export const describeProblem = (fields: ReadonlyArray<FormField>, problem: Problem): string => {
  const find = (
    list: ReadonlyArray<FormField>,
    path: ReadonlyArray<string>,
  ): FormField | undefined => {
    const [head, ...rest] = path;
    const found = list.find((field) => field.name === head);
    return rest.length === 0 || found?.kind !== 'object' ? found : find(found.fields, rest);
  };
  return `${find(fields, problem.path)?.label ?? problem.path.join('.')}: ${problem.message}`;
};
