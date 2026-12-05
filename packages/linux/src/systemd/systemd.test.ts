import { assert, it } from '@effect/vitest';
import { Context, Effect, Fiber, Layer, Stream } from 'effect';
import { TestClock } from 'effect/testing';
import { Dbus } from '../dbus/dbus.ts';
import * as SystemdPlugin from './plugin.ts';
import { DesktopIcons } from '../desktop/icons.ts';
import { Systemd } from './systemd.ts';
import { json, makeCommand, registryWith, type Invocation } from '../testing/command.ts';

const noIcons = Layer.succeed(DesktopIcons, { resolve: () => Effect.succeed(undefined) });

const variant = (type: string, data: unknown) => ({ type, data });
const unitProperties = (active: string, sub: string) =>
  json('a{sv}', [
    {
      Id: variant('s', 'jellyfin.service'),
      Description: variant('s', 'Jellyfin Media Server'),
      LoadState: variant('s', 'loaded'),
      ActiveState: variant('s', active),
      SubState: variant('s', sub),
      ActiveEnterTimestamp: variant('t', 1796301225549885),
    },
  ]);
const jellyfin = { scope: 'system', unit: 'jellyfin.service' } as const;

const setup = (reply: (invocation: Invocation) => string | undefined) =>
  Effect.gen(function* () {
    const command = yield* makeCommand(reply);
    const context = yield* Layer.build(
      Systemd.layerWithoutDependencies.pipe(
        Layer.provide(Dbus.layerWithoutCommand),
        Layer.provide(command.layer),
      ),
    );
    return { command, systemd: Context.get(context, Systemd) };
  });

it.effect('systemd watches follow unit signals and recover missed ones by a slow poll', () =>
  Effect.scoped(
    Effect.gen(function* () {
      let state: readonly [string, string] = ['active', 'running'];
      const { command, systemd } = yield* setup((invocation) =>
        invocation.includes('LoadUnit')
          ? json('o', ['/org/freedesktop/systemd1/unit/jellyfin_2eservice'])
          : invocation.includes('GetAll')
            ? unitProperties(...state)
            : undefined,
      );
      const watching = yield* systemd
        .watch(jellyfin)
        .pipe(Stream.take(3), Stream.runCollect, Effect.forkChild);
      yield* command.emit(
        json('sa{sv}as', [
          'org.freedesktop.systemd1.Unit',
          { ActiveState: variant('s', 'deactivating'), SubState: variant('s', 'stop-sigterm') },
          [],
        ]),
        '/org/freedesktop/systemd1/unit/jellyfin_2eservice',
      );
      state = ['inactive', 'dead'];
      yield* TestClock.adjust('30 seconds');
      const expected = [
        ['active', 'running'],
        ['deactivating', 'stop-sigterm'],
        ['inactive', 'dead'],
      ];
      const units = yield* Fiber.join(watching);
      assert.deepStrictEqual(
        units.map((unit) => [unit.active, unit.sub]),
        expected,
      );
      assert.strictEqual(units[0]?.activeSince, 1796301225549);
    }),
  ),
);

it.effect('systemd authorizes system unit control through polkit, user units directly', () =>
  Effect.scoped(
    Effect.gen(function* () {
      const { command, systemd } = yield* setup((invocation) =>
        invocation.includes('RestartUnit') || invocation.includes('StartUnit')
          ? json('o', ['/job/1'])
          : undefined,
      );
      yield* systemd.control(jellyfin, 'restart');
      yield* systemd.control({ scope: 'user', unit: 'tuyau.service' }, 'start');
      assert.deepStrictEqual(
        command.runs.map((run) => run.slice(1, 4)),
        [
          ['--system', '--json=short', '--allow-interactive-authorization=yes'],
          ['--user', '--json=short', 'call'],
        ],
      );
      assert.deepStrictEqual(command.runs[1]?.slice(-4), [
        'StartUnit',
        'ss',
        'tuyau.service',
        'replace',
      ]);
    }),
  ),
);

