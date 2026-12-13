import { Schema } from 'effect';

/**
 * A plugin's looks for its own surfaces, as CSS property objects (`{
 * backgroundColor: '#0000ff', borderRadius: '10px' }`) rather than a
 * stylesheet: a renderer without a CSS engine (a canvas) lowers them itself.
 * Each rule restyles the face box of a surface showing the plugin, when the
 * face matches `when`; later rules win, property by property.
 */
export const LookRule = Schema.Struct({
  when: Schema.optional(
    Schema.Struct({
      /** The face's own `look`. */
      look: Schema.optional(Schema.String),
      /** Whether the face draws a gauge ring. */
      gauge: Schema.optional(Schema.Boolean),
      /** What the surface is doing. */
      activity: Schema.optional(Schema.Literals(['idle', 'pressed', 'running', 'failed'])),
      /** A key, or a region of the touch screen. */
      surface: Schema.optional(Schema.Literals(['key', 'screen'])),
    }),
  ),
  /** CSS properties, camel-cased, with CSS values. */
  face: Schema.Record(Schema.String, Schema.Union([Schema.String, Schema.Number])),
});
export type LookRule = typeof LookRule.Type;

export const Looks = Schema.Array(LookRule);
export type Looks = typeof Looks.Type;
