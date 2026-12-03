import { assert, it } from '@effect/vitest';
import { Effect, Fiber, Stream } from 'effect';
import { Network, terseFields } from '../src/network/network.ts';
import * as NetworkPlugin from '../src/network/plugin.ts';
import { json, makeCommand, registryWith, settle } from './command-fixture.ts';

const variant = (type: string, data: unknown) => ({ type, data });

it('network splits nmcli terse fields with escapes', () => {
  assert.deepStrictEqual(terseFields('Wired connection 2:de24:802-3-ethernet:no::'), [
    'Wired connection 2',
    'de24',
    '802-3-ethernet',
    'no',
    '',
    '',
  ]);
  assert.deepStrictEqual(terseFields('a\\:b:c\\\\'), ['a:b', 'c\\']);
});

it.effect('network status follows NetworkManager signals and toggles connections by state', () =>
  Effect.scoped(
    Effect.gen(function* () {
      let active = 'yes';
      const command = yield* makeCommand((invocation) =>
        invocation.includes('GetAll')
          ? json('a{sv}', [
              {
                State: variant('u', 70),
                Connectivity: variant('u', 4),
                PrimaryConnection: variant(
                  'o',
                  '/org/freedesktop/NetworkManager/ActiveConnection/3',
                ),
                NetworkingEnabled: variant('b', true),
                WirelessEnabled: variant('b', false),
              },
            ])
          : invocation.includes('get-property')
            ? json('s', 'Wired connection 1')
            : invocation.includes('show')
              ? `Wired connection 1:63de:802-3-ethernet:${active}:enp34s0\nVPN\\: work:77aa:vpn:no:\n`
              : invocation[0] === 'nmcli'
                ? ''
                : undefined,
      );
      const registry = yield* registryWith(
        NetworkPlugin.layer,
        Network.layerWithoutDependencies,
        command.layer,
      );
      const statuses = yield* registry
        .face('network.status', {})
        .pipe(Stream.take(2), Stream.runCollect, Effect.forkChild);
      yield* settle;
      yield* command.emit(
        json('sa{sv}as', ['org.freedesktop.NetworkManager', { Connectivity: variant('u', 1) }, []]),
        'PropertiesChanged',
      );
      assert.deepStrictEqual(
        (yield* Fiber.join(statuses)).map(
          (face) => face._tag === 'Ready' && [face.value.title, face.value.value],
        ),
        [
          ['Wired connection 1', 'Online'],
          ['Wired connection 1', 'Offline'],
        ],
      );
      const [vpn] = yield* registry
        .watch('network.connection', { connection: 'VPN: work' })
        .pipe(Stream.take(1), Stream.runCollect);
      assert.deepStrictEqual(vpn, {
        _tag: 'Ready',
        value: { name: 'VPN: work', uuid: '77aa', type: 'vpn', active: false, device: null },
      });
      yield* registry.invoke('network.toggle', { connection: '63de' });
      active = 'no';
      yield* registry.invoke('network.toggle', { connection: 'Wired connection 1' });
      assert.deepStrictEqual(
        command.runs
          .filter((run) => run.includes('up') || run.includes('down'))
          .map((run) => run.slice(1)),
        [
          ['connection', 'down', '63de'],
          ['connection', 'up', 'Wired connection 1'],
        ],
      );
    }),
  ),
);
