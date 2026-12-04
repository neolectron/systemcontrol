import * as Action from '@systemcontrol/core/contract/Action.ts';
import * as Plugin from '@systemcontrol/core/contract/Plugin.ts';
import { Effect, Schema } from 'effect';
import { Command, CommandError, Output } from '../process/command.ts';

const Run = Action.make('script.run', {
  title: 'Run command',
  description:
    'Runs a program with literal arguments (no shell) and returns its exit code and output.',
  input: Schema.Struct({
    command: Schema.NonEmptyString,
    args: Schema.Array(Schema.String),
    cwd: Schema.optionalKey(Schema.String),
    timeoutSeconds: Schema.optionalKey(
      Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 600 })),
    ),
  }),
  output: Output,
  error: CommandError,
  danger: 'confirm',
  icon: 'square-terminal',
});

export const plugin = Plugin.make('script', {
  title: 'Scripts',
  description: 'Run programs and scripts.',
  icon: 'square-terminal',
  actions: [Run],
});

export const layer = plugin.toLayer(
  Effect.gen(function* () {
    const command = yield* Command;
    return {
      'script.run': ({ command: program, args, cwd, timeoutSeconds }) =>
        command.exec(program, args, {
          timeout: `${timeoutSeconds ?? 60} seconds`,
          ...(cwd === undefined ? {} : { cwd }),
        }),
    };
  }),
);
