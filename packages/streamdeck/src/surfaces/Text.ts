import { Schema } from 'effect';

/** The family every deck view draws with; the Studio loads the same font files. */
export const fontFamily = 'Liberation Sans, sans-serif';

/** One line of text to measure: what it says, its font size in pixels and its weight. */
export const TextLine = Schema.Struct({
  text: Schema.String,
  size: Schema.Number,
  bold: Schema.Boolean,
});
export type TextLine = typeof TextLine.Type;
