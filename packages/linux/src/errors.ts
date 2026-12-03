import { Schema } from 'effect';

export class IntegrationError extends Schema.TaggedError<IntegrationError>()('IntegrationError', {
  message: Schema.String,
}) {}

export const invariant = <A>(value: A, operation: string): NonNullable<A> => {
  if (value === undefined || value === null)
    throw new IntegrationError({
      message: `${operation}: required value missing after validation.`,
    });
  return value;
};
