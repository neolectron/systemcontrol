import { Console, Effect, Layer, Option, Schema, Stdio, Stream } from 'effect';
import { CliError, Command, Flag, Prompt } from 'effect/cli';
import { type Field, fields } from '../contract/JsonSchema.ts';
import * as Mcp from './Mcp.ts';
import {
  type InvocationError,
  type Operation,
  type PluginInfo,
  Registry,
} from '../registry/Registry.ts';
import * as Json from '../contract/Json.ts';

const version = '0.1.0';
const reserved = new Set(['json', 'yes', 'follow']);

const fail = (userMessage: string, cause?: unknown) =>
  Effect.fail(new CliError.UserError({ cause: cause ?? new Error(userMessage), userMessage }));
const invocationFailed = (error: InvocationError) =>
  fail(
    error.error === undefined ? error.message : `${error.message}\n${Json.stringify(error.error)}`,
    error,
  );

const toFlag = (field: Field): Flag.Flag<Option.Option<unknown>> | undefined => {
  const described = <A>(flag: Flag.Flag<A>) =>
    Flag.optional(
      field.description === undefined ? flag : Flag.withDescription(flag, field.description),
    );
  switch (field.kind) {
    case 'string':
      return described(Flag.String(field.name));
    case 'number':
      return described(Flag.Finite(field.name));
    case 'integer':
      return described(Flag.Int(field.name));
    case 'boolean':
      return described(Flag.Boolean(field.name));
    case 'enum':
      return described(Flag.Literals(field.name, field.choices));
    case 'json':
      return undefined;
  }
};

const fieldFlags = (operation: Operation) =>
  Object.fromEntries(
    fields(operation.input).flatMap((field) => {
      const built = reserved.has(field.name) ? undefined : toFlag(field);
      return built === undefined ? [] : [[field.name, built] as const];
    }),
  );

const JsonInput = Schema.fromJsonString(Schema.Record(Schema.String, Schema.Json));

const input = (
  json: Option.Option<string>,
  values: Readonly<Record<string, Option.Option<unknown>>>,
) =>
  Effect.gen(function* () {
    const base = Option.isSome(json)
      ? yield* Schema.decodeUnknownEffect(JsonInput)(json.value).pipe(
          Effect.catch(() => fail('--json must be a JSON object.')),
        )
      : {};
    const given = Object.entries(values).flatMap(([name, value]) =>
      Option.isSome(value) ? [[name, value.value] as const] : [],
    );
    return { ...base, ...Object.fromEntries(given) };
  });

const print = (value: unknown) =>
  Effect.flatMap(Stdio.Stdio, (stdio) => stdio.stdoutIsTerminal).pipe(
    Effect.flatMap((terminal) =>
      Console.log(
        terminal && typeof value === 'string'
          ? value
          : (terminal ? Json.pretty : Json.stringify)(value),
      ),
    ),
  );

const confirmed = (operation: Operation) =>
  Effect.gen(function* () {
    const stdio = yield* Stdio.Stdio;
    if (!(yield* stdio.stdinIsTerminal) || !(yield* stdio.stdoutIsTerminal)) return false;
    return yield* Prompt.run(
      Prompt.Confirm({ message: `${operation.title}: ${operation.description} Run it?` }),
    );
  });

const action = (operation: Operation, name: string) =>
  Command.make(
    name,
    {
      json: Flag.String('json').pipe(
        Flag.withDescription('The whole input as JSON.'),
        Flag.optional,
      ),
      yes: Flag.Boolean('yes').pipe(
        Flag.withDescription('Run without asking.'),
        Flag.withDefault(false),
      ),
      fields: fieldFlags(operation),
    },
    Effect.fnUntraced(function* (options) {
      const registry = yield* Registry;
      const payload = yield* input(options.json, options.fields);
      if (operation.danger === 'confirm' && !options.yes && !(yield* confirmed(operation)))
        return yield* fail(`${operation.title} needs confirmation: pass --yes to run it.`);
      const output = yield* registry
        .invoke(operation.id, payload)
        .pipe(Effect.catch(invocationFailed));
      if (output !== null) yield* print(output);
    }),
  ).pipe(Command.withDescription(operation.description));

const source = (operation: Operation, name: string) =>
  Command.make(
    name,
    {
      json: Flag.String('json').pipe(
        Flag.withDescription('The whole input as JSON.'),
        Flag.optional,
      ),
      follow: Flag.Boolean('follow').pipe(
        Flag.withDescription('Print every new value as a JSON line.'),
        Flag.withDefault(false),
      ),
      fields: fieldFlags(operation),
    },
    Effect.fnUntraced(function* (options) {
      const registry = yield* Registry;
      const states = registry.watch(operation.id, yield* input(options.json, options.fields));
      if (options.follow)
        return yield* states.pipe(
          Stream.runForEach((state) =>
            state._tag === 'Ready'
              ? Console.log(Json.stringify(state.value))
              : Console.error(state.message),
          ),
          Effect.catch(invocationFailed),
        );
      const first = yield* states.pipe(Stream.runHead, Effect.catch(invocationFailed));
      if (Option.isNone(first)) return;
      if (first.value._tag === 'Unavailable') return yield* fail(first.value.message);
      yield* print(first.value.value);
    }),
  ).pipe(Command.withDescription(operation.description));

const list = (plugins: ReadonlyArray<PluginInfo>) =>
  Command.make('plugins', {}, () =>
    Effect.flatMap(Stdio.Stdio, (stdio) => stdio.stdoutIsTerminal).pipe(
      Effect.flatMap((terminal) =>
        terminal
          ? Console.log(
              plugins
                .map((plugin) =>
                  [
                    `${plugin.id}  ${plugin.description}`,
                    ...plugin.operations.map(
                      (operation) =>
                        `  ${operation.id.slice(plugin.id.length + 1)}  ${operation.kind === 'source' ? '(source) ' : ''}${operation.description}`,
                    ),
                  ].join('\n'),
                )
                .join('\n\n'),
            )
          : Console.log(Json.stringify(plugins)),
      ),
    ),
  ).pipe(Command.withDescription('Lists every plugin with its actions and sources.'));

const mcp = Command.make('mcp', {}, () => Layer.launch(Mcp.layerStdio).pipe(Effect.orDie)).pipe(
  Command.withDescription('Serves every action and source to an MCP client over stdin and stdout.'),
);

/** `systemcontrol <plugin> <operation> [--json '<input>'] [--<field> value…]`, from the catalogue. */
export const command = (plugins: ReadonlyArray<PluginInfo>) =>
  Command.make('systemcontrol').pipe(
    Command.withDescription('Controls this machine.'),
    Command.withSubcommands([
      list(plugins),
      mcp,
      ...plugins.map((plugin) =>
        Command.make(plugin.id).pipe(
          Command.withDescription(plugin.description),
          Command.withSubcommands(
            plugin.operations.map((operation) => {
              const name = operation.id.slice(plugin.id.length + 1);
              return operation.kind === 'action'
                ? action(operation, name)
                : source(operation, name);
            }),
          ),
        ),
      ),
    ]),
  );

/** Runs the CLI on `argv` (without the executable) against the plugins registered now. */
export const run = Effect.fnUntraced(function* (argv: ReadonlyArray<string>) {
  const registry = yield* Registry;
  return yield* Command.runWith(command(yield* registry.plugins), { version })(argv);
});
