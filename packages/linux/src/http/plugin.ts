import * as Action from '@systemcontrol/core/contract/Action.ts';
import * as Plugin from '@systemcontrol/core/contract/Plugin.ts';
import * as Source from '@systemcontrol/core/contract/Source.ts';
import { Effect, Schedule, Schema, Stream } from 'effect';
import { HttpBody, HttpClient, HttpClientRequest } from 'effect/http';
import * as Json from '@systemcontrol/core/contract/Json.ts';

export class HttpError extends Schema.TaggedError<HttpError>()('HttpError', {
  message: Schema.String,
  status: Schema.optional(Schema.Number),
}) {}

const Url = Schema.String.check(Schema.isPattern(/^https?:\/\/\S+$/));
const Headers = Schema.Record(Schema.String, Schema.String);
const Response = Schema.Struct({ status: Schema.Number, body: Schema.String });

/** Reads a dotted path such as `queue.0.title` inside a JSON value. */
export const select = (value: Schema.Json, path: string | undefined): Schema.Json =>
  (path ?? '')
    .split('.')
    .filter((key) => key !== '')
    .reduce<Schema.Json>(
      (current, key) =>
        typeof current === 'object' && current !== null
          ? ((current as Readonly<Record<string, Schema.Json>>)[key] ?? null)
          : null,
      value,
    );

const display = (value: Schema.Json) => (typeof value === 'string' ? value : Json.stringify(value));

const Get = Action.make('http.get', {
  title: 'HTTP GET',
  description: 'Fetches a URL and returns its status and body.',
  input: Schema.Struct({ url: Url, headers: Schema.optionalKey(Headers) }),
  output: Response,
  error: HttpError,
  icon: 'globe',
});
const Request = Action.make('http.request', {
  title: 'HTTP request',
  description: 'Sends an HTTP request, e.g. a webhook, with a text or JSON body.',
  input: Schema.Struct({
    method: Schema.Literals(['POST', 'PUT', 'PATCH', 'DELETE']),
    url: Url,
    headers: Schema.optionalKey(Headers),
    body: Schema.optionalKey(Schema.String),
    json: Schema.optionalKey(Schema.Json),
  }),
  output: Response,
  error: HttpError,
  danger: 'confirm',
  icon: 'send',
});
const JsonSource = Source.make('http.json', {
  title: 'Web value',
  description:
    'Polls a JSON URL and shows the value at a dotted path, e.g. a dashboard counter or a service status.',
  input: Schema.Struct({
    url: Url,
    path: Schema.optionalKey(Schema.String),
    title: Schema.optionalKey(Schema.String),
    headers: Schema.optionalKey(Headers),
    everySeconds: Schema.optionalKey(
      Schema.Int.check(Schema.isBetween({ minimum: 2, maximum: 86400 })),
    ),
  }),
  value: Schema.Json,
  icon: 'globe',
  present: (value, { path, title }) => ({
    icon: 'globe',
    title: title ?? path?.split('.').at(-1) ?? 'Web',
    value: display(value),
  }),
});

export const plugin = Plugin.make('http', {
  title: 'Web requests',
  description: 'Call web APIs and webhooks, and show values from JSON endpoints.',
  icon: 'globe',
  actions: [Get, Request],
  sources: [JsonSource],
});

export const layer = plugin.toLayer(
  Effect.gen(function* () {
    const client = yield* HttpClient.HttpClient;
    const send = (request: HttpClientRequest.HttpClientRequest) =>
      client.execute(request).pipe(
        Effect.flatMap((response) =>
          Effect.map(response.text, (body) => ({ status: response.status, body })),
        ),
        Effect.timeoutOrElse({
          duration: '15 seconds',
          orElse: () => Effect.fail(new HttpError({ message: `${request.url} timed out.` })),
        }),
        Effect.catchTag('HttpClientError', (cause) =>
          Effect.fail(new HttpError({ message: cause.message })),
        ),
      );
    const fetchJson = (url: string, headers: Readonly<Record<string, string>> | undefined) =>
      send(HttpClientRequest.get(url, { headers: headers ?? {}, acceptJson: true })).pipe(
        Effect.flatMap(({ status, body }) =>
          status >= 200 && status < 300
            ? Schema.decodeUnknownEffect(Schema.fromJsonString(Schema.Json))(body).pipe(
                Effect.mapError((cause) => new HttpError({ message: cause.message, status })),
              )
            : Effect.fail(new HttpError({ message: `${url} answered ${status}.`, status })),
        ),
      );
    return {
      'http.get': ({ url, headers }) =>
        send(HttpClientRequest.get(url, { headers: headers ?? {} })),
      'http.request': ({ method, url, headers, body, json }) =>
        send(
          HttpClientRequest.make(method)(url, {
            headers: headers ?? {},
            ...(json !== undefined
              ? { body: HttpBody.text(Json.stringify(json), 'application/json') }
              : body !== undefined
                ? { body: HttpBody.text(body) }
                : {}),
          }),
        ),
      'http.json': ({ url, path, headers, everySeconds }) =>
        Stream.fromEffectSchedule(
          Effect.map(fetchJson(url, headers), (value) => select(value, path)),
          Schedule.spaced(`${everySeconds ?? 30} seconds`),
        ),
    };
  }),
);
