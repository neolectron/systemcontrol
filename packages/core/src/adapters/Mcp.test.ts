import { assert, describe, it } from '@effect/vitest';
import { Effect, Layer, SubscriptionRef } from 'effect';
import { McpProtocol, McpSchema, McpTest } from 'effect/ai';
import { HttpRouter } from 'effect/http';
import * as Mcp from './Mcp.ts';
import { units } from '../testing/fixture.ts';

const text = (result: McpSchema.CallToolResult) =>
  result.content.map((block) => (block.type === 'text' ? block.text : '')).join('');

const client = (options?: { readonly elicitation?: boolean; readonly protocol?: 'stateless' }) =>
  McpTest.makeClient(Mcp.layer, {
    protocols:
      options?.protocol === 'stateless' ? [McpProtocol.v2026_07_28] : [McpProtocol.v2025_11_25],
    ...(options?.elicitation
      ? { clientCapabilities: new McpSchema.ClientCapabilities({ elicitation: { form: {} } }) }
      : {}),
  });

describe('Mcp', () => {
  it.effect('lists every action and source as a tool with its schemas and hints', () =>
    Effect.gen(function* () {
      const { layer } = yield* units;
      yield* Effect.gen(function* () {
        const mcp = yield* client();
        const { tools } = yield* mcp.listTools();
        assert.deepStrictEqual(
          tools.map((tool) => tool.name),
          ['units.start', 'units.scale', 'units.reset', 'units.state', 'units.offline'],
        );
        const start = tools[0]!;
        assert.strictEqual(start.description, 'Starts a unit.');
        assert.deepStrictEqual(Object.keys(start.inputSchema.properties ?? {}), [
          'unit',
          'mode',
          'confirm',
        ]);
        assert.deepStrictEqual(start.inputSchema.required, ['unit']);
        assert.strictEqual(start.annotations?.destructiveHint, true);
        assert.strictEqual(start.annotations?.readOnlyHint, false);
        assert.deepStrictEqual(tools[2]!.inputSchema, { type: 'object' });
        assert.strictEqual(tools[3]!.annotations?.readOnlyHint, true);
        assert.deepStrictEqual(tools[3]!.outputSchema, {
          type: 'object',
          properties: { result: { type: 'string', enum: ['active', 'inactive'] } },
          required: ['result'],
        });
      }).pipe(Effect.scoped, Effect.provide(layer));
    }),
  );

  it.effect('runs actions from tool arguments and reports invocation errors as tool errors', () =>
    Effect.gen(function* () {
      const { layer } = yield* units;
      yield* Effect.gen(function* () {
        const mcp = yield* client({ protocol: 'stateless' });
        const scaled = yield* mcp.callTool({
          name: 'units.scale',
          arguments: { unit: 'web', count: 3 },
        });
        assert.deepStrictEqual(scaled.structuredContent, {
          result: { unit: 'web', count: 3, force: false },
        });
        const invalid = yield* mcp.callTool({ name: 'units.scale', arguments: { unit: 'web' } });
        assert.strictEqual(invalid.isError, true);
        const reset = yield* mcp.callTool({ name: 'units.reset', arguments: {} });
        assert.deepStrictEqual(reset.structuredContent, { result: null });
      }).pipe(Effect.scoped, Effect.provide(layer));
    }),
  );

  it.effect('requires confirm: true for dangerous actions when the client cannot be asked', () =>
    Effect.gen(function* () {
      const { layer, running } = yield* units;
      yield* Effect.gen(function* () {
        const mcp = yield* client();
        const refused = yield* mcp.callTool({ name: 'units.start', arguments: { unit: 'web' } });
        assert.strictEqual(refused.isError, true);
        assert.include(text(refused), '{"confirm": true}');
        assert.strictEqual((yield* SubscriptionRef.get(running)).size, 0);

        const started = yield* mcp.callTool({
          name: 'units.start',
          arguments: { unit: 'web', confirm: true },
        });
        assert.deepStrictEqual(started.structuredContent, { result: { startedAt: 0 } });
        assert.isTrue((yield* SubscriptionRef.get(running)).has('web'));

        const failed = yield* mcp.callTool({
          name: 'units.start',
          arguments: { unit: 'missing', confirm: true },
        });
        assert.strictEqual(failed.isError, true);
        assert.include(text(failed), '"_tag":"UnitMissing"');
      }).pipe(Effect.scoped, Effect.provide(layer));
    }),
  );

  it.effect('does not run a dangerous action when the elicitation is not accepted', () =>
    Effect.gen(function* () {
      const { layer, running } = yield* units;
      yield* Effect.gen(function* () {
        const mcp = yield* client({ elicitation: true });
        const refused = yield* mcp.callTool({ name: 'units.start', arguments: { unit: 'web' } });
        assert.strictEqual(refused.isError, true);
        assert.strictEqual((yield* SubscriptionRef.get(running)).size, 0);
      }).pipe(Effect.scoped, Effect.provide(layer));
    }),
  );

  it.live('reads a source as its current value or why it is unavailable', () =>
    Effect.gen(function* () {
      const { layer } = yield* units;
      yield* Effect.gen(function* () {
        const mcp = yield* client();
        const state = yield* mcp.callTool({ name: 'units.state', arguments: { unit: 'web' } });
        assert.deepStrictEqual(state.structuredContent, { result: 'inactive' });
        const offline = yield* mcp.callTool({ name: 'units.offline', arguments: {} });
        assert.strictEqual(offline.isError, true);
        assert.strictEqual(text(offline), 'offline');
        const unknown = yield* Effect.flip(mcp.callTool({ name: 'units.stop', arguments: {} }));
        assert.ok(unknown);
      }).pipe(Effect.scoped, Effect.provide(layer));
    }),
  );

  it.live('serves MCP over HTTP and rejects foreign browser origins', () =>
    Effect.gen(function* () {
      const { layer } = yield* units;
      const { handler, dispose } = HttpRouter.toWebHandler(
        Mcp.layerHttp({ path: '/mcp', allowedOrigins: ['http://localhost:5173'] }).pipe(
          Layer.provide(layer),
        ),
        { disableLogger: true },
      );
      const post = (origin: string) =>
        Effect.promise(() =>
          handler(
            new Request('http://localhost/mcp', {
              method: 'POST',
              headers: {
                origin,
                'content-type': 'application/json',
                accept: 'application/json, text/event-stream',
              },
              body: JSON.stringify({
                jsonrpc: '2.0',
                id: 1,
                method: 'initialize',
                params: {
                  protocolVersion: '2025-11-25',
                  capabilities: {},
                  clientInfo: { name: 'test', version: '1' },
                },
              }),
            }),
          ),
        );
      const allowed = yield* post('http://localhost:5173');
      assert.strictEqual(allowed.status, 200);
      const foreign = yield* post('http://evil.example');
      assert.strictEqual(foreign.status, 403);
      yield* Effect.promise(dispose);
    }),
  );
});
