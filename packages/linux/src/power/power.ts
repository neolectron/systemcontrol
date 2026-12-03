import { Context, Effect, Layer, Schema, Stream } from 'effect';
import { Dbus, DbusError, decode, unwrapDict, type ObjectRef } from '../dbus/dbus.ts';
import { Command, CommandError } from '../process/command.ts';
import { UnsupportedError } from '../unsupported.ts';

export const Capability = Schema.Literals(['yes', 'no', 'challenge', 'na']);
export const Capabilities = Schema.Struct({
  suspend: Capability,
  hibernate: Capability,
  reboot: Capability,
  powerOff: Capability,
});
export type Capabilities = typeof Capabilities.Type;

/** Every transition ends the session or the running system: adapters must confirm. */
export const Transition = Schema.Literals(['suspend', 'hibernate', 'reboot', 'power-off']);
export type Transition = typeof Transition.Type;

export const Profiles = Schema.Struct({
  active: Schema.String,
  available: Schema.Array(Schema.String),
  degraded: Schema.String,
});
export type Profiles = typeof Profiles.Type;

export const Session = Schema.Struct({ locked: Schema.Boolean, idle: Schema.Boolean });
export type Session = typeof Session.Type;

export const Inhibitor = Schema.Struct({
  what: Schema.String,
  who: Schema.String,
  why: Schema.String,
  mode: Schema.String,
  uid: Schema.Number,
  pid: Schema.Number,
});
export type Inhibitor = typeof Inhibitor.Type;

const login1 = 'org.freedesktop.login1';
const manager: ObjectRef = {
  bus: 'system',
  service: login1,
  path: '/org/freedesktop/login1',
  interface: `${login1}.Manager`,
};
const powerProfiles: ObjectRef = {
  bus: 'system',
  service: 'net.hadess.PowerProfiles',
  path: '/net/hadess/PowerProfiles',
  interface: 'net.hadess.PowerProfiles',
};
const methods = {
  suspend: 'Suspend',
  hibernate: 'Hibernate',
  reboot: 'Reboot',
  'power-off': 'PowerOff',
} as const satisfies Record<Transition, string>;

const ProfileProperties = Schema.Struct({
  ActiveProfile: Schema.String,
  Profiles: Schema.Array(Schema.Unknown),
  PerformanceDegraded: Schema.optional(Schema.String),
});
const ProfileEntry = Schema.Struct({ Profile: Schema.String });
const SessionProperties = Schema.Struct({ LockedHint: Schema.Boolean, IdleHint: Schema.Boolean });
const InhibitorRows = Schema.Tuple([
  Schema.Array(
    Schema.Tuple([
      Schema.String,
      Schema.String,
      Schema.String,
      Schema.String,
      Schema.Number,
      Schema.Number,
    ]),
  ),
]);

const toProfiles = (properties: unknown) =>
  decode(
    ProfileProperties,
    'PowerProfiles',
  )(properties).pipe(
    Effect.flatMap((raw) =>
      Effect.forEach(raw.Profiles, (entry) =>
        decode(ProfileEntry, 'PowerProfiles.Profiles')(unwrapDict(entry)),
      ).pipe(
        Effect.map((entries): Profiles => ({
          active: raw.ActiveProfile,
          available: entries.map((entry) => entry.Profile),
          degraded: raw.PerformanceDegraded ?? '',
        })),
      ),
    ),
  );

/** Power and session state through logind and power-profiles-daemon. */
export class Power extends Context.Service<
  Power,
  {
    readonly capabilities: Effect.Effect<Capabilities, DbusError>;
    readonly transition: (to: Transition) => Effect.Effect<void, DbusError | UnsupportedError>;
    readonly lock: Effect.Effect<void, CommandError>;
    readonly inhibitors: Effect.Effect<ReadonlyArray<Inhibitor>, DbusError>;
    readonly profiles: Stream.Stream<Profiles, DbusError>;
    readonly setProfile: (profile: string) => Effect.Effect<void, DbusError | UnsupportedError>;
    /** Activates the next available profile, wrapping around, and returns it. */
    readonly cycleProfile: Effect.Effect<string, DbusError | UnsupportedError>;
    readonly session: Stream.Stream<Session, DbusError>;
    /** True while the system prepares to sleep, false after resume. */
    readonly sleeping: Stream.Stream<boolean, DbusError>;
  }
