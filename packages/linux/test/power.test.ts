import { assert, it } from '@effect/vitest';
import { Context, Effect, Fiber, Layer, Stream } from 'effect';
import { Dbus } from '../src/dbus/dbus.ts';
import * as PowerPlugin from '../src/power/plugin.ts';
import { Power } from '../src/power/power.ts';
import { json, makeCommand, registryWith, type Invocation } from './command-fixture.ts';

const variant = (type: string, data: unknown) => ({ type, data });
const profileProperties = (active: string) =>
  json('a{sv}', [
    {
      ActiveProfile: variant('s', active),
      PerformanceDegraded: variant('s', ''),
      Profiles: variant('aa{sv}', [
        { Profile: variant('s', 'power-saver'), Driver: variant('s', 'placeholder') },
        { Profile: variant('s', 'balanced'), Driver: variant('s', 'placeholder') },
      ]),
    },
  ]);

const setup = (reply: (invocation: Invocation) => string | undefined) =>
  Effect.gen(function* () {
    const command = yield* makeCommand(reply);
    const context = yield* Layer.build(
      Power.layerWithoutDependencies.pipe(
        Layer.provide(Dbus.layerWithoutCommand),
        Layer.provide(command.layer),
      ),
    );
    return { command, power: Context.get(context, Power) };
  });

it.effect('power refuses unavailable transitions and asks polkit interactively otherwise', () =>
  Effect.scoped(
    Effect.gen(function* () {
      const { command, power } = yield* setup((invocation) =>
        invocation.includes('CanHibernate')
          ? json('s', ['na'])
          : invocation.some((part) => part.startsWith('Can'))
            ? json('s', ['yes'])
            : invocation.includes('PowerOff')
              ? ''
              : undefined,
      );
      const refused = yield* Effect.flip(power.transition('hibernate'));
      assert.strictEqual(refused._tag, 'UnsupportedError');
      yield* power.transition('power-off');
      assert.deepStrictEqual(command.runs.at(-1)?.slice(1), [
        '--system',
        '--json=short',
        '--allow-interactive-authorization=yes',
        'call',
        'org.freedesktop.login1',
        '/org/freedesktop/login1',
        'org.freedesktop.login1.Manager',
        'PowerOff',
        'b',
        'true',
      ]);
      assert.isFalse(command.runs.some((run) => run.includes('Hibernate')));
    }),
  ),
);

it.effect('power profiles stream changes and cycle through the available profiles', () =>
  Effect.scoped(
    Effect.gen(function* () {
      let active = 'balanced';
      const { command, power } = yield* setup((invocation) =>
        invocation.includes('GetAll')
          ? profileProperties(active)
          : invocation.includes('set-property')
            ? ''
            : undefined,
      );
      const seen = yield* power.profiles.pipe(Stream.take(2), Stream.runCollect, Effect.forkChild);
      yield* command.emit(
        json('sa{sv}as', [
          'net.hadess.PowerProfiles',
          { ActiveProfile: variant('s', 'power-saver') },
          [],
        ]),
        'PropertiesChanged',
      );
      assert.deepStrictEqual(
        (yield* Fiber.join(seen)).map((profiles) => profiles.active),
        ['balanced', 'power-saver'],
      );
      assert.deepStrictEqual(
        (yield* power.profiles.pipe(Stream.take(1), Stream.runCollect))[0]?.available,
        ['power-saver', 'balanced'],
      );
      assert.strictEqual(yield* power.cycleProfile, 'power-saver');
      active = 'power-saver';
      assert.strictEqual(yield* power.cycleProfile, 'balanced');
      assert.deepStrictEqual(command.runs.at(-1)?.slice(-3), ['ActiveProfile', 's', 'balanced']);
      const unknown = yield* Effect.flip(power.setProfile('performance'));
      assert.strictEqual(unknown._tag, 'UnsupportedError');
    }),
  ),
);

it.effect('power session follows the display session lock hint', () =>
  Effect.scoped(
    Effect.gen(function* () {
      const { command, power } = yield* setup((invocation) =>
        invocation.includes('Display')
          ? json('(so)', ['1', '/org/freedesktop/login1/session/_31'])
          : invocation.includes('GetAll')
            ? json('a{sv}', [{ LockedHint: variant('b', false), IdleHint: variant('b', false) }])
            : undefined,
      );
      const seen = yield* power.session.pipe(Stream.take(2), Stream.runCollect, Effect.forkChild);
      yield* command.emit(
        json('sa{sv}as', [
          'org.freedesktop.login1.Session',
          { LockedHint: variant('b', true) },
          [],
        ]),
        '/org/freedesktop/login1/session/_31',
      );
      assert.deepStrictEqual(yield* Fiber.join(seen), [
        { locked: false, idle: false },
        { locked: true, idle: false },
      ]);
    }),
  ),
);

it.effect('power plugin exposes confirmed transitions and live profiles through the Registry', () =>
  Effect.scoped(
    Effect.gen(function* () {
      const command = yield* makeCommand((invocation) =>
        invocation.includes('GetAll')
          ? profileProperties('balanced')
          : invocation.includes('CanReboot')
            ? json('s', ['yes'])
            : invocation.includes('Reboot')
              ? ''
              : undefined,
      );
      const registry = yield* registryWith(
        PowerPlugin.layer,
        Power.layerWithoutDependencies,
        command.layer,
      );
      const [info] = yield* registry.plugins;
      const danger = Object.fromEntries(
        info?.operations.map((operation) => [operation.id, operation.danger]) ?? [],
      );
      assert.strictEqual(danger['power.reboot'], 'confirm');
      assert.strictEqual(danger['power.lock'], 'none');
      assert.strictEqual(yield* registry.invoke('power.reboot', {}), null);
      const failed = yield* Effect.flip(registry.invoke('power.set-profile', { profile: 'turbo' }));
      assert.strictEqual((failed.error as { _tag: string })._tag, 'UnsupportedError');
      const [profiles] = yield* registry
        .watch('power.profiles', {})
        .pipe(Stream.take(1), Stream.runCollect);
      assert.deepStrictEqual(profiles, {
        _tag: 'Ready',
        value: { active: 'balanced', available: ['power-saver', 'balanced'], degraded: '' },
      });
    }),
  ),
);