it.effect('systemd decodes journal JSON, including binary messages', () =>
  Effect.scoped(
    Effect.gen(function* () {
      const { command, systemd } = yield* setup((invocation) =>
        invocation[0] === 'journalctl'
          ? [
              JSON.stringify({
                __REALTIME_TIMESTAMP: '1796301225549885',
                PRIORITY: '3',
                SYSLOG_IDENTIFIER: 'jellyfin',
                MESSAGE: 'boom',
              }),
              JSON.stringify({ __REALTIME_TIMESTAMP: '1796301225550000', MESSAGE: [104, 105] }),
              '',
            ].join('\n')
          : undefined,
      );
      const entries = yield* systemd.logs({ scope: 'user', unit: 'tuyau.service' }, 2);
      assert.deepStrictEqual(entries, [
        { timestamp: 1796301225549, priority: 3, identifier: 'jellyfin', message: 'boom' },
        { timestamp: 1796301225550, priority: 6, identifier: '', message: 'hi' },
      ]);
      assert.deepStrictEqual(command.runs[0], [
        'journalctl',
        '--user',
        '--unit',
        'tuyau.service',
        '--output=json',
        '--no-pager',
        '--lines',
        '2',
      ]);
    }),
  ),
);

it.effect('systemd plugin lists units and tails logs through the Registry', () =>
  Effect.scoped(
    Effect.gen(function* () {
      const entry = (message: string) =>
        JSON.stringify({
          __REALTIME_TIMESTAMP: '1000000',
          SYSLOG_IDENTIFIER: 'tuyau',
          MESSAGE: message,
        });
      const command = yield* makeCommand((invocation) =>
        invocation.includes('ListUnitsByPatterns')
          ? json('a(ssssssouso)', [
              [
                [
                  'tuyau.service',
                  'tuyau',
                  'loaded',
                  'active',
                  'running',
                  '',
                  '/unit/tuyau',
                  0,
                  '',
                  '/',
                ],
              ],
            ])
          : invocation[0] === 'journalctl'
            ? `${entry('one')}\n${entry('two')}\n`
            : undefined,
      );
      const registry = yield* registryWith(
        SystemdPlugin.layer.pipe(Layer.provide(noIcons)),
        Systemd.layerWithoutDependencies,
        command.layer,
      );
      const operations = (yield* registry.plugins)[0]?.operations ?? [];
      assert.deepStrictEqual(
        operations
          .filter((operation) => operation.danger === 'confirm')
          .map((operation) => operation.id),
        ['systemd.stop', 'systemd.restart', 'systemd.toggle'],
      );
      const tuyau = { scope: 'user', unit: 'tuyau.service' } as const;
      const logs = yield* registry
        .watch('systemd.logs', { ...tuyau, lines: 2 })
        .pipe(Stream.take(2), Stream.runCollect, Effect.forkChild);
      yield* command.emit(entry('three'), '--follow');
      const messages = (yield* Fiber.join(logs)).map((state) =>
        state._tag === 'Ready'
          ? (state.value as ReadonlyArray<{ message: string }>).map((log) => log.message)
          : [],
      );
      assert.deepStrictEqual(messages, [
        ['one', 'two'],
        ['two', 'three'],
      ]);
      const units = yield* registry
        .watch('systemd.units', { scope: 'user', patterns: ['tuyau*'] })
        .pipe(Stream.take(1), Stream.runCollect);
      const [listed] = units;
      assert.deepStrictEqual(listed?._tag === 'Ready' && listed.value, [
        {
          scope: 'user',
          unit: 'tuyau.service',
          description: 'tuyau',
          load: 'loaded',
          active: 'active',
          sub: 'running',
          activeSince: null,
        },
      ]);
      assert.deepStrictEqual(command.runs.at(-1)?.slice(-4), ['asas', '0', '1', 'tuyau*']);
    }),
  ),
);

