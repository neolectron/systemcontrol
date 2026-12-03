import { assert, it } from '@effect/vitest';
import { Effect, Fiber, Stream } from 'effect';
import { TestClock } from 'effect/testing';
import * as NotificationsPlugin from '../src/notifications/plugin.ts';
import { Notifications } from '../src/notifications/notifications.ts';
import { json, makeCommand, registryWith, settle } from './command-fixture.ts';

const variant = (type: string, data: unknown) => ({ type, data });
const entry = (id: number, summary: string) => ({
  id: variant('u', id),
  app_name: variant('s', 'Discord'),
  summary: variant('s', summary),
  body: variant('s', ''),
  timeout: variant('i', -1),
  urgency: variant('y', 2),
  actions: variant('as', ['default', 'Open', 'reply', 'Reply']),
  icon: variant('s', ''),
  category: variant('s', ''),
  desktop_entry: variant('s', 'discord'),
});

it.effect('notifications follow posted and closed notifications through the Registry', () =>
  Effect.scoped(
    Effect.gen(function* () {
      let shown: ReadonlyArray<ReturnType<typeof entry>> = [];
      const command = yield* makeCommand((invocation) =>
        invocation.includes('GetNotifications') ? json('aa{sv}', [shown]) : undefined,
      );
      const registry = yield* registryWith(
        NotificationsPlugin.layer,
        Notifications.layerWithoutDependencies,
        command.layer,
      );
      const states = yield* registry
        .watch('notifications.active', {})
        .pipe(Stream.take(3), Stream.runCollect, Effect.forkChild);
      yield* settle;
      shown = [entry(7, 'Hello')];
      yield* command.emit(
        JSON.stringify({
          type: 'method_call',
          member: 'Notify',
          payload: { type: 'susssasa{sv}i', data: [] },
        }),
        'monitor',
      );
      yield* settle;
      yield* TestClock.adjust('1 second');
      yield* settle;
      shown = [];
      yield* command.emit(json('uu', [7, 2]), 'NotificationClosed');
      const values = (yield* Fiber.join(states)).map((state) =>
        state._tag === 'Ready' ? state.value : state.message,
      );
      assert.deepStrictEqual(values, [
        [],
        [
          {
            id: 7,
            app: 'Discord',
            summary: 'Hello',
            body: '',
            urgency: 'critical',
            actions: [
              { key: 'default', label: 'Open' },
              { key: 'reply', label: 'Reply' },
            ],
            icon: '',
            desktopEntry: 'discord',
          },
        ],
        [],
      ]);
    }),
  ),
);

it.effect('notifications send hints in busctl syntax and toggle Do Not Disturb via Noctalia', () =>
  Effect.scoped(
    Effect.gen(function* () {
      let dnd = 'off';
      const command = yield* makeCommand((invocation) =>
        invocation.includes('Notify')
          ? json('u', [42])
          : invocation.includes('notification-dnd-status')
            ? `${dnd}\n`
            : invocation.includes('notification-dnd-set')
              ? ((dnd = invocation.at(-1) ?? ''), '')
              : undefined,
      );
      const registry = yield* registryWith(
        NotificationsPlugin.layer,
        Notifications.layerWithoutDependencies,
        command.layer,
      );
      assert.strictEqual(
        yield* registry.invoke('notifications.notify', {
          summary: 'Build done',
          urgency: 'low',
          timeoutMs: 5000,
        }),
        42,
      );
      assert.deepStrictEqual(command.runs[0]?.slice(-12), [
        'susssasa{sv}i',
        'systemcontrol',
        '0',
        '',
        'Build done',
        '',
        '0',
        '1',
        'urgency',
        'y',
        '0',
        '5000',
      ]);
      assert.strictEqual(yield* registry.invoke('notifications.toggle-dnd', {}), true);
      assert.strictEqual(yield* registry.invoke('notifications.toggle-dnd', {}), false);
      const operations = (yield* registry.plugins)[0]?.operations ?? [];
      assert.deepStrictEqual(
        operations
          .filter((operation) => operation.danger === 'confirm')
          .map((operation) => operation.id),
        ['notifications.clear-history'],
      );
    }),
  ),
);
