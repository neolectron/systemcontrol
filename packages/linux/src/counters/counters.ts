import { Store } from '@systemcontrol/core/store/Store.ts';
import { Context, Effect, Layer, Schema, Stream } from 'effect';
import { IntegrationError } from '../errors.ts';

const Values = Schema.Record(
  Schema.String,
  Schema.Struct({
    start: Schema.Int,
    count: Schema.Int,
    version: Schema.optionalKey(Schema.String),
  }),
);
type Values = typeof Values.Type;
const failure = () => new IntegrationError({ message: 'Could not read or save the counter.' });
/** A counter restarts from `start` when its start or version changes, so a reconfigured tile never revives an old count. */
const count = (values: Values, id: string, start: number, version?: string) => {
  const saved = values[id];
  return saved?.start === start && saved.version === version ? saved.count : start;
};

/** Every counter in one Store document under `key`. */
export const make = (key: string) =>
  Effect.gen(function* () {
    const document = (yield* Store).document(key, Values, { default: {} });
    return {
      initial: (id: string, start: number, version?: string) =>
        document.get.pipe(
          Effect.map((values) => count(values, id, start, version)),
          Effect.mapError(failure),
        ),
      increment: (id: string, start: number, version?: string) =>
        document
          .modify((values) =>
            Effect.succeed({
              ...values,
              [id]: {
                start,
                count: count(values, id, start, version) + 1,
                ...(version ? { version } : {}),
              },
            }),
          )
          .pipe(
            Effect.map((values) => count(values, id, start, version)),
            Effect.mapError(failure),
          ),
      changes: (id: string, start: number, version?: string) =>
        document.changes.pipe(
          Stream.map((values) => count(values, id, start, version)),
          Stream.changes,
          Stream.mapError(failure),
        ),
    };
  });
export type Controller = Effect.Success<ReturnType<typeof make>>;
export class Counters extends Context.Service<Counters, Controller>()(
  '@systemcontrol/linux/Counters',
) {
  static readonly layer = (key: string) => Layer.effect(Counters, make(key));
}
