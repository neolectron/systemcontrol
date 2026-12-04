import { Schema } from 'effect';

/** An application as the mixer and the media players both name it. */
export const Identity = Schema.Struct({
  key: Schema.String,
  name: Schema.String,
  aliases: Schema.optionalKey(Schema.Array(Schema.String)),
});
export type Identity = typeof Identity.Type;
