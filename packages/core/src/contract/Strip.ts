import { Schema } from 'effect';
import { Binding, Show } from './Preset.ts';

/**
 * A part of the touch screen, as wide as `span` dial segments, laid out left
 * to right. It shows a face (`show`, drawn like a dial's segment) or a
 * source's detailed view across its width (`panel`), and takes the screen's
 * gestures. Nothing in it is about dials: an app decides what the screen is.
 */
export const Region = Schema.Struct({
  span: Schema.Int.check(Schema.isGreaterThanOrEqualTo(1)),
  show: Schema.optional(Show),
  panel: Schema.optional(Show),
  touch: Schema.optional(Binding),
  touchHold: Schema.optional(Binding),
  touchDouble: Schema.optional(Binding),
  swipeLeft: Schema.optional(Binding),
  swipeRight: Schema.optional(Binding),
});
export type Region = typeof Region.Type;

/**
 * The whole touch screen as a strip app lays it out, live: its regions from
 * the left. Regions past the screen's width are not drawn; the screen left
 * over stays empty.
 */
export const Screen = Schema.Array(Region);
export type Screen = typeof Screen.Type;
