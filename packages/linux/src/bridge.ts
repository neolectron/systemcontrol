import { Config, Effect, Schema } from 'effect';
import { IntegrationError } from './errors.ts';
import { Command } from './process/command.ts';

const Argv = Schema.fromJsonString(Schema.NonEmptyArray(Schema.String));

/** Runs the literal argv configured in the `name` environment variable as a JSON array `[executable, ...arguments]`. */
export const run = (name: string) =>
  Effect.gen(function* () {
    const [command, ...args] = yield* Config.schema(Argv, name).pipe(
      Effect.mapError(
        () =>
          new IntegrationError({
            message: `Set ${name} to a JSON array [executable, ...arguments].`,
          }),
      ),
    );
    yield* (yield* Command).run(command, args, { timeout: '5 seconds' });
  });
