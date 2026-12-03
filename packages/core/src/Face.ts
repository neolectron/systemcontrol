import { Schema } from 'effect';

/** How a value reads at a glance; every surface maps tones to its own palette. */
export const Tone = Schema.Literals(['neutral', 'active', 'positive', 'warning', 'danger']);
export type Tone = typeof Tone.Type;

/**
 * What a source value looks like on a key, a dial segment, a web card or a
 * terminal line. Plain data, so every surface draws the same thing.
 */
export const Face = Schema.Struct({
  /** Icon name from the shared icon set. */
  icon: Schema.optional(Schema.String),
  /** Short label, e.g. a unit or a device name. */
  title: Schema.optional(Schema.String),
  /** The value, e.g. `Running`, `42 %`, `3`. */
  value: Schema.optional(Schema.String),
  tone: Schema.optional(Tone),
  /** 0 to 1, drawn as a bar or an arc. */
  progress: Schema.optional(Schema.Number.check(Schema.isBetween({ minimum: 0, maximum: 1 }))),
  /** A picture drawn in place of the icon, such as an app icon (data: or http: URL). */
  image: Schema.optional(Schema.String),
  /** Artwork filling the whole tile, such as album art; text sits on a dark band over it. */
  art: Schema.optional(Schema.String),
});
export type Face = typeof Face.Type;
