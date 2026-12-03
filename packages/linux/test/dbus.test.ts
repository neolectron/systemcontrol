import { assert, it } from '@effect/vitest';
import { Context, Effect, Fiber, Layer, Stream } from 'effect';
import type { Command } from '../src/process/command.ts';
import { Dbus } from '../src/dbus/dbus.ts';
import { json, makeCommand } from './command-fixture.ts';

const profiles = {
  bus: 'system',
  service: 'net.hadess.PowerProfiles',
  path: '/net/hadess/PowerProfiles',
  interface: 'net.hadess.PowerProfiles',
} as const;

const build = (command: Layer.Layer<Command>) =>
  Effect.map(Layer.build(Dbus.layerWithoutCommand.pipe(Layer.provide(command))), Context.get(Dbus));

it.effect('dbus calls through busctl JSON and unwraps property variants', () =>
  Effect.scoped(
    Effect.gen(function* () {
      const command = yield* makeCommand((invocation) =>
        invocation.includes('CanSuspend')
          ? json('s', ['yes'])
          : invocation.includes('GetAll')
            ? json('a{sv}', [{ ActiveProfile: { type: 's', data: 'balanced' } }])
            : invocation.includes('Suspend')
              ? ''
              : undefined,
      );
      const dbus = yield* build(command.layer);
      const login = {
        bus: 'system',
        service: 'org.freedesktop.login1',
        path: '/org/freedesktop/login1',
        interface: 'org.freedesktop.login1.Manager',
      } as const;
      assert.deepStrictEqual(yield* dbus.call(login, 'CanSuspend'), ['yes']);
      assert.deepStrictEqual(
        yield* dbus.call(login, 'Suspend', 'b', [false], { interactive: true }),
        [],
      );
      assert.deepStrictEqual(yield* dbus.getAll(profiles), { ActiveProfile: 'balanced' });
      assert.deepStrictEqual(command.runs[1], [
        'busctl',
        '--system',
        '--json=short',
        '--allow-interactive-authorization=yes',
        'call',
        'org.freedesktop.login1',
        '/org/freedesktop/login1',
        'org.freedesktop.login1.Manager',
        'Suspend',
        'b',
        'false',
      ]);
    }),
  ),
);

it.effect('dbus properties follow PropertiesChanged and re-read invalidated values', () =>
  Effect.scoped(
    Effect.gen(function* () {
      let profile = 'balanced';
      const command = yield* makeCommand(() =>
        json('a{sv}', [
          { ActiveProfile: { type: 's', data: profile }, Degraded: { type: 's', data: '' } },
        ]),
      );
      const dbus = yield* build(command.layer);
      const fiber = yield* dbus
        .properties(profiles)
        .pipe(Stream.take(3), Stream.runCollect, Effect.forkChild);
      yield* Effect.yieldNow;
      const changed = (data: unknown) => command.emit(json('sa{sv}as', data), 'PropertiesChanged');
      yield* changed(['other.Interface', { ActiveProfile: { type: 's', data: 'ignored' } }, []]);
      yield* changed([
        'net.hadess.PowerProfiles',
        { ActiveProfile: { type: 's', data: 'power-saver' } },
        [],
      ]);
      profile = 'performance';
      yield* changed(['net.hadess.PowerProfiles', {}, ['ActiveProfile']]);
      const states = yield* Fiber.join(fiber);
      assert.deepStrictEqual(
        states.map((state) => state['ActiveProfile']),
        ['balanced', 'power-saver', 'performance'],
      );
    }),
  ),
);

it.effect('dbus shares one busctl wait process between subscribers of the same signal', () =>
  Effect.scoped(
    Effect.gen(function* () {
      const command = yield* makeCommand();
      const dbus = yield* build(command.layer);
      const match = {
        bus: 'system',
        path: '/org/freedesktop/login1',
        interface: 'org.freedesktop.login1.Manager',
        member: 'PrepareForSleep',
      } as const;
      const take = dbus.signals(match).pipe(Stream.take(1), Stream.runCollect, Effect.forkChild);
      const first = yield* take;
      const second = yield* take;
      yield* Effect.yieldNow;
      yield* command.emit(json('b', [true]), 'PrepareForSleep');
      assert.deepStrictEqual(yield* Fiber.join(first), [[true]]);
      assert.deepStrictEqual(yield* Fiber.join(second), [[true]]);
      assert.strictEqual(command.streams.length, 1);
      assert.deepStrictEqual(command.streams[0]?.invocation, [
        'busctl',
        '--system',
        '--json=short',
        '--limit-messages=infinity',
        'wait',
        '/org/freedesktop/login1',
        'org.freedesktop.login1.Manager',
        'PrepareForSleep',
      ]);
    }),
  ),
);
