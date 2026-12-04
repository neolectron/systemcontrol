import * as Action from '@systemcontrol/core/contract/Action.ts';
import * as Plugin from '@systemcontrol/core/contract/Plugin.ts';
import * as Source from '@systemcontrol/core/contract/Source.ts';
import { Effect, Schema } from 'effect';
import { IntegrationError } from '../errors.ts';
import { Counters } from './counters.ts';

const CounterInput = Schema.Struct({
  id: Schema.NonEmptyString.annotate({
    description: 'Counters with the same id share their count.',
  }),
  start: Schema.Int.pipe(Schema.withDecodingDefaultKey(Effect.succeed(0))).annotate({
    description: 'The count to start from; changing it restarts the counter.',
  }),
  version: Schema.optionalKey(
    Schema.String.annotate({ description: 'Changing it restarts the counter from start.' }),
  ),
});

const Value = Source.make('counter.value', {
  title: 'Counter',
  description: 'The current count of a persistent counter.',
  input: CounterInput,
  value: Schema.Int,
  icon: 'hash',
  present: (count, { id }) => ({ icon: 'hash', title: id, value: String(count) }),
});
const Increment = Action.make('counter.increment', {
  title: 'Increment',
  description:
    'Adds one to a persistent counter, saved before it is shown, and returns the new count.',
  input: CounterInput,
  output: Schema.Int,
  error: IntegrationError,
  icon: 'plus',
  feedback: (input) => Source.ref(Value, input),
});

export const plugin = Plugin.make('counter', {
  title: 'Counter',
  description: 'Persistent counters that survive restarts.',
  icon: 'hash',
  actions: [Increment],
  sources: [Value],
});

export const layer = plugin.toLayer(
  Effect.gen(function* () {
    const counters = yield* Counters;
    return {
      'counter.increment': ({ id, start, version }) => counters.increment(id, start, version),
      'counter.value': ({ id, start, version }) => counters.changes(id, start, version),
    };
  }),
);