>()('@systemcontrol/linux/power/Power') {
  static readonly layerWithoutDependencies = Layer.effect(
    Power,
    Effect.gen(function* () {
      const dbus = yield* Dbus;
      const command = yield* Command;

      const capability = (method: string) =>
        dbus.call(manager, method).pipe(
          Effect.flatMap(decode(Schema.Tuple([Capability]), method)),
          Effect.map(([value]) => value),
        );
      const capabilities = Effect.all(
        {
          suspend: capability('CanSuspend'),
          hibernate: capability('CanHibernate'),
          reboot: capability('CanReboot'),
          powerOff: capability('CanPowerOff'),
        },
        { concurrency: 'unbounded' },
      );
      const transition = Effect.fn('Power.transition')(function* (to: Transition) {
        const method = methods[to];
        const allowed = yield* capability(`Can${method}`);
        if (allowed === 'no' || allowed === 'na')
          return yield* new UnsupportedError({ message: `${to} is not available on this system.` });
        yield* dbus.call(manager, method, 'b', [true], { interactive: true });
      });

      const readProfiles = Effect.flatMap(dbus.getAll(powerProfiles), toProfiles);
      const profiles = dbus.properties(powerProfiles).pipe(Stream.mapEffect(toProfiles));
      const setProfile = Effect.fn('Power.setProfile')(function* (profile: string) {
        const { available } = yield* readProfiles;
        if (!available.includes(profile))
          return yield* new UnsupportedError({
            message: `Unknown power profile ${profile}; available: ${available.join(', ')}.`,
          });
        yield* dbus.set(powerProfiles, 'ActiveProfile', 's', profile, { interactive: true });
      });
      const cycleProfile = Effect.gen(function* () {
        const { active, available } = yield* readProfiles;
        const next = available[(available.indexOf(active) + 1) % available.length];
        if (next === undefined)
          return yield* new UnsupportedError({ message: 'No power profile is available.' });
        yield* setProfile(next);
        return next;
      });

      const session = dbus
        .get(
          { ...manager, path: `${manager.path}/user/self`, interface: `${login1}.User` },
          'Display',
        )
        .pipe(
          Effect.flatMap(decode(Schema.Tuple([Schema.String, Schema.String]), 'User.Display')),
          Effect.map(([, path]) =>
            dbus.properties({ ...manager, path, interface: `${login1}.Session` }).pipe(
              Stream.mapEffect(decode(SessionProperties, 'Session')),
              Stream.map(({ LockedHint, IdleHint }): Session => ({
                locked: LockedHint,
                idle: IdleHint,
              })),
            ),
          ),
          Stream.unwrap,
        );
      const sleeping = dbus.signals({ ...manager, member: 'PrepareForSleep' }).pipe(
        Stream.mapEffect(decode(Schema.Tuple([Schema.Boolean]), 'PrepareForSleep')),
        Stream.map(([active]) => active),
      );

      return Power.of({
        capabilities,
        transition,
        lock: command.run('noctalia', ['msg', 'session', 'lock']).pipe(Effect.asVoid),
        inhibitors: dbus.call(manager, 'ListInhibitors').pipe(
          Effect.flatMap(decode(InhibitorRows, 'ListInhibitors')),
          Effect.map(([rows]) =>
            rows.map(([what, who, why, mode, uid, pid]) => ({ what, who, why, mode, uid, pid })),
          ),
        ),
        profiles,
        setProfile,
        cycleProfile,
        session,
        sleeping,
      });
    }),
  );
  static readonly layer = Power.layerWithoutDependencies.pipe(
    Layer.provide(Dbus.layerWithoutCommand),
    Layer.provideMerge(Command.layer),
  );
}
