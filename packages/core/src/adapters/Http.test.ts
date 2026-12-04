import { assert, describe, it } from '@effect/vitest';
import { Effect, Layer, SubscriptionRef } from 'effect';
import { HttpRouter } from 'effect/http';
import * as Http from './Http.ts';
import { units } from '../testing/fixture.ts';

const origin = 'http://localhost:5173';

const server = Effect.gen(function* () {
  const { layer, running } = yield* units;
  const { handler, dispose } = HttpRouter.toWebHandler(
    Http.layer({ allowedOrigins: [origin] }).pipe(Layer.provide(layer)),
    { disableLogger: true },
  );
  yield* Effect.addFinalizer(() => Effect.promise(dispose));
  const request = (path: string, init?: RequestInit) =>
    Effect.promise(() => handler(new Request(`http://localhost${path}`, init)));
  const json = (path: string, init?: RequestInit) =>
    Effect.flatMap(request(path, init), (response) =>
      Effect.promise(async () => ({
        status: response.status,
        body: (await response.json()) as unknown,
      })),
    );
  const post = (path: string, body: unknown, headers: Record<string, string> = { origin }) =>
    json(path, {
      method: 'POST',
      headers: { ...headers, 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
  return { request, json, post, running };
});

describe('Http', () => {
  it.live('serves the catalogue and runs actions from JSON bodies', () =>
    Effect.gen(function* () {
      const { json, post, running } = yield* server;
      const catalogue = yield* json('/api/plugins');
      assert.strictEqual(catalogue.status, 200);
      assert.strictEqual((catalogue.body as ReadonlyArray<{ id: string }>)[0]?.id, 'units');

      assert.deepStrictEqual(yield* post('/api/actions/units.start', { unit: 'web' }), {
        status: 200,
        body: { startedAt: 0 },
      });
      assert.isTrue((yield* SubscriptionRef.get(running)).has('web'));
      assert.deepStrictEqual(yield* post('/api/actions/units.reset', undefined), {
        status: 200,
        body: null,
      });
    }),
  );

  it.live('maps invocation errors to status codes with the error as JSON', () =>
    Effect.gen(function* () {
      const { post, request } = yield* server;
      const failed = yield* post('/api/actions/units.start', { unit: 'missing' });
      assert.strictEqual(failed.status, 422);
      assert.deepInclude(failed.body as object, {
        _tag: 'InvocationError',
        reason: 'Failed',
        error: { _tag: 'UnitMissing', unit: 'missing' },
      });
      assert.strictEqual((yield* post('/api/actions/units.start', { unit: 1 })).status, 400);
      assert.strictEqual((yield* post('/api/actions/units.nope', {})).status, 404);
      const malformed = yield* request('/api/actions/units.reset', {
        method: 'POST',
        body: '{',
        headers: { origin },
      });
      assert.strictEqual(malformed.status, 400);
    }),
  );

  it.live('rejects mutations from foreign origins and accepts clients without one', () =>
    Effect.gen(function* () {
      const { post, running } = yield* server;
      const foreign = yield* post(
        '/api/actions/units.start',
        { unit: 'web' },
        { origin: 'http://evil.example' },
      );
      assert.strictEqual(foreign.status, 403);
      assert.strictEqual((yield* SubscriptionRef.get(running)).size, 0);
      assert.strictEqual(
        (yield* post('/api/actions/units.start', { unit: 'web' }, {})).status,
        200,
      );
    }),
  );

  it.live('reads the current value of a source', () =>
    Effect.gen(function* () {
      const { json } = yield* server;
      const input = encodeURIComponent(JSON.stringify({ unit: 'web' }));
      assert.deepStrictEqual(yield* json(`/api/sources/units.state?input=${input}`), {
        status: 200,
        body: 'inactive',
      });
      assert.deepStrictEqual(yield* json('/api/sources/units.offline'), {
        status: 503,
        body: { message: 'offline' },
      });
      assert.strictEqual((yield* json('/api/sources/units.state')).status, 400);
      assert.strictEqual((yield* json('/api/sources/units.state?input=%7B')).status, 400);
      assert.strictEqual((yield* json('/api/sources/units.start')).status, 404);
    }),
  );

  it.live('streams live values as server-sent events', () =>
    Effect.gen(function* () {
      const { request, post } = yield* server;
      const input = encodeURIComponent(JSON.stringify({ unit: 'web' }));
      const response = yield* request(`/api/sources/units.state/events?input=${input}`);
      assert.strictEqual(response.headers.get('content-type'), 'text/event-stream');
      const reader = response.body!.getReader();
      const decoder = new TextDecoder();
      const next = Effect.promise(() => reader.read()).pipe(
        Effect.map(({ value }) => decoder.decode(value)),
      );
      assert.strictEqual(yield* next, 'event: live\ndata: {"_tag":"Ready","value":"inactive"}\n\n');
      yield* post('/api/actions/units.start', { unit: 'web' });
      assert.strictEqual(yield* next, 'event: live\ndata: {"_tag":"Ready","value":"active"}\n\n');
      yield* Effect.promise(() => reader.cancel());
    }),
  );
});
