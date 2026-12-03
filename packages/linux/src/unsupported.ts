import { Schema } from 'effect';

/** The request is valid but the current system cannot honor it (missing device, profile, capability…). */
export class UnsupportedError extends Schema.TaggedError<UnsupportedError>()('UnsupportedError', {
  message: Schema.String,
}) {}
