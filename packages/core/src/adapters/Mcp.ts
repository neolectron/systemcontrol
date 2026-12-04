import { Cause, Effect, Layer, Option, Schema, Stream } from 'effect';
import { McpProtocol, McpSchema, McpServer } from 'effect/ai';
import { objectSchema, standalone } from '../contract/JsonSchema.ts';
import { type InvocationError, type Operation, Registry } from '../registry/Registry.ts';
import * as Json from '../contract/Json.ts';

const info = { name: 'systemcontrol', version: '0.1.0' };
const protocols = [
  McpProtocol.v2026_07_28,
  McpProtocol.v2025_11_25,
  McpProtocol.v2025_03_26,
] as const;
const readTimeout = '5 seconds';

const confirmField = {
  type: 'boolean',
  description: 'Set to true to confirm this action. Ask the user first.',
};

const tool = (operation: Operation) => {
  const input = objectSchema(operation.input);
  const { $defs, ...output } = standalone(operation.output);
  return new McpSchema.Tool({
    name: operation.id,
    title: operation.title,
    description: operation.description,
    inputSchema:
      operation.danger === 'confirm'
        ? { ...input, properties: { ...(input.properties as object), confirm: confirmField } }
        : input,
    outputSchema: {
      type: 'object',
      properties: { result: output },
      required: ['result'],
      ...($defs === undefined ? {} : { $defs }),
    },
    annotations: {
      title: operation.title,
      readOnlyHint: operation.kind === 'source',
      destructiveHint: operation.danger === 'confirm',
      idempotentHint: operation.kind === 'source',
      openWorldHint: false,
    },
  });
};

const success = (result: Schema.Json) =>
  new McpSchema.CallToolResult({
    content: [{ type: 'text', text: Json.stringify(result) }],
    structuredContent: { result },
  });

const failure = (text: string, error?: InvocationError) =>
  new McpSchema.CallToolResult({
    isError: true,
    content: [
      {
        type: 'text',
        text: error?.error === undefined ? text : `${text}\n${Json.stringify(error.error)}`,
      },
    ],
  });

/** Asks the client to confirm when it supports elicitation; otherwise the caller must pass `confirm: true`. */
const confirmed = (operation: Operation, payload: Readonly<Record<string, unknown>>) =>
  payload['confirm'] === true
    ? Effect.succeed(true)
    : Effect.serviceOption(McpSchema.McpServerClient).pipe(
        Effect.flatMap((client) =>
          Option.isSome(client) && client.value.clientCapabilities.elicitation !== undefined
            ? McpServer.elicit({
                message: `${operation.title}: ${operation.description} Run it?`,
                schema: Schema.Struct({ confirm: Schema.Boolean }),
              }).pipe(
                Effect.provideService(McpSchema.McpServerClient, client.value),
                Effect.map((answer) => answer.confirm),
                Effect.orElseSucceed(() => false),
              )
            : Effect.succeed(false),
        ),
      );

const withoutConfirm = ({ confirm: _, ...rest }: Readonly<Record<string, unknown>>) => rest;

/**
 * Every Registry action and source as an MCP tool, listed from the live
 * catalogue. A source tool returns the source's current value.
 */
export const layer = Layer.unwrap(
  Effect.gen(function* () {
    const registry = yield* Registry;
    const operations = Effect.map(registry.plugins, (plugins) =>
      plugins.flatMap((plugin) => plugin.operations),
    );

    const read = (operation: Operation, input: unknown) =>
      registry.watch(operation.id, input).pipe(
        Stream.runHead,
        Effect.timeoutOption(readTimeout),
        Effect.map(Option.flatten),
        Effect.map(
          Option.match({
            onNone: () => failure(`${operation.title} has no value yet.`),
            onSome: (state) =>
              state._tag === 'Ready' ? success(state.value) : failure(state.message),
          }),
        ),
        Effect.catch((error) => Effect.succeed(failure(error.message, error))),
      );

    const run = Effect.fnUntraced(function* (
      operation: Operation,
      payload: Readonly<Record<string, unknown>>,
    ) {
      if (operation.danger === 'confirm' && !(yield* confirmed(operation, payload)))
        return failure(
          `${operation.title} needs confirmation. Ask the user, then retry with {"confirm": true}.`,
        );
      const input = operation.danger === 'confirm' ? withoutConfirm(payload) : payload;
      return yield* registry
        .invoke(operation.id, input)
        .pipe(
          Effect.match({ onSuccess: success, onFailure: (error) => failure(error.message, error) }),
        );
    });

    return McpServer.toolSource<never, never>({
      list: Effect.map(operations, (all) => all.map(tool)),
      call: (name, payload) =>
        Effect.flatMap(operations, (all) => {
          const operation = all.find((candidate) => candidate.id === name);
          if (operation === undefined)
            return Effect.fail(new Cause.NoSuchElementError(`Unknown tool ${name}.`));
          return operation.kind === 'source' ? read(operation, payload) : run(operation, payload);
        }),
    });
  }),
);

/** The MCP endpoint on the app's HttpRouter. Browser requests must come from `allowedOrigins`. */
export const layerHttp = (options: {
  readonly path: `/${string}`;
  readonly allowedOrigins: ReadonlyArray<string>;
}) =>
  McpServer.layerHttp({
    ...info,
    path: options.path,
    protocols,
    allowedOrigins: options.allowedOrigins,
    allowSessionTermination: false,
    registrations: layer,
  });

/** MCP over stdin/stdout, for `systemcontrol mcp`. */
export const layerStdio = McpServer.layerStdio({
  ...info,
  protocols,
  registrations: layer,
  onStdinEnd: 'interrupt',
});
