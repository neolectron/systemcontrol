import { Schema } from 'effect';

const text = Schema.fromJsonString(Schema.Unknown);
const compact = Schema.encodeSync(text);
const indented = Schema.encodeSync(Schema.fromJsonString(Schema.Unknown, { space: 2 }));

/** JSON text through Schema, as the lint rules ask instead of `JSON.stringify`. */
export const stringify = (value: unknown): string => compact(value);
export const pretty = (value: unknown): string => indented(value);

/** Parses JSON text; fails with a SchemaError on invalid text. */
export const parse = Schema.decodeEffect(text);