it.effect('systemd toggle stops an active unit and its tile shows the unit state', () =>
  Effect.scoped(
    Effect.gen(function* () {
      const command = yield* makeCommand((invocation) =>
        invocation.includes('LoadUnit')
          ? json('o', ['/org/freedesktop/systemd1/unit/jellyfin_2eservice'])
          : invocation.includes('GetAll')
            ? unitProperties('active', 'running')
            : invocation.includes('StopUnit')
              ? json('o', ['/job/2'])
              : undefined,
      );
      const registry = yield* registryWith(
        SystemdPlugin.layer.pipe(Layer.provide(noIcons)),
        Systemd.layerWithoutDependencies,
        command.layer,
      );
      const [face] = yield* registry
        .face('systemd.toggle', jellyfin)
        .pipe(Stream.take(1), Stream.runCollect);
      assert.deepStrictEqual(face, {
        _tag: 'Ready',
        value: { icon: 'server', title: 'jellyfin', value: 'Running', tone: 'positive' },
      });
      yield* registry.invoke('systemd.toggle', jellyfin);
      assert.deepStrictEqual(command.runs.at(-1)?.slice(-4), [
        'StopUnit',
        'ss',
        'jellyfin.service',
        'replace',
      ]);
    }),
  ),
);

it('suggests installed services of both scopes, running or not, with the scope to fill', () => {
  const suggestions = SystemdPlugin.serviceSuggestions(
    [
      { scope: 'system', unit: 'jellyfin.service', state: 'enabled' },
      { scope: 'system', unit: 'sonarr.service', state: 'disabled' },
      { scope: 'system', unit: 'getty@.service', state: 'enabled' },
      { scope: 'system', unit: 'systemd-journald.service', state: 'static' },
      { scope: 'user', unit: 'syncthing.service', state: 'enabled' },
    ],
    [
      {
        scope: 'system',
        unit: 'jellyfin.service',
        description: '',
        load: 'loaded',
        active: 'active',
        sub: 'running',
        activeSince: null,
      },
      {
        scope: 'user',
        unit: 'app-foo.service',
        description: '',
        load: 'loaded',
        active: 'active',
        sub: 'running',
        activeSince: null,
      },
    ],
  );
  assert.deepStrictEqual(
    suggestions.map(({ value, detail, fill }) => [value, detail, fill?.['scope']]),
    [
      ['app-foo.service', 'user · running', 'user'],
      ['jellyfin.service', 'system · running', 'system'],
      ['sonarr.service', 'system · stopped', 'system'],
      ['syncthing.service', 'user · stopped', 'user'],
    ],
  );
});

it('offers a ready switch per running installed service, the plumbing aside', () => {
  const unit = (scope: 'system' | 'user', name: string, active = 'active', sub = 'running') => ({
    scope,
    unit: name,
    description: '',
    load: 'loaded',
    active,
    sub,
    activeSince: null,
  });
  const offers = SystemdPlugin.runningOffers(
    [
      { scope: 'system', unit: 'jellyfin.service', state: 'enabled' },
      { scope: 'system', unit: 'sonarr.service', state: 'enabled' },
      { scope: 'system', unit: 'systemd-journald.service', state: 'enabled' },
      { scope: 'system', unit: 'NetworkManager.service', state: 'enabled' },
      { scope: 'user', unit: 'tuyau.service', state: 'enabled' },
      { scope: 'system', unit: 'firewall.service', state: 'enabled' },
    ],
    [
      unit('system', 'jellyfin.service'),
      unit('system', 'sonarr.service', 'inactive'),
      unit('system', 'systemd-journald.service'),
      unit('system', 'NetworkManager.service'),
      unit('user', 'tuyau.service'),
      // A one-shot that ran at boot.
      unit('system', 'firewall.service', 'active', 'exited'),
      // Running, but no unit file of its own: transient.
      unit('user', 'app-ghostty.service'),
    ],
  );
  assert.deepStrictEqual(offers, [
    { title: 'jellyfin', config: { scope: 'system', unit: 'jellyfin.service' } },
    { title: 'tuyau', config: { scope: 'user', unit: 'tuyau.service' } },
  ]);
});
