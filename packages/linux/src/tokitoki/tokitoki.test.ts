import { assert, it } from '@effect/vitest';
import { Effect, Layer, Stream } from 'effect';
import { TestClock } from 'effect/testing';
import { DesktopIcons } from '../desktop/icons.ts';
import { makeCommand, registryWith } from '../testing/command.ts';
import * as TokitokiPlugin from './plugin.ts';
import { parsePayload, Tokitoki } from './tokitoki.ts';

const total = (costUsd: number) => ({
  requests: 3,
  inputTokens: 100,
  outputTokens: 20,
  cacheReadTokens: 1000,
  cacheWriteTokens: 0,
  costUsd,
});
/** `tokitoki widget-payload --json`, trimmed to what the deck reads, plus a field it ignores. */
const payload = JSON.stringify({
  snapshotAt: '2026-12-05T19:15:15.782Z',
  limits: [
    { provider: 'codex', accountKey: 'openai', vendor: 'openai', windows: [] },
    {
      provider: 'claude-code',
      accountKey: 'default',
      vendor: 'anthropic',
      plan: 'Team',
      windows: [
        {
          id: 'claude:five_hour',
          label: 'Session',
          scope: 'session',
          usedPercent: 6,
          resetsAt: '1970-01-01T02:10:00.000Z',
          pace: { status: 'under' },
        },
        { id: 'claude:seven_day', label: 'Weekly', usedPercent: 92, pace: { status: 'over' } },
        // Not measured yet: left out, the account still shows.
        { id: 'claude:opus', label: 'Opus' },
      ],
    },
  ],
  today: { total: total(1.5) },
  spendHealth: { monthToDate: 42 },
  providerRegistry: { anthropic: { shortName: 'Claude' }, openai: { shortName: 'OpenAI' } },
});

it.effect('keeps the accounts that report quota windows, named by vendor', () =>
  Effect.gen(function* () {
    const usage = yield* parsePayload(payload);
    assert.deepStrictEqual(
      usage.accounts.map(({ id, name, plan }) => [id, name, plan]),
      [['claude-code/default', 'Claude', 'Team']],
    );
    assert.deepStrictEqual(usage.today, { costUsd: 1.5, tokens: 1120, requests: 3 });
    assert.strictEqual(usage.monthCostUsd, 42);
    assert.deepStrictEqual(TokitokiPlugin.windowOffers(usage), [
      {
        title: 'Claude Session',
        config: { account: 'claude-code/default', window: 'claude:five_hour' },
      },
      {
        title: 'Claude Weekly',
        config: { account: 'claude-code/default', window: 'claude:seven_day' },
      },
    ]);
    assert.strictEqual(TokitokiPlugin.until('1970-01-01T02:10:00.000Z', 0), '2h10');
    assert.strictEqual(TokitokiPlugin.until('1970-01-01T00:45:00.000Z', 0), '45m');
  }),
);

it.effect('a key fills with a window’s use; a dial rings the session and bars the week', () =>
  Effect.gen(function* () {
    const command = yield* makeCommand((invocation) =>
      invocation[0] === 'tokitoki' && invocation[1] === 'widget-payload' ? payload : undefined,
    );
    const registry = yield* registryWith(
      TokitokiPlugin.layer,
      Layer.merge(
        Tokitoki.layerWithoutCommand,
        Layer.succeed(DesktopIcons, { resolve: () => Effect.succeed(undefined) }),
      ),
      command.layer,
    );
    yield* TestClock.setTime(0);
    const first = <A>(stream: Stream.Stream<A, unknown>) =>
      stream.pipe(
        Stream.take(1),
        Stream.runCollect,
        Effect.map(([value]) => value),
      );
    const key = yield* first(
      registry.face('tokitoki.window', {
        account: 'claude-code/default',
        window: 'claude:five_hour',
      }),
    );
    assert.deepInclude(key?._tag === 'Ready' ? key.value : {}, {
      title: 'Claude Session · 2h10',
      value: '6 %',
      fill: 0.06,
      tone: 'neutral',
    });
    const dial = yield* first(
      registry.face('tokitoki.account', { account: 'claude-code/default' }),
    );
    assert.deepInclude(dial?._tag === 'Ready' ? dial.value : {}, {
      value: '6 · 92 %',
      gauge: { value: 0.06 },
      progress: 0.92,
      // The week nearly spent shows red, though the session is low.
      tone: 'danger',
    });
    const gone = yield* first(registry.face('tokitoki.account', { account: 'cursor/default' }));
    assert.deepInclude(gone?._tag === 'Ready' ? gone.value : {}, { value: 'n/a' });
  }).pipe(Effect.scoped),
);
