import { assert, it } from '@effect/vitest';
import { Effect, Fiber, Stream } from 'effect';
import { TestClock } from 'effect/testing';
import * as TailscalePlugin from '../src/tailscale/plugin.ts';
import { Tailscale } from '../src/tailscale/tailscale.ts';
import { makeCommand, registryWith, settle } from './command-fixture.ts';

const peer = (name: string, online: boolean, exit = { option: false, active: false }) => ({
  ID: name,
  HostName: name,
  DNSName: `${name.toLowerCase()}.tail.ts.net.`,
  TailscaleIPs: ['100.64.0.1'],
  OS: 'linux',
  Online: online,
  ExitNode: exit.active,
  ExitNodeOption: exit.option,
  LastSeen: '0001-01-01T00:00:00Z',
});
const status = (backend: string, kvmOnline: boolean) =>
  JSON.stringify({
    BackendState: backend,
    Self: peer('frostbit', true),
    Peer: {
      a: peer('frostkvm', kvmOnline, { option: true, active: false }),
      b: peer('phone', false),
    },
  });

it.effect('tailscale shares one status poll between the status and peer sources', () =>
  Effect.scoped(
    Effect.gen(function* () {
      let kvmOnline = false;
      const command = yield* makeCommand((invocation) =>
        invocation.includes('status') ? status('Running', kvmOnline) : undefined,
      );
      const registry = yield* registryWith(
        TailscalePlugin.layer,
        Tailscale.layerWithoutDependencies,
        command.layer,
      );
      const kvm = yield* registry
        .face('tailscale.peer', { name: 'frostkvm' })
        .pipe(Stream.take(2), Stream.runCollect, Effect.forkChild);
      const [connected] = yield* registry
        .face('tailscale.status', {})
        .pipe(Stream.take(1), Stream.runCollect);
      assert.deepStrictEqual(connected, {
        _tag: 'Ready',
        value: { icon: 'network', title: 'Tailscale', value: 'Connected', tone: 'positive' },
      });
      yield* settle;
      kvmOnline = true;
      yield* TestClock.adjust('5 seconds');
      assert.deepStrictEqual(
        (yield* Fiber.join(kvm)).map((face) => face._tag === 'Ready' && face.value.value),
        ['Offline', 'Online'],
      );
      assert.strictEqual(command.runs.length, 2);
    }),
  ),
);

it.effect(
  'tailscale only routes through peers offering an exit node and toggles by backend state',
  () =>
    Effect.scoped(
      Effect.gen(function* () {
        const command = yield* makeCommand((invocation) =>
          invocation.includes('status')
            ? status('Running', true)
            : invocation.length <= 3
              ? ''
              : undefined,
        );
        const registry = yield* registryWith(
          TailscalePlugin.layer,
          Tailscale.layerWithoutDependencies,
          command.layer,
        );
        const refused = yield* Effect.flip(
          registry.invoke('tailscale.set-exit-node', { peer: 'phone' }),
        );
        assert.strictEqual((refused.error as { _tag: string })._tag, 'UnsupportedError');
        yield* registry.invoke('tailscale.set-exit-node', { peer: 'frostkvm' });
        assert.deepStrictEqual(command.runs.at(-1), ['tailscale', 'set', '--exit-node=frostkvm']);
        yield* registry.invoke('tailscale.toggle', {});
        assert.deepStrictEqual(command.runs.at(-1), ['tailscale', 'down']);
      }),
    ),
);
