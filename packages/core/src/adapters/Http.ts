import { Effect, Layer, Option, Schema, Stream } from 'effect';
import { HttpRouter, HttpServerRequest, HttpServerResponse as Response } from 'effect/http';
import { InvocationError, type Live, Registry } from '../registry/Registry.ts';
import * as Json from '../contract/Json.ts';

const readTimeout = '5 seconds';

const JsonText = Schema.fromJsonString(Schema.Json);
const InputQuery = Schema.Struct({ input: Schema.optional(JsonText) });

const status = (error: InvocationError) => {
  switch (error.reason) {
    case 'NotFound':
      return 404;
    case 'InvalidInput':
      return 400;
    case 'Failed':
      return 422;
    case 'Defect':
      return 500;
  }
};

const encodeError = Schema.encodeSync(InvocationError);
const errorResponse = (error: InvocationError) =>
  Response.jsonUnsafe(encodeError(error), { status: status(error) });
const badRequest = (message: string) => Response.jsonUnsafe({ message }, { status: 400 });

const id = Effect.map(HttpRouter.params, (params) => params['id'] ?? '');
const query = HttpServerRequest.schemaSearchParams(InputQuery).pipe(
  Effect.map(({ input }) => input ?? {}),
  Effect.mapError(() => 'The input query parameter must be JSON.'),
);
const body = Effect.flatMap(HttpServerRequest.HttpServerRequest, (request) => request.text).pipe(
  Effect.flatMap((text) =>
    text.trim() === '' ? Effect.succeed({}) : Schema.decodeUnknownEffect(JsonText)(text),
  ),
  Effect.mapError(() => 'The request body must be JSON.'),
);

const encoder = new TextEncoder();
const event = (name: 'live' | 'error', data: unknown) =>
  encoder.encode(`event: ${name}\ndata: ${Json.stringify(data)}\n\n`);

/**
 * The Registry as JSON over HTTP. Mutations from a browser are accepted only
 * from `allowedOrigins`, so another site (or a DNS-rebound host name) cannot
 * drive the machine; clients that send no Origin, such as curl, are accepted.
 */
export const layer = (options: { readonly allowedOrigins: ReadonlyArray<string> }) =>
  Layer.effectDiscard(
    Effect.gen(function* () {
      const router = yield* HttpRouter.HttpRouter;
      const registry = yield* Registry;
      const trusted = Effect.map(HttpServerRequest.HttpServerRequest, (request) => {
        const origin = request.headers['origin'];
        return origin === undefined || options.allowedOrigins.includes(origin);
      });

      yield* router.add(
        'GET',
        '/api/plugins',
        Effect.map(registry.plugins, (plugins) => Response.jsonUnsafe(plugins)),
      );

      yield* router.add(
        'POST',
        '/api/actions/:id',
        Effect.gen(function* () {
          if (!(yield* trusted))
            return Response.jsonUnsafe({ message: 'Origin not allowed.' }, { status: 403 });
          const payload = yield* body;
          return yield* registry.invoke(yield* id, payload).pipe(
            Effect.match({
              onSuccess: (output) => Response.jsonUnsafe(output),
              onFailure: errorResponse,
            }),
          );
        }).pipe(Effect.catch((message) => Effect.succeed(badRequest(message)))),
      );

      yield* router.add(
        'GET',
        '/api/sources/:id',
        Effect.gen(function* () {
          const state = yield* registry
            .watch(yield* id, yield* query)
            .pipe(Stream.runHead, Effect.timeoutOption(readTimeout), Effect.map(Option.flatten));
          if (Option.isNone(state))
            return Response.jsonUnsafe({ message: 'No value yet.' }, { status: 504 });
          return state.value._tag === 'Ready'
            ? Response.jsonUnsafe(state.value.value)
            : Response.jsonUnsafe({ message: state.value.message }, { status: 503 });
        }).pipe(
          Effect.catch((error) =>
            Effect.succeed(typeof error === 'string' ? badRequest(error) : errorResponse(error)),
          ),
        ),
      );

      yield* router.add(
        'GET',
        '/api/sources/:id/events',
        Effect.gen(function* () {
          const states = registry.watch(yield* id, yield* query).pipe(
            Stream.map((state: Live<Schema.Json>) => event('live', state)),
            Stream.catch((error) => Stream.succeed(event('error', encodeError(error)))),
          );
          return Response.stream(states, {
            contentType: 'text/event-stream',
            headers: { 'cache-control': 'no-cache' },
          });
        }).pipe(Effect.catch((message) => Effect.succeed(badRequest(message)))),
      );
    }),
  );
