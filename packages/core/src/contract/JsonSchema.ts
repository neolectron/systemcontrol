import { Predicate, Schema } from 'effect';
import type { Operation } from '../registry/Registry.ts';

/** A JSON object, such as a JSON Schema document. */
export const JsonObject = Schema.Record(Schema.String, Schema.Unknown);
export type JsonObject = typeof JsonObject.Type;

const record = (value: unknown): JsonObject =>
  Predicate.isObject(value) ? (value as JsonObject) : {};

/** A catalogue schema document as one self-contained JSON Schema, its definitions under `$defs`. */
export const standalone = (document: Operation['input']): JsonObject => {
  const { schema, definitions } = record(document);
  const defs = record(definitions);
  return Object.keys(defs).length === 0 ? record(schema) : { ...record(schema), $defs: defs };
};

/** The schema when it describes an object, else an open object, since every tool and form takes named fields. */
export const objectSchema = (
  document: Operation['input'],
): JsonObject & { readonly type: 'object' } => {
  const schema = standalone(document);
  return schema['type'] === 'object'
    ? (schema as JsonObject & { type: 'object' })
    : { type: 'object' };
};

/** One CLI flag of an input: its name, how it parses, its choices. */
export const Field = Schema.Struct({
  name: Schema.String,
  kind: Schema.Literals(['string', 'number', 'integer', 'boolean', 'enum', 'json']),
  choices: Schema.Array(Schema.String),
  description: Schema.UndefinedOr(Schema.String),
});
export type Field = typeof Field.Type;

/** An optional field is `anyOf [T, null]`, a JSON number `anyOf [number, "NaN"…]`: flags use the first variant. */
const primary = (schema: JsonObject): JsonObject => {
  const variants = Array.isArray(schema['anyOf']) ? schema['anyOf'].map(record) : [];
  const first = variants.find((variant) => variant['type'] !== 'null');
  return first === undefined ? schema : primary(first);
};

const kind = (schema: JsonObject): Field['kind'] => {
  if (Array.isArray(schema['enum']) && schema['enum'].every(Predicate.isString)) return 'enum';
  switch (schema['type']) {
    case 'string':
    case 'number':
    case 'integer':
    case 'boolean':
      return schema['type'];
    default:
      return 'json';
  }
};

/** The top-level fields of an object input, for flags and forms. */
export const fields = (document: Operation['input']): ReadonlyArray<Field> => {
  const schema = objectSchema(document);
  return Object.entries(record(schema['properties'])).map(([name, value]) => {
    const declared = record(value);
    const property = primary(declared);
    return {
      name,
      kind: kind(property),
      choices: Array.isArray(property['enum']) ? property['enum'].filter(Predicate.isString) : [],
      description: Predicate.isString(declared['description'])
        ? declared['description']
        : undefined,
    };
  });
};
